"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import {
  ADMIN_ASSETS_PATH,
  ADMIN_HOME_PATH,
  ADMIN_SCENERY_PATH,
} from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  detectForbiddenAutomationActor,
  toHumanAdminActor,
} from "@/lib/editorial/server";
import {
  activateSceneryVersion,
  createSceneryItem,
  createSceneryLink,
  createSceneryVersion,
  deleteSceneryLink,
  executeSceneryApprovalDecision,
  executeSceneryApprovalRevocation,
  registerSceneryMediaAsset,
  type ScenerySupabaseClient,
  updateSceneryItemMetadata,
} from "@/lib/scenery/server";
import type {
  SceneryActionState,
  SceneryCategory,
  SceneryItemKind,
  SceneryLinkType,
} from "@/lib/scenery/types";
import {
  LOCAL_ADAPTER_MAX_UPLOAD_BYTES,
  type SceneryStudioAssetClass,
} from "@/lib/storage/types";
import { parseCommaSeparatedTags } from "@/lib/studio/validation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function resolveSceneryActionContext(): Promise<
  | {
      ok: true;
      actor: ReturnType<typeof toHumanAdminActor>;
      supabase: ScenerySupabaseClient;
    }
  | { ok: false; state: SceneryActionState }
> {
  const requestHeaders = await headers();
  const automationCheck = detectForbiddenAutomationActor(requestHeaders);
  if (automationCheck.forbidden) {
    return {
      ok: false,
      state: {
        status: "forbidden",
        message: automationCheck.reason,
        fieldErrors: {},
      },
    };
  }

  const resolution = await getAdminAuthContext();
  if (resolution.status === "unauthenticated") {
    return {
      ok: false,
      state: {
        status: "forbidden",
        message:
          resolution.reason === "session_expired"
            ? "Tu sesión expiró. Inicia sesión nuevamente."
            : "Autenticación administrativa requerida.",
        fieldErrors: {},
      },
    };
  }
  if (resolution.status === "forbidden") {
    return {
      ok: false,
      state: {
        status: "forbidden",
        message: "Tu cuenta no cuenta con permisos administrativos activos.",
        fieldErrors: {},
      },
    };
  }
  if (resolution.status === "error") {
    return {
      ok: false,
      state: {
        status: "error",
        message: "No fue posible verificar tu sesión administrativa en este momento.",
        fieldErrors: {},
      },
    };
  }

  const supabase =
    (await createSupabaseServerClient()) as unknown as ScenerySupabaseClient;
  return {
    ok: true,
    actor: toHumanAdminActor(resolution.session),
    supabase,
  };
}

function revalidateSceneryPaths(code?: string | null) {
  revalidatePath(ADMIN_HOME_PATH);
  revalidatePath(ADMIN_SCENERY_PATH);
  revalidatePath(ADMIN_ASSETS_PATH);
  if (code) {
    revalidatePath(`${ADMIN_SCENERY_PATH}/${code.toUpperCase()}`);
  }
}

function toActionError(result: {
  statusCode: number;
  message: string;
}): SceneryActionState {
  return {
    status:
      result.statusCode === 422
        ? "validation_error"
        : result.statusCode === 403
          ? "forbidden"
          : "error",
    message: result.message,
    fieldErrors: {},
  };
}

function extractSectionKeysFromFormData(formData: FormData): string[] {
  const entries = formData
    .getAll("sectionKeys")
    .flatMap((entry) => parseCommaSeparatedTags(String(entry ?? "")));
  return Array.from(new Set(entries));
}

export async function createSceneryItemAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const result = await createSceneryItem(ctx.supabase, ctx.actor, {
    code: String(formData.get("code") ?? ""),
    itemKind: String(formData.get("itemKind") ?? "environment") as SceneryItemKind,
    category: String(formData.get("category") ?? "tv_set") as SceneryCategory,
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    regionTags: parseCommaSeparatedTags(String(formData.get("regionTags") ?? "")),
    sectionKeys: extractSectionKeysFromFormData(formData),
    manualTags: parseCommaSeparatedTags(String(formData.get("manualTags") ?? "")),
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(result.data.code);

  return {
    status: "success",
    message: `Elemento ${result.data.code} ("${result.data.name}") registrado en borrador. Crea su versión v1 y aprueba antes de activarlo.`,
    fieldErrors: {},
    entityId: result.data.id,
    entityCode: result.data.code,
  };
}

export async function updateSceneryItemMetadataAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const itemId = String(formData.get("sceneryItemId") ?? "").trim();
  const code = String(formData.get("sceneryCode") ?? "").trim();
  const rawLifecycle = String(formData.get("lifecycleStatus") ?? "").trim();
  const lifecycleStatus =
    rawLifecycle === "draft" || rawLifecycle === "archived"
      ? rawLifecycle
      : undefined;

  // AUD-02: no leer campos ausentes como [] ni sobrescribir section_keys/region_tags/manual_tags si no fueron enviados.
  const regionTags = formData.has("regionTags")
    ? parseCommaSeparatedTags(String(formData.get("regionTags") ?? ""))
    : undefined;
  const manualTags = formData.has("manualTags")
    ? parseCommaSeparatedTags(String(formData.get("manualTags") ?? ""))
    : undefined;
  const hasExplicitSectionsControl =
    formData.get("sectionKeysSubmitted") === "1" || formData.has("sectionKeys");
  const sectionKeys = hasExplicitSectionsControl
    ? extractSectionKeysFromFormData(formData)
    : undefined;

  const result = await updateSceneryItemMetadata(ctx.supabase, ctx.actor, itemId, {
    category: String(formData.get("category") ?? "") as SceneryCategory,
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    lifecycleStatus,
    regionTags,
    sectionKeys,
    manualTags,
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code || result.data.code);

  return {
    status: "success",
    message:
      result.data.lifecycle_status === "archived"
        ? `Elemento ${result.data.code} archivado. Su historial de versiones permanece inmutable.`
        : `Metadatos de ${result.data.code} actualizados correctamente.`,
    fieldErrors: {},
    entityId: result.data.id,
    entityCode: result.data.code,
  };
}

export async function registerSceneryMediaAssetAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const sceneryItemId = String(formData.get("sceneryItemId") ?? "").trim() || null;
  const entityCode = String(formData.get("sceneryCode") ?? "scenery").trim() || "scenery";
  const itemKind = String(formData.get("itemKind") ?? "environment") as SceneryItemKind;

  let fileName = String(formData.get("fileName") ?? "").trim();
  let mimeType = String(formData.get("mimeType") ?? "").trim();
  let contentBase64 = String(formData.get("contentBase64") ?? "").trim();

  const uploadedFile = formData.get("file");
  if (uploadedFile instanceof File && uploadedFile.size > 0) {
    if (uploadedFile.size > LOCAL_ADAPTER_MAX_UPLOAD_BYTES) {
      return {
        status: "validation_error",
        message: `El archivo "${uploadedFile.name}" (${uploadedFile.size} bytes) excede el límite de 8 MB del adaptador local (Opción B).`,
        fieldErrors: { file: "Archivo superior a 8 MB para el adaptador local." },
      };
    }
    fileName = fileName || uploadedFile.name;
    mimeType = mimeType || uploadedFile.type || "application/octet-stream";
    const arrayBuffer = await uploadedFile.arrayBuffer();
    contentBase64 = Buffer.from(arrayBuffer).toString("base64");
  }

  const technicalNotes = String(formData.get("technicalNotes") ?? "").trim();

  const result = await registerSceneryMediaAsset(ctx.supabase, ctx.actor, {
    sceneryItemId,
    entityCode,
    itemKind,
    assetClass: String(
      formData.get("assetClass") ?? "scene_background",
    ) as SceneryStudioAssetClass,
    sectionKey: String(formData.get("sectionKey") ?? "").trim() || null,
    manualTags: parseCommaSeparatedTags(String(formData.get("manualTags") ?? "")),
    isReusable: true,
    fileName,
    mimeType,
    contentBase64,
    technicalMetadata: technicalNotes ? { notes: technicalNotes } : {},
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(entityCode);

  return {
    status: "success",
    message: `Referencia registrada en media_assets con SHA-256 ${result.data.sha256.slice(0, 12)}… (binario local efímero Opción B).`,
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function createSceneryVersionAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const code = String(formData.get("sceneryCode") ?? "").trim();
  const model3dRaw = String(formData.get("model3dAssetId") ?? "").trim();
  const parentVerRaw = String(formData.get("parentVersionId") ?? "").trim();
  const additionalRefAssetIds = Array.from(
    new Set(
      formData
        .getAll("additionalRefAssetIds")
        .map((v) => String(v ?? "").trim())
        .filter((v) => v.length > 0),
    ),
  );

  const result = await createSceneryVersion(ctx.supabase, ctx.actor, {
    sceneryItemId: String(formData.get("sceneryItemId") ?? ""),
    parentVersionId: parentVerRaw || null,
    visualStyleSpec: {
      lighting: String(formData.get("lighting") ?? "").trim(),
      palette: String(formData.get("palette") ?? "").trim(),
      atmosphere: String(formData.get("atmosphere") ?? "").trim(),
    },
    spatialAndPropsSpec: {
      cameraFraming: String(formData.get("cameraFraming") ?? "").trim(),
      dimensionsOrScale: String(formData.get("dimensionsOrScale") ?? "").trim(),
      materials: String(formData.get("materials") ?? "").trim(),
    },
    technicalMetadata: {
      aspectRatio: String(formData.get("aspectRatio") ?? "16:9").trim() || "16:9",
    },
    visualRefAssetId: String(formData.get("visualRefAssetId") ?? ""),
    model3dAssetId: model3dRaw || null,
    additionalRefAssetIds,
    changeReason: String(formData.get("changeReason") ?? ""),
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code);

  return {
    status: "success",
    message: `Versión v${result.data.version_number} creada en estado awaiting_approval (sin herencia de aprobaciones).`,
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function recordSceneryDecisionAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const code = String(formData.get("sceneryCode") ?? "").trim();
  const verNumRaw = Number(formData.get("expectedVersionNumber"));

  const result = await executeSceneryApprovalDecision(ctx.supabase, ctx.actor, {
    sceneryItemId: String(formData.get("sceneryItemId") ?? ""),
    sceneryVersionId: String(formData.get("sceneryVersionId") ?? ""),
    decision: String(formData.get("decision") ?? "") as "approved" | "rejected",
    expectedVersionNumber: Number.isFinite(verNumRaw) && verNumRaw > 0 ? verNumRaw : undefined,
    expectedSpecSha256: String(formData.get("expectedSpecSha256") ?? "").trim() || undefined,
    rationale: String(formData.get("rationale") ?? "").trim() || null,
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code);

  return {
    status: "success",
    message:
      result.data.decision === "approved"
        ? "Versión aprobada en editorial_approvals. Ahora puede activarse."
        : "Versión rechazada en editorial_approvals. Crea una nueva versión para corregir.",
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function revokeSceneryApprovalAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const code = String(formData.get("sceneryCode") ?? "").trim();
  const sceneryItemId = String(formData.get("sceneryItemId") ?? "").trim();

  const result = await executeSceneryApprovalRevocation(
    ctx.supabase,
    ctx.actor,
    {
      approvalId: String(formData.get("approvalId") ?? ""),
      rationale: String(formData.get("rationale") ?? ""),
    },
    sceneryItemId ? { expectedSceneryItemId: sceneryItemId } : undefined,
  );

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code);

  return {
    status: "success",
    message:
      "Aprobación revocada en editorial_approvals. Si la versión estaba activa, fue desactivada automáticamente en servidor.",
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function activateSceneryVersionAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const code = String(formData.get("sceneryCode") ?? "").trim();
  const result = await activateSceneryVersion(ctx.supabase, ctx.actor, {
    sceneryItemId: String(formData.get("sceneryItemId") ?? ""),
    sceneryVersionId: String(formData.get("sceneryVersionId") ?? ""),
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code);

  return {
    status: "success",
    message: `Versión activada como referencia vigente de ${result.data.code}.`,
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function createSceneryLinkAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const code = String(formData.get("sceneryCode") ?? "").trim();
  const linkType = String(formData.get("linkType") ?? "") as SceneryLinkType;

  const result = await createSceneryLink(ctx.supabase, ctx.actor, {
    sceneryItemId: String(formData.get("sceneryItemId") ?? ""),
    linkType,
    relatedSceneryItemId:
      String(formData.get("relatedSceneryItemId") ?? "").trim() || null,
    characterId: String(formData.get("characterId") ?? "").trim() || null,
    sectionKey: String(formData.get("sectionKey") ?? "").trim() || null,
    placementNotes: String(formData.get("placementNotes") ?? "").trim() || null,
  });

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code);

  return {
    status: "success",
    message: "Asociación registrada y auditada correctamente.",
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function deleteSceneryLinkAction(
  _previousState: SceneryActionState,
  formData: FormData,
): Promise<SceneryActionState> {
  const ctx = await resolveSceneryActionContext();
  if (!ctx.ok) return ctx.state;

  const code = String(formData.get("sceneryCode") ?? "").trim();
  const sceneryItemId = String(formData.get("sceneryItemId") ?? "").trim();
  const linkId = String(formData.get("linkId") ?? "").trim();

  const result = await deleteSceneryLink(
    ctx.supabase,
    ctx.actor,
    linkId,
    sceneryItemId,
  );

  if (!result.ok) return toActionError(result);
  revalidateSceneryPaths(code);

  return {
    status: "success",
    message: "Asociación eliminada.",
    fieldErrors: {},
    entityId: result.data.id,
  };
}
