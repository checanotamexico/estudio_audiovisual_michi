import type {
  ApprovalLedgerEntry,
  ApprovalPackageItemSnapshot,
  DeliverableActionEligibility,
  DeliverableVersionBase,
  EditorialActor,
  EditorialApprovalScope,
  EffectiveReviewStatus,
  PublicationGate,
  PublicationGateEvaluation,
} from "@/lib/editorial/types";
import {
  HASH_BOUND_APPROVAL_SCOPES,
  VERSIONED_APPROVAL_SCOPES,
} from "@/lib/editorial/types";

export type { PublicationGate } from "@/lib/editorial/types";

export const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export function isValidSha256(value: string | null | undefined): value is string {
  return typeof value === "string" && SHA256_HEX_REGEX.test(value);
}

export function isVersionedApprovalScope(scope: EditorialApprovalScope): boolean {
  return (VERSIONED_APPROVAL_SCOPES as readonly string[]).includes(scope);
}

export function isHashBoundApprovalScope(scope: EditorialApprovalScope): boolean {
  return (HASH_BOUND_APPROVAL_SCOPES as readonly string[]).includes(scope);
}

/**
 * Puerta básica de publicación por estado editorial.
 * Solo `"approved"` habilita pasar a la evaluación completa de versión, hash y vigencia.
 */
export function canPublish(gate: PublicationGate): boolean {
  return gate === "approved";
}

export function buildDeliverableStreamKey(input: {
  editionId: string;
  deliverableKind: DeliverableVersionBase["deliverableKind"];
  platformChannel: DeliverableVersionBase["platformChannel"];
  formatContract: string;
}): string {
  return [
    input.editionId,
    input.deliverableKind,
    input.platformChannel ?? "master",
    input.formatContract,
  ].join("::");
}

export type HumanActorCheckResult =
  | {
      ok: true;
      adminProfileId: string;
      authUserId: string;
      displayName: string;
    }
  | {
      ok: false;
      code: "WORKER_APPROVAL_FORBIDDEN" | "UNAUTHORIZED_ACTOR";
      message: string;
    };

/**
 * Regla innegociable: ningún worker, proceso de IA, servicio automatizado ni rol no administrativo
 * puede registrar, rechazar ni revocar una aprobación editorial humana.
 */
export function assertHumanAdminActor(actor: EditorialActor): HumanActorCheckResult {
  if (
    actor.kind === "worker" ||
    actor.kind === "ai" ||
    actor.kind === "system" ||
    actor.kind === "service_role"
  ) {
    return {
      ok: false,
      code: "WORKER_APPROVAL_FORBIDDEN",
      message:
        "Un worker, proceso de IA o service_role no puede registrar aprobaciones ni revocaciones editoriales humanas.",
    };
  }

  if (actor.kind !== "human_admin") {
    return {
      ok: false,
      code: "UNAUTHORIZED_ACTOR",
      message:
        "Solo el administrador humano autenticado y activo puede registrar decisiones editoriales.",
    };
  }

  if (actor.role !== "admin" || !actor.isActive || !actor.adminProfileId.trim()) {
    return {
      ok: false,
      code: "UNAUTHORIZED_ACTOR",
      message:
        "Tu perfil administrativo no está activo o no cuenta con rol de administrador autorizado.",
    };
  }

  return {
    ok: true,
    adminProfileId: actor.adminProfileId,
    authUserId: actor.authUserId,
    displayName: actor.displayName,
  };
}

export interface StreamVersionState {
  streamKey: string;
  latestVersionId: string;
  latestVersionNumber: number;
  isLatestVersion: boolean;
  isSuperseded: boolean;
  supersededByVersionId: string | null;
  supersededByVersionNumber: number | null;
}

/**
 * Calcula por flujo de entregable qué versión es la más reciente y marca
 * cualquier versión anterior como superada/invalidada por la nueva versión.
 */
export function resolveDeliverableStreamStates(
  deliverables: ReadonlyArray<DeliverableVersionBase>,
): Map<string, StreamVersionState> {
  const latestByStream = new Map<string, { id: string; versionNumber: number }>();

  for (const item of deliverables) {
    const streamKey = buildDeliverableStreamKey(item);
    const current = latestByStream.get(streamKey);
    if (!current || item.versionNumber > current.versionNumber) {
      latestByStream.set(streamKey, {
        id: item.id,
        versionNumber: item.versionNumber,
      });
    }
  }

  const states = new Map<string, StreamVersionState>();
  for (const item of deliverables) {
    const streamKey = buildDeliverableStreamKey(item);
    const latest = latestByStream.get(streamKey)!;
    const isLatestVersion = item.id === latest.id && item.versionNumber === latest.versionNumber;
    const isSuperseded = latest.versionNumber > item.versionNumber;

    states.set(item.id, {
      streamKey,
      latestVersionId: latest.id,
      latestVersionNumber: latest.versionNumber,
      isLatestVersion,
      isSuperseded,
      supersededByVersionId: isSuperseded ? latest.id : null,
      supersededByVersionNumber: isSuperseded ? latest.versionNumber : null,
    });
  }

  return states;
}

/**
 * Verifica si un registro de `editorial_approvals` está vigente (aprobado y no revocado).
 */
export function isApprovalLedgerEntryActive(
  approval: Pick<ApprovalLedgerEntry, "id" | "decision">,
  allEntries: ReadonlyArray<Pick<ApprovalLedgerEntry, "decision" | "revokesApprovalId">>,
): boolean {
  if (approval.decision !== "approved" && approval.decision !== "exception_approved") {
    return false;
  }

  return !allEntries.some(
    (entry) =>
      entry.decision === "revoked" && entry.revokesApprovalId === approval.id,
  );
}

export interface PublicationGateInput {
  actor?: EditorialActor;
  deliverable: DeliverableVersionBase;
  latestVersionNumberInStream: number;
  latestVersionIdInStream?: string;
  approval: ApprovalLedgerEntry | null;
  revocationEntry?: Pick<ApprovalLedgerEntry, "id" | "decision" | "revokesApprovalId"> | null;
  packageItems?: ReadonlyArray<ApprovalPackageItemSnapshot>;
  unresolvedBlockingQaCount?: number;
  doc06Valid?: boolean;
  idempotencyKey?: string;
}

/**
 * Evalúa integralmente si una versión específica de entregable puede publicarse.
 * Regla de negocio innegociable: si falta aprobación humana vigente sobre la versión
 * y hash SHA-256 exactos, o si existe una nueva versión que invalida la anterior,
 * la publicación queda bloqueada.
 */
export function evaluatePublicationGate(
  input: PublicationGateInput,
): PublicationGateEvaluation {
  const {
    actor,
    deliverable,
    latestVersionNumberInStream,
    latestVersionIdInStream,
    approval,
    revocationEntry,
    packageItems = [],
    unresolvedBlockingQaCount = 0,
    doc06Valid = true,
    idempotencyKey,
  } = input;

  if (actor) {
    const actorCheck = assertHumanAdminActor(actor);
    if (!actorCheck.ok) {
      return {
        allowed: false,
        code: actorCheck.code,
        reason: actorCheck.message,
      };
    }
  }

  if (idempotencyKey !== undefined && idempotencyKey.trim().length === 0) {
    return {
      allowed: false,
      code: "INVALID_IDEMPOTENCY_KEY",
      reason: "Se requiere una clave de idempotencia no vacía para autorizar publicación.",
    };
  }

  if (deliverable.approvalGate === "rejected") {
    return {
      allowed: false,
      code: "VERSION_REJECTED",
      reason:
        "Esta versión fue rechazada editorialmente y no puede publicarse ni reactivarse. Genera y aprueba una nueva versión.",
    };
  }

  if (latestVersionNumberInStream > deliverable.versionNumber) {
    return {
      allowed: false,
      code: "SUPERSEDED_BY_NEW_VERSION",
      reason: `La aprobación de la versión v${deliverable.versionNumber} quedó invalidada porque existe una versión más reciente (v${latestVersionNumberInStream}). Se requiere una nueva aprobación explícita sobre v${latestVersionNumberInStream}.`,
      details: {
        deliverableVersionNumber: deliverable.versionNumber,
        latestVersionNumber: latestVersionNumberInStream,
        latestVersionId: latestVersionIdInStream ?? null,
      },
    };
  }

  if (!canPublish(deliverable.approvalGate) || !deliverable.finalApprovalId || !approval) {
    return {
      allowed: false,
      code: "MISSING_FINAL_APPROVAL",
      reason:
        "Publicación bloqueada: falta la aprobación final expresa del administrador sobre esta versión.",
    };
  }

  if (
    approval.decision === "revoked" ||
    !approval.isActive ||
    approval.revokedByApprovalId !== null ||
    (revocationEntry &&
      revocationEntry.decision === "revoked" &&
      revocationEntry.revokesApprovalId === approval.id)
  ) {
    return {
      allowed: false,
      code: "APPROVAL_REVOKED",
      reason:
        "Publicación bloqueada: la aprobación editorial de esta versión fue revocada y ya no habilita la publicación.",
      details: {
        approvalId: approval.id,
        revokedByApprovalId:
          approval.revokedByApprovalId ?? revocationEntry?.id ?? null,
      },
    };
  }

  if (approval.decision !== "approved") {
    return {
      allowed: false,
      code: "MISSING_FINAL_APPROVAL",
      reason:
        "Publicación bloqueada: la decisión vinculada no corresponde a una aprobación final expresa.",
    };
  }

  if (approval.id !== deliverable.finalApprovalId) {
    return {
      allowed: false,
      code: "APPROVAL_VERSION_MISMATCH",
      reason:
        "Publicación bloqueada: el identificador de aprobación no coincide con la aprobación final vinculada al entregable.",
    };
  }

  if (approval.approvalScope === "deliverable_final") {
    if (
      approval.targetEntityId !== deliverable.id ||
      approval.targetVersionNumber !== deliverable.versionNumber
    ) {
      return {
        allowed: false,
        code: "APPROVAL_VERSION_MISMATCH",
        reason:
          "Publicación bloqueada: la aprobación pertenece a una versión distinta y no puede reutilizarse.",
        details: {
          expectedDeliverableId: deliverable.id,
          approvalTargetEntityId: approval.targetEntityId,
          expectedVersionNumber: deliverable.versionNumber,
          approvalVersionNumber: approval.targetVersionNumber,
        },
      };
    }

    if (
      !isValidSha256(deliverable.contentSha256) ||
      !isValidSha256(approval.targetSha256) ||
      approval.targetSha256 !== deliverable.contentSha256
    ) {
      return {
        allowed: false,
        code: "APPROVAL_HASH_MISMATCH",
        reason:
          "Publicación bloqueada: el hash SHA-256 del contenido no coincide con el hash aprobado.",
        details: {
          expectedSha256: deliverable.contentSha256,
          approvalSha256: approval.targetSha256,
        },
      };
    }
  } else if (approval.approvalScope === "approval_package") {
    const matchingItem = packageItems.find(
      (item) =>
        item.packageId === approval.targetEntityId &&
        item.deliverableVersionId === deliverable.id,
    );

    if (!matchingItem || matchingItem.itemVersionNumber !== deliverable.versionNumber) {
      return {
        allowed: false,
        code: "APPROVAL_VERSION_MISMATCH",
        reason:
          "Publicación bloqueada: el paquete aprobado no cubre exactamente esta versión de entregable.",
      };
    }

    if (
      !isValidSha256(deliverable.contentSha256) ||
      matchingItem.itemSha256 !== deliverable.contentSha256
    ) {
      return {
        allowed: false,
        code: "APPROVAL_HASH_MISMATCH",
        reason:
          "Publicación bloqueada: el hash SHA-256 del paquete sellado no coincide con esta versión.",
      };
    }
  } else {
    return {
      allowed: false,
      code: "INVALID_APPROVAL_SCOPE",
      reason: `Publicación bloqueada: el ámbito '${approval.approvalScope}' no autoriza publicación final de entregables.`,
    };
  }

  if (
    deliverable.editionType !== "daily_regular" &&
    deliverable.proposalGate !== "approved"
  ) {
    return {
      allowed: false,
      code: "SPECIAL_PROPOSAL_UNAPPROVED",
      reason:
        "Publicación bloqueada: las ediciones especiales requieren propuesta editorial aprobada antes de publicar.",
    };
  }

  if (
    unresolvedBlockingQaCount > 0 ||
    deliverable.qaStatus === "failed_blocking" ||
    deliverable.qaStatus === "pending"
  ) {
    return {
      allowed: false,
      code: "BLOCKING_QA_UNRESOLVED",
      reason:
        deliverable.qaStatus === "pending"
          ? "Publicación bloqueada: el control de calidad (QA) aún está pendiente."
          : "Publicación bloqueada: existen controles QA bloqueantes fallidos sin excepción justificada.",
    };
  }

  if (!doc06Valid) {
    return {
      allowed: false,
      code: "DOC06_GOVERNANCE_INVALID",
      reason:
        "Publicación bloqueada: el entregable incluye un personaje cuya gobernanza DOC-06 ya no está vigente.",
    };
  }

  return {
    allowed: true,
    approvalId: approval.id,
    deliverableVersionId: deliverable.id,
    versionNumber: deliverable.versionNumber,
    contentSha256: deliverable.contentSha256,
    decidedBy: approval.decidedBy,
    decidedAt: approval.decidedAt,
  };
}

export function resolveEffectiveReviewStatus(input: {
  approvalGate: PublicationGate;
  isSuperseded: boolean;
  activeApproval: ApprovalLedgerEntry | null;
  latestDecision: ApprovalLedgerEntry | null;
}): EffectiveReviewStatus {
  if (input.isSuperseded) {
    return "superseded";
  }

  if (input.approvalGate === "approved" && input.activeApproval) {
    return "approved_active";
  }

  if (input.approvalGate === "rejected") {
    return "rejected";
  }

  if (input.latestDecision?.decision === "revoked") {
    return "revoked";
  }

  return "pending";
}

export function evaluateDeliverableActionEligibility(input: {
  deliverable: DeliverableVersionBase;
  isSuperseded: boolean;
  supersededByVersionNumber: number | null;
  activeApproval: ApprovalLedgerEntry | null;
  unresolvedBlockingQaCount: number;
  doc06Valid: boolean;
}): DeliverableActionEligibility {
  const {
    deliverable,
    isSuperseded,
    supersededByVersionNumber,
    activeApproval,
    unresolvedBlockingQaCount,
    doc06Valid,
  } = input;

  let canApprove = true;
  let approveBlockedReason: string | null = null;
  let canReject = true;
  let rejectBlockedReason: string | null = null;
  let canRevoke = false;
  let revokeBlockedReason: string | null = "Esta versión no tiene una aprobación vigente para revocar.";

  if (isSuperseded) {
    canApprove = false;
    approveBlockedReason = `Versión superada por v${supersededByVersionNumber}. Revisa y aprueba la versión más reciente.`;
    canReject = false;
    rejectBlockedReason = `Versión superada por v${supersededByVersionNumber}.`;
  } else if (deliverable.approvalGate === "rejected") {
    canApprove = false;
    approveBlockedReason = "Una versión rechazada no puede reactivarse; genera una nueva versión.";
    canReject = false;
    rejectBlockedReason = "Esta versión ya fue rechazada.";
  } else if (deliverable.approvalGate === "approved" && activeApproval) {
    canApprove = false;
    approveBlockedReason = "Esta versión ya cuenta con una aprobación vigente.";
    canReject = false;
    rejectBlockedReason = "Para retirar una aprobación vigente debes revocarla explícitamente con motivo.";
  } else {
    if (
      deliverable.editionType !== "daily_regular" &&
      deliverable.proposalGate !== "approved"
    ) {
      canApprove = false;
      approveBlockedReason =
        "La edición especial requiere propuesta aprobada antes de aprobar su versión final.";
    } else if (
      unresolvedBlockingQaCount > 0 ||
      deliverable.qaStatus === "failed_blocking"
    ) {
      canApprove = false;
      approveBlockedReason =
        "Existen controles QA bloqueantes fallidos sin excepción justificada.";
    } else if (deliverable.qaStatus === "pending") {
      canApprove = false;
      approveBlockedReason =
        "El QA aún está pendiente; se requiere QA aprobado o excepción justificada.";
    } else if (!doc06Valid) {
      canApprove = false;
      approveBlockedReason =
        "Al menos un personaje incluido no tiene gobernanza DOC-06 vigente.";
    }
  }

  if (activeApproval && activeApproval.isActive) {
    canRevoke = true;
    revokeBlockedReason = null;
  }

  return {
    canApprove,
    approveBlockedReason,
    canReject,
    rejectBlockedReason,
    canRevoke,
    revokeBlockedReason,
  };
}
