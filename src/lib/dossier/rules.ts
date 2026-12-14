import type {
  ClaimClassification,
  DossierActor,
  DossierClaimRecord,
  DossierCorrectionRecord,
  DossierEvidenceRecord,
  DossierIntegritySummary,
  DossierSourceRecord,
  DossierVerificationRecord,
  DossierVersionRecord,
} from "@/lib/dossier/types";

export const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export function isValidSha256Hex(value: string | null | undefined): value is string {
  return typeof value === "string" && SHA256_HEX_REGEX.test(value);
}

export type HumanEditorCheckResult =
  | {
      ok: true;
      adminProfileId: string;
      authUserId: string;
      displayName: string;
    }
  | {
      ok: false;
      code: "WORKER_EDITORIAL_FORBIDDEN" | "UNAUTHORIZED_ACTOR";
      message: string;
    };

/**
 * Reglas de negocio #7 y #12: la IA o los workers pueden proponer insumos de investigación,
 * pero nunca sustituir decisiones editoriales humanas ni operar expedientes como administrador.
 */
export function assertHumanDossierEditor(actor: DossierActor): HumanEditorCheckResult {
  if (
    actor.kind === "worker" ||
    actor.kind === "ai" ||
    actor.kind === "system" ||
    actor.kind === "service_role"
  ) {
    return {
      ok: false,
      code: "WORKER_EDITORIAL_FORBIDDEN",
      message:
        "Un worker, proceso de IA o service_role no puede suplantar al administrador editorial ni registrar decisiones humanas en el expediente.",
    };
  }

  if (actor.kind !== "human_admin") {
    return {
      ok: false,
      code: "UNAUTHORIZED_ACTOR",
      message:
        "Solo el administrador humano autenticado y activo puede gestionar expedientes editoriales.",
    };
  }

  if (actor.role !== "admin" || !actor.isActive || !actor.adminProfileId.trim()) {
    return {
      ok: false,
      code: "UNAUTHORIZED_ACTOR",
      message:
        "Tu perfil administrativo no está activo o carece de permisos para operar expedientes editoriales.",
    };
  }

  return {
    ok: true,
    adminProfileId: actor.adminProfileId,
    authUserId: actor.authUserId,
    displayName: actor.displayName,
  };
}

/**
 * Regla #3: declaraciones, versiones de fuentes y opiniones deben conservar su atribución
 * y no convertirse automáticamente en hechos comprobados.
 */
export function requiresAttributionForClassification(
  classification: ClaimClassification,
): boolean {
  return (
    classification === "statement" ||
    classification === "version" ||
    classification === "opinion"
  );
}

export function validateClaimAttribution(
  classification: ClaimClassification,
  attribution: string | null | undefined,
): { ok: true } | { ok: false; message: string } {
  if (
    requiresAttributionForClassification(classification) &&
    (!attribution || attribution.trim().length === 0)
  ) {
    return {
      ok: false,
      message:
        "Las declaraciones, versiones de fuentes y opiniones deben incluir atribución explícita.",
    };
  }
  return { ok: true };
}

/**
 * Regla #2: la URL original y la fecha de consulta de una fuente registrada son inmutables.
 */
export function validateSourceOriginalFieldsImmutable(
  previous: Pick<DossierSourceRecord, "sourceUrl" | "consultedAt">,
  next: { sourceUrl?: string | null; consultedAt?: string | null },
): { ok: true } | { ok: false; message: string } {
  if (
    next.sourceUrl !== undefined &&
    next.sourceUrl !== previous.sourceUrl
  ) {
    return {
      ok: false,
      message:
        "La URL original de una fuente consultada es inmutable; registra una nueva fuente si cambió el origen.",
    };
  }

  if (
    next.consultedAt !== undefined &&
    next.consultedAt !== previous.consultedAt
  ) {
    return {
      ok: false,
      message:
        "La fecha y hora de consulta original de la fuente es inmutable.",
    };
  }

  return { ok: true };
}

export interface ClaimSupportEvaluation {
  linkedEvidenceCount: number;
  supportingEvidenceCount: number;
  contradictingEvidenceCount: number;
  hasVerifiedSupport: boolean;
  requiresEditorialReview: boolean;
}

/**
 * Regla #4 y US-007.3: la existencia de una URL o evidencia sin revisión humana
 * nunca convierte automáticamente una afirmación en verificada.
 */
export function evaluateClaimSupport(
  claim: Pick<
    DossierClaimRecord,
    "id" | "classification" | "verificationStatus"
  >,
  evidences: ReadonlyArray<
    Pick<
      DossierEvidenceRecord,
      "claimId" | "reviewStatus" | "reviewedByAdminId"
    >
  >,
  verifications: ReadonlyArray<
    Pick<
      DossierVerificationRecord,
      "claimId" | "verificationResult" | "verifiedByAdminId"
    >
  >,
): ClaimSupportEvaluation {
  const linkedEvidences = evidences.filter((ev) => ev.claimId === claim.id);
  const linkedVerifications = verifications.filter((ver) => ver.claimId === claim.id);

  const supportingEvidenceCount = linkedEvidences.filter(
    (ev) => ev.reviewStatus === "supports" && ev.reviewedByAdminId !== null,
  ).length;

  const contradictingEvidenceCount = linkedEvidences.filter(
    (ev) => ev.reviewStatus === "contradicts",
  ).length;

  const hasHumanCorroboration = linkedVerifications.some(
    (ver) =>
      ver.verificationResult === "corroborated" &&
      ver.verifiedByAdminId !== null,
  );

  const hasContradictedVerification = linkedVerifications.some(
    (ver) => ver.verificationResult === "contradicted",
  );

  const hasVerifiedSupport =
    (supportingEvidenceCount > 0 || hasHumanCorroboration) &&
    contradictingEvidenceCount === 0 &&
    !hasContradictedVerification &&
    claim.classification !== "pending_verification" &&
    claim.verificationStatus !== "contradicted";

  const requiresEditorialReview =
    claim.classification === "pending_verification" ||
    claim.verificationStatus === "pending" ||
    claim.verificationStatus === "unconfirmed" ||
    claim.verificationStatus === "contradicted" ||
    contradictingEvidenceCount > 0 ||
    hasContradictedVerification ||
    !hasVerifiedSupport;

  return {
    linkedEvidenceCount: linkedEvidences.length,
    supportingEvidenceCount,
    contradictingEvidenceCount,
    hasVerifiedSupport,
    requiresEditorialReview,
  };
}

/**
 * Calcula indicadores de integridad, contradicciones y pendientes del expediente.
 * Garantiza `canPublishDirectly: false` (Regla #10: publicar corresponde únicamente a US-008).
 */
export function evaluateDossierIntegritySummary(input: {
  sources: ReadonlyArray<DossierSourceRecord>;
  claims: ReadonlyArray<DossierClaimRecord>;
  evidences: ReadonlyArray<DossierEvidenceRecord>;
  verifications: ReadonlyArray<DossierVerificationRecord>;
  versions: ReadonlyArray<DossierVersionRecord>;
  corrections: ReadonlyArray<DossierCorrectionRecord>;
}): DossierIntegritySummary {
  const { sources, claims, evidences, verifications, versions, corrections } = input;

  const sourcesWithUrl = sources.filter(
    (s) => typeof s.sourceUrl === "string" && s.sourceUrl.trim().length > 0,
  ).length;

  const pendingReviewEvidencesCount = evidences.filter(
    (e) => e.reviewStatus === "pending_review",
  ).length;

  const factsCount = claims.filter((c) => c.classification === "fact").length;
  const statementsCount = claims.filter((c) => c.classification === "statement").length;
  const versionsCount = claims.filter((c) => c.classification === "version").length;
  const opinionsCount = claims.filter((c) => c.classification === "opinion").length;
  const pendingClaimsCount = claims.filter(
    (c) =>
      c.classification === "pending_verification" ||
      c.verificationStatus === "pending" ||
      c.verificationStatus === "unconfirmed" ||
      !c.hasVerifiedSupport,
  ).length;
  const supportedClaimsCount = claims.filter((c) => c.hasVerifiedSupport).length;
  const contradictedClaimsCount = claims.filter(
    (c) => c.verificationStatus === "contradicted" || c.contradictingEvidenceCount > 0,
  ).length;

  const contradictionsCount = verifications.filter(
    (v) =>
      v.verificationResult === "contradicted" ||
      (v.contradictionsSummary !== null && v.contradictionsSummary.trim().length > 0),
  ).length;

  const pendingVerificationsCount = verifications.filter(
    (v) =>
      v.verificationResult === "unconfirmed" ||
      !v.isHumanReviewed ||
      (v.pendingItems !== null && v.pendingItems.trim().length > 0),
  ).length;

  const hasPendingVerifications =
    sources.length === 0 ||
    pendingClaimsCount > 0 ||
    pendingReviewEvidencesCount > 0 ||
    pendingVerificationsCount > 0;

  const hasContradictions = contradictionsCount > 0 || contradictedClaimsCount > 0;

  const warnings: string[] = [];
  if (sources.length === 0) {
    warnings.push("El expediente aún no tiene fuentes consultadas registradas.");
  }
  if (pendingClaimsCount > 0) {
    warnings.push(
      `Hay ${pendingClaimsCount} afirmación(es) sin respaldo verificado por el administrador.`,
    );
  }
  if (pendingReviewEvidencesCount > 0) {
    warnings.push(
      `Hay ${pendingReviewEvidencesCount} evidencia(s) en estado pendiente de revisión humana.`,
    );
  }
  if (hasContradictions) {
    warnings.push(
      "Existen contradicciones documentadas entre fuentes; revisa el criterio editorial antes de avanzar a guion.",
    );
  }

  return {
    totalSources: sources.length,
    sourcesWithUrl,
    totalEvidences: evidences.length,
    pendingReviewEvidencesCount,
    totalClaims: claims.length,
    factsCount,
    statementsCount,
    versionsCount,
    opinionsCount,
    pendingClaimsCount,
    supportedClaimsCount,
    contradictedClaimsCount,
    totalVerifications: verifications.length,
    contradictionsCount,
    pendingVerificationsCount,
    totalVersions: versions.length,
    totalCorrections: corrections.length,
    hasPendingVerifications,
    hasContradictions,
    warnings,
    canPublishDirectly: false,
  };
}

export function buildDossierCode(dateIso: string, seedId: string): string {
  const compactDate = dateIso.slice(0, 10).replaceAll("-", "");
  const suffix = seedId.replaceAll("-", "").slice(0, 6).toUpperCase();
  return `EXP-${compactDate}-${suffix}`;
}
