"use server";

import { revalidatePath } from "next/cache";
import { ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  addDossierClaim,
  addDossierEvidence,
  addDossierSource,
  addDossierVerification,
  createDossierCorrection,
  createDossierVersion,
  createEditorialDossier,
  toHumanDossierActor,
  type DossierSupabaseClient,
} from "@/lib/dossier/server";
import {
  decideUpdateProposalSchema,
  monitorUpdateRequestSchema,
  updateMonitorPolicySchema,
} from "@/lib/dossier/updates";
import {
  createUpdateMonitorPolicyVersion,
  decideUpdateProposal,
  monitorDossierForUpdates,
} from "@/lib/dossier/updates-server";
import {
  candidateSourceInputSchema,
  runDossierVerificationRequestSchema,
  updateVerificationPolicySchema,
  type CandidateSourceInput,
} from "@/lib/dossier/verification";
import {
  createVerificationPolicyVersion,
  runDossierSourceVerification,
} from "@/lib/dossier/verification-server";
import {
  addDossierClaimSchema,
  addDossierEvidenceSchema,
  addDossierSourceSchema,
  addDossierVerificationSchema,
  createDossierCorrectionSchema,
  createDossierSchema,
  createDossierVersionSchema,
  type DossierActionState,
} from "@/lib/dossier/validation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function readString(formData: FormData, key: string): string | null {
  const raw = formData.get(key);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveAdminActionContext(): Promise<
  | {
      ok: true;
      actor: ReturnType<typeof toHumanDossierActor>;
      supabase: DossierSupabaseClient;
    }
  | { ok: false; state: DossierActionState }
> {
  const resolution = await getAdminAuthContext();
  if (resolution.status !== "authorized") {
    return {
      ok: false,
      state: {
        status: resolution.status === "error" ? "error" : "forbidden",
        message:
          resolution.status === "error"
            ? "No fue posible verificar la sesión administrativa."
            : "Solo el administrador humano activo puede modificar expedientes editoriales.",
      },
    };
  }

  const supabase =
    (await createSupabaseServerClient()) as unknown as DossierSupabaseClient;

  return {
    ok: true,
    actor: toHumanDossierActor(resolution.session),
    supabase,
  };
}

export async function createDossierAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const parsed = createDossierSchema.safeParse({
    newsItemId: readString(formData, "newsItemId"),
    title: readString(formData, "title") ?? "",
    summary: readString(formData, "summary") ?? "",
    category: readString(formData, "category") ?? "",
    regionScope: readString(formData, "regionScope") ?? "mexico",
    editorialStatus: readString(formData, "editorialStatus") ?? "open",
    contextNotes: readString(formData, "contextNotes"),
    isTragic: formData.get("isTragic") === "on",
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Revisa los datos del expediente.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createEditorialDossier(ctx.supabase, ctx.actor, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(ADMIN_DOSSIERS_PATH);
  return {
    status: "success",
    message: `Expediente ${res.data.dossier_code} creado con versión inicial v1 y registrado en auditoría.`,
    recordId: res.data.id,
  };
}

export async function addDossierSourceAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const parsed = addDossierSourceSchema.safeParse({
    sourceName: readString(formData, "sourceName") ?? "",
    sourceUrl: readString(formData, "sourceUrl"),
    sourceType: readString(formData, "sourceType") ?? "official",
    authorOrEntity: readString(formData, "authorOrEntity"),
    publishedAt: readString(formData, "publishedAt"),
    consultedAt: readString(formData, "consultedAt"),
    excerpt: readString(formData, "excerpt") ?? "",
    reliabilityTier: readString(formData, "reliabilityTier") ?? "standard",
    availabilityStatus: readString(formData, "availabilityStatus") ?? "available",
    editorNotes: readString(formData, "editorNotes"),
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Datos de fuente inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await addDossierSource(ctx.supabase, ctx.actor, dossierId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  return {
    status: "success",
    message: "Fuente registrada conservando URL original y fecha de consulta inmutables.",
    recordId: res.data.id,
  };
}

export async function addDossierClaimAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const parsed = addDossierClaimSchema.safeParse({
    claimText: readString(formData, "claimText") ?? "",
    classification: readString(formData, "classification") ?? "pending_verification",
    attribution: readString(formData, "attribution"),
    verificationStatus: readString(formData, "verificationStatus") ?? "pending",
    editorNotes: readString(formData, "editorNotes"),
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Datos de afirmación inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await addDossierClaim(ctx.supabase, ctx.actor, dossierId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  return {
    status: "success",
    message: "Elemento informativo clasificado y registrado en el expediente.",
    recordId: res.data.id,
  };
}

export async function addDossierEvidenceAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const parsed = addDossierEvidenceSchema.safeParse({
    sourceId: readString(formData, "sourceId") ?? "",
    claimId: readString(formData, "claimId"),
    evidenceType: readString(formData, "evidenceType") ?? "document",
    excerptOrData: readString(formData, "excerptOrData") ?? "",
    reviewStatus: readString(formData, "reviewStatus") ?? "pending_review",
    observations: readString(formData, "observations"),
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Datos de evidencia inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await addDossierEvidence(ctx.supabase, ctx.actor, dossierId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  return {
    status: "success",
    message: "Evidencia vinculada a la fuente y conservada de forma inmutable.",
    recordId: res.data.id,
  };
}

export async function addDossierVerificationAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const contrastedSourceIds = formData
    .getAll("contrastedSourceIds")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);

  const parsed = addDossierVerificationSchema.safeParse({
    claimId: readString(formData, "claimId"),
    sourceUrl: readString(formData, "sourceUrl") ?? "",
    claimType: readString(formData, "claimType") ?? "pending_verification",
    excerptSummary: readString(formData, "excerptSummary") ?? "",
    verificationResult: readString(formData, "verificationResult") ?? "unconfirmed",
    contrastedSourceIds,
    agreementsSummary: readString(formData, "agreementsSummary"),
    contradictionsSummary: readString(formData, "contradictionsSummary"),
    editorialCriteria: readString(formData, "editorialCriteria"),
    pendingItems: readString(formData, "pendingItems"),
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Datos de verificación inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await addDossierVerification(ctx.supabase, ctx.actor, dossierId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  return {
    status: "success",
    message: "Verificación y contraste de fuentes registrados en el historial inmutable.",
    recordId: res.data.id,
  };
}

export async function createDossierVersionAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const parsed = createDossierVersionSchema.safeParse({
    title: readString(formData, "title") ?? "",
    summary: readString(formData, "summary") ?? "",
    contextNotes: readString(formData, "contextNotes"),
    editorialStatus: readString(formData, "editorialStatus") ?? "in_verification",
    changeReason: readString(formData, "changeReason") ?? "",
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Datos de nueva versión inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createDossierVersion(ctx.supabase, ctx.actor, dossierId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  return {
    status: "success",
    message: `Nueva versión v${res.data.version_number} guardada sin alterar versiones previas.`,
    recordId: res.data.id,
  };
}

export async function createDossierCorrectionAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const affectedEditionIds = formData
    .getAll("affectedEditionIds")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  const affectedCapsuleIds = formData
    .getAll("affectedCapsuleIds")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);

  const parsed = createDossierCorrectionSchema.safeParse({
    correctedField: readString(formData, "correctedField") ?? "",
    detectedUpdateSummary: readString(formData, "detectedUpdateSummary") ?? "",
    proposedAction: readString(formData, "proposedAction") ?? "",
    correctionReason: readString(formData, "correctionReason") ?? "",
    newTitle: readString(formData, "newTitle"),
    newSummary: readString(formData, "newSummary"),
    newContextNotes: readString(formData, "newContextNotes"),
    affectedEditionIds,
    affectedCapsuleIds,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Datos de corrección inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createDossierCorrection(ctx.supabase, ctx.actor, dossierId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  return {
    status: "success",
    message:
      "Corrección editorial registrada con nueva versión trazable y en espera de aprobación (US-008).",
    recordId: res.data.id,
  };
}

export async function runDossierVerificationAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const triggerMode = readString(formData, "triggerMode") === "threshold" ? "threshold" : "manual";
  const skipLiveLinkCheck = readString(formData, "skipLiveLinkCheck") === "true";

  const extraMedium = readString(formData, "extraSourceMedium");
  const extraUrl = readString(formData, "extraSourceUrl");
  const extraExcerpt = readString(formData, "extraSourceExcerpt");
  const extraPublishedAt = readString(formData, "extraSourcePublishedAt");

  const additionalSources: CandidateSourceInput[] = [];
  if (extraMedium || extraUrl || extraExcerpt) {
    const parsedExtra = candidateSourceInputSchema.safeParse({
      medio: extraMedium ?? "",
      url: extraUrl ?? "",
      extracto: extraExcerpt ?? "",
      fechaPublicacion: extraPublishedAt ?? "no_disponible",
    });
    if (!parsedExtra.success) {
      return {
        status: "validation_error",
        message:
          parsedExtra.error.issues[0]?.message ??
          "Datos de fuente adicional inválidos.",
      };
    }
    additionalSources.push(parsedExtra.data);
  }

  const parsed = runDossierVerificationRequestSchema.safeParse({
    triggerMode,
    additionalSources,
    skipLiveLinkCheck,
    useLlm: false,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Parámetros de verificación inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await runDossierSourceVerification(
    ctx.supabase,
    ctx.actor,
    dossierId,
    parsed.data,
  );
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  if (!res.data.triggered || !res.data.report) {
    return {
      status: "success",
      message: `Verificación por umbral no disparada: ${res.data.triggerReason}`,
    };
  }

  return {
    status: "success",
    message: `Reporte v${res.data.report.reportVersion} generado (${res.data.report.verificationStatus}): ${res.data.report.independentSourcesCount} fuente(s) independiente(s), ${res.data.report.inconsistencies.length} inconsistencia(s). Sin auto-corrección ni auto-aprobación.`,
    recordId: res.data.report.id,
  };
}

export async function saveVerificationPolicyAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  const parsed = updateVerificationPolicySchema.safeParse({
    minCompositePriority: Number(readString(formData, "minCompositePriority") ?? "65"),
    minSocialImpact: Number(readString(formData, "minSocialImpact") ?? "70"),
    minIndependentSources: Number(readString(formData, "minIndependentSources") ?? "2"),
    requireUrlResolution: readString(formData, "requireUrlResolution") !== "false",
    changeReason: readString(formData, "changeReason") ?? "",
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message:
        parsed.error.issues[0]?.message ??
        "Umbral de verificación inválido.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createVerificationPolicyVersion(
    ctx.supabase,
    ctx.actor,
    parsed.data,
  );
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  if (dossierId) {
    revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  }
  return {
    status: "success",
    message: `Política de umbral v${res.data.versionNumber} activada (prioridad >= ${res.data.minCompositePriority}, impacto >= ${res.data.minSocialImpact}, mín. ${res.data.minIndependentSources} fuentes).`,
    recordId: res.data.id,
  };
}

export async function monitorDossierUpdateAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  if (!dossierId) {
    return { status: "validation_error", message: "Falta el identificador del expediente." };
  }

  const parsed = monitorUpdateRequestSchema.safeParse({
    sourceName: readString(formData, "sourceName") ?? "",
    sourceUrl: readString(formData, "sourceUrl") ?? "",
    updateExcerpt: readString(formData, "updateExcerpt") ?? "",
    proposedTitle: readString(formData, "proposedTitle") ?? undefined,
    proposedSummary: readString(formData, "proposedSummary") ?? undefined,
    isSourceSelfCorrection: readString(formData, "isSourceSelfCorrection") === "true",
    allowAnyLifecycleStatus: true,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message:
        parsed.error.issues[0]?.message ?? "Datos de actualización entrante inválidos.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await monitorDossierForUpdates(
    ctx.supabase,
    ctx.actor,
    dossierId,
    parsed.data,
  );
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  const p = res.data.proposal;
  if (p.proposalStatus === "descartada_irrelevante") {
    return {
      status: "success",
      message: `Actualización descartada por relevancia baja (${p.relevanceScore}/100): ${p.dismissalReason ?? "sin cambios relevantes"}. Versión vigente intacta.`,
      recordId: p.id,
    };
  }

  return {
    status: "success",
    message: `Propuesta de corrección creada (${p.updateKind}, impacto ${p.impactLevel}, ${p.affectedPublications.length} publicación(es) afectada(s)). Aún NO aplicada; requiere tu aprobación explícita.`,
    recordId: p.id,
  };
}

export async function decideDossierUpdateAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  const proposalId = readString(formData, "proposalId");
  const decision = readString(formData, "decision");
  if (!dossierId || !proposalId) {
    return {
      status: "validation_error",
      message: "Faltan identificadores del expediente o la propuesta.",
    };
  }

  const parsed = decideUpdateProposalSchema.safeParse({
    decision: decision === "approve" ? "approve" : "reject",
    decisionNotes: readString(formData, "decisionNotes") ?? "",
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Documenta el motivo de decisión.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await decideUpdateProposal(
    ctx.supabase,
    ctx.actor,
    dossierId,
    proposalId,
    parsed.data,
  );
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  if (res.data.createdVersion) {
    return {
      status: "success",
      message: `Corrección aprobada y aplicada como nueva versión v${res.data.createdVersion.version_number}. La versión previa se conserva inmutable y NO se republicó automáticamente.`,
      recordId: res.data.proposal.id,
    };
  }

  return {
    status: "success",
    message: "Propuesta de actualización rechazada; la versión vigente permanece sin cambios.",
    recordId: res.data.proposal.id,
  };
}

export async function saveUpdatePolicyAction(
  _prev: DossierActionState,
  formData: FormData,
): Promise<DossierActionState> {
  const dossierId = readString(formData, "dossierId");
  const parsed = updateMonitorPolicySchema.safeParse({
    minRelevanceScore: Number(readString(formData, "minRelevanceScore") ?? "45"),
    autoFlagSourceCorrections: readString(formData, "autoFlagSourceCorrections") !== "false",
    changeReason: readString(formData, "changeReason") ?? "",
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Umbral de relevancia inválido.",
    };
  }

  const ctx = await resolveAdminActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createUpdateMonitorPolicyVersion(
    ctx.supabase,
    ctx.actor,
    parsed.data,
  );
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  if (dossierId) {
    revalidatePath(`${ADMIN_DOSSIERS_PATH}/${dossierId}`);
  }
  return {
    status: "success",
    message: `Política de monitoreo v${res.data.versionNumber} activada (relevancia mín. ${res.data.minRelevanceScore}/100).`,
    recordId: res.data.id,
  };
}
