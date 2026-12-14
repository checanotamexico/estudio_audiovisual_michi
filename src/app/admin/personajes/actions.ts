"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import {
  ADMIN_ASSETS_PATH,
  ADMIN_CHARACTERS_PATH,
  ADMIN_HOME_PATH,
} from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  detectForbiddenAutomationActor,
  toHumanAdminActor,
} from "@/lib/editorial/server";
import {
  LOCAL_ADAPTER_MAX_UPLOAD_BYTES,
  type CharacterStudioAssetClass,
} from "@/lib/storage/types";
import {
  activateCharacterVersion,
  createCharacterVersion,
  executeDoc06Decision,
  executeDoc06Revocation,
  registerStudioMediaAsset,
  updateStudioMediaAssetMetadata,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import type { StudioActionState } from "@/lib/studio/types";
import { parseCommaSeparatedTags } from "@/lib/studio/validation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function parseFormBoolean(
  value: FormDataEntryValue | null,
  defaultValue: boolean,
): boolean {
  if (value === null) {
    return defaultValue;
  }
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "on") {
    return true;
  }
  if (normalized === "false" || normalized === "0" || normalized === "off") {
    return false;
  }
  return defaultValue;
}

async function resolveStudioActionContext(): Promise<
  | {
      ok: true;
      actor: ReturnType<typeof toHumanAdminActor>;
      supabase: StudioSupabaseClient;
    }
  | { ok: false; state: StudioActionState }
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
    (await createSupabaseServerClient()) as unknown as StudioSupabaseClient;

  return {
    ok: true,
    actor: toHumanAdminActor(resolution.session),
    supabase,
  };
}

function revalidateStudioPaths(characterCode?: string | null) {
  revalidatePath(ADMIN_HOME_PATH);
  revalidatePath(ADMIN_CHARACTERS_PATH);
  revalidatePath(ADMIN_ASSETS_PATH);
  if (characterCode) {
    revalidatePath(`${ADMIN_CHARACTERS_PATH}/${characterCode.toUpperCase()}`);
  }
}

export async function recordDoc06DecisionAction(
  _previousState: StudioActionState,
  formData: FormData,
): Promise<StudioActionState> {
  const ctx = await resolveStudioActionContext();
  if (!ctx.ok) {
    return ctx.state;
  }

  const characterCode = String(formData.get("characterCode") ?? "").trim();
  const result = await executeDoc06Decision(ctx.supabase, ctx.actor, {
    characterId: String(formData.get("characterId") ?? ""),
    characterVersionId: String(formData.get("characterVersionId") ?? ""),
    reviewArea: String(formData.get("reviewArea") ?? "") as
      | "produccion_visual"
      | "direccion_editorial"
      | "etica_diversidad"
      | "legal",
    decision: String(formData.get("decision") ?? "") as "approved" | "rejected",
    reviewerName: String(formData.get("reviewerName") ?? "").trim() || null,
    notes: String(formData.get("notes") ?? "").trim() || null,
  });

  if (!result.ok) {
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

  revalidateStudioPaths(characterCode);
  return {
    status: "success",
    message:
      result.data.decision === "approved"
        ? `Aprobación DOC-06 registrada para el área ${result.data.review_area}.`
        : `Rechazo DOC-06 registrado en el historial para ${result.data.review_area}.`,
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function revokeDoc06ApprovalAction(
  _previousState: StudioActionState,
  formData: FormData,
): Promise<StudioActionState> {
  const ctx = await resolveStudioActionContext();
  if (!ctx.ok) {
    return ctx.state;
  }

  const characterCode = String(formData.get("characterCode") ?? "").trim();
  const result = await executeDoc06Revocation(ctx.supabase, ctx.actor, {
    initialApprovalId: String(formData.get("initialApprovalId") ?? ""),
    notes: String(formData.get("notes") ?? ""),
  });

  if (!result.ok) {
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

  revalidateStudioPaths(characterCode);
  return {
    status: "success",
    message:
      "Aprobación DOC-06 revocada. La gobernanza del personaje y la producción dependiente fueron recalculadas en servidor.",
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function activateCharacterVersionAction(
  _previousState: StudioActionState,
  formData: FormData,
): Promise<StudioActionState> {
  const ctx = await resolveStudioActionContext();
  if (!ctx.ok) {
    return ctx.state;
  }

  const characterCode = String(formData.get("characterCode") ?? "").trim();
  const result = await activateCharacterVersion(ctx.supabase, ctx.actor, {
    characterId: String(formData.get("characterId") ?? ""),
    characterVersionId: String(formData.get("characterVersionId") ?? ""),
  });

  if (!result.ok) {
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

  revalidateStudioPaths(characterCode);
  return {
    status: "success",
    message: "Versión activada como versión canónica vigente del personaje.",
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function createCharacterVersionAction(
  _previousState: StudioActionState,
  formData: FormData,
): Promise<StudioActionState> {
  const ctx = await resolveStudioActionContext();
  if (!ctx.ok) {
    return ctx.state;
  }

  const characterCode = String(formData.get("characterCode") ?? "").trim();
  const primaryHex = String(formData.get("primaryColorHex") ?? "#E6A23C").trim();
  const secondaryHex = String(formData.get("secondaryColorHex") ?? "#0B1220").trim();
  const accentHex = String(formData.get("accentColorHex") ?? "").trim();

  const canonicalColorsHex: Record<string, string> = {
    primary: primaryHex,
    secondary: secondaryHex,
    ...(accentHex ? { accent: accentHex } : {}),
  };

  const forbiddenStyles = parseCommaSeparatedTags(
    String(formData.get("voiceForbiddenStyles") ?? ""),
  );

  const sampleRateRaw = Number(formData.get("voiceSampleRateHz") ?? 48000);
  const targetLufsRaw = Number(formData.get("voiceTargetLufs") ?? -16);
  const voiceRefRaw = String(formData.get("voiceRefAssetId") ?? "").trim();
  const model3dRaw = String(formData.get("model3dAssetId") ?? "").trim();
  const parentVerRaw = String(formData.get("parentVersionId") ?? "").trim();

  const result = await createCharacterVersion(ctx.supabase, ctx.actor, {
    characterId: String(formData.get("characterId") ?? ""),
    parentVersionId: parentVerRaw || null,
    canonicalColorsHex,
    wardrobeAndTraits: {
      wardrobe: String(formData.get("wardrobeSummary") ?? "").trim(),
      distinctiveTraits: String(formData.get("distinctiveTraits") ?? "").trim(),
    },
    narrativeStyle: {
      register: String(formData.get("narrativeRegister") ?? "").trim(),
      editorialBoundary: String(formData.get("editorialBoundary") ?? "").trim(),
    },
    voiceProfileSpec: {
      language: String(formData.get("voiceLanguage") ?? "es-MX").trim() || "es-MX",
      accent: String(formData.get("voiceAccent") ?? "").trim(),
      pitch: String(formData.get("voicePitch") ?? "medium") as
        | "low"
        | "medium"
        | "high",
      speakingPace: String(formData.get("voiceSpeakingPace") ?? "measured") as
        | "calm"
        | "measured"
        | "dynamic"
        | "energetic",
      timbre: String(formData.get("voiceTimbre") ?? "").trim(),
      toneGuidelines: String(formData.get("voiceToneGuidelines") ?? "").trim(),
      forbiddenStyles,
      pronunciationGlossary: {},
      sampleRateHz: Number.isFinite(sampleRateRaw) ? sampleRateRaw : 48000,
      targetLufs: Number.isFinite(targetLufsRaw) ? targetLufsRaw : -16,
      providerCode:
        String(formData.get("voiceProviderCode") ?? "").trim() || null,
      providerVoiceRef:
        String(formData.get("voiceProviderVoiceRef") ?? "").trim() || null,
    },
    visualRefAssetId: String(formData.get("visualRefAssetId") ?? ""),
    voiceRefAssetId: voiceRefRaw || null,
    model3dAssetId: model3dRaw || null,
    changeReason: String(formData.get("changeReason") ?? ""),
  });

  if (!result.ok) {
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

  revalidateStudioPaths(characterCode);
  return {
    status: "success",
    message: `Versión v${result.data.version_number} creada en estado awaiting_approval (sin herencia DOC-06). Completa las 4 áreas DOC-06 para habilitarla.`,
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function registerStudioAssetAction(
  _previousState: StudioActionState,
  formData: FormData,
): Promise<StudioActionState> {
  const ctx = await resolveStudioActionContext();
  if (!ctx.ok) {
    return ctx.state;
  }

  const characterCode = String(formData.get("characterCode") ?? "").trim();
  const characterIdRaw = String(formData.get("characterId") ?? "").trim();
  const parentAssetRaw = String(formData.get("parentAssetId") ?? "").trim();
  const durationRaw = String(formData.get("durationMs") ?? "").trim();
  const durationMs =
    durationRaw.length > 0 && Number.isFinite(Number(durationRaw))
      ? Math.trunc(Number(durationRaw))
      : null;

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

  const result = await registerStudioMediaAsset(ctx.supabase, ctx.actor, {
    assetClass: String(formData.get("assetClass") ?? "") as CharacterStudioAssetClass,
    isOriginal: parseFormBoolean(formData.get("isOriginal"), true),
    parentAssetId: parentAssetRaw || null,
    characterId: characterIdRaw || null,
    sectionKey: String(formData.get("sectionKey") ?? "").trim() || null,
    manualTags: parseCommaSeparatedTags(String(formData.get("manualTags") ?? "")),
    isReusable: parseFormBoolean(formData.get("isReusable"), true),
    fileName,
    mimeType,
    contentBase64,
    durationMs,
    technicalMetadata: technicalNotes ? { notes: technicalNotes } : {},
  });

  if (!result.ok) {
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

  revalidateStudioPaths(characterCode);
  return {
    status: "success",
    message: `Activo registrado con SHA-256 ${result.data.sha256.slice(0, 12)}… (${result.data.retentionClass}).`,
    fieldErrors: {},
    entityId: result.data.id,
  };
}

export async function updateMediaAssetMetadataAction(
  _previousState: StudioActionState,
  formData: FormData,
): Promise<StudioActionState> {
  const ctx = await resolveStudioActionContext();
  if (!ctx.ok) {
    return ctx.state;
  }

  const assetId = String(formData.get("assetId") ?? "").trim();
  const characterCode = String(formData.get("characterCode") ?? "").trim();

  const result = await updateStudioMediaAssetMetadata(
    ctx.supabase,
    ctx.actor,
    assetId,
    {
      sectionKey: String(formData.get("sectionKey") ?? "").trim() || null,
      manualTags: parseCommaSeparatedTags(String(formData.get("manualTags") ?? "")),
      isReusable: parseFormBoolean(formData.get("isReusable"), false),
    },
  );

  if (!result.ok) {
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

  revalidateStudioPaths(characterCode);
  return {
    status: "success",
    message: "Metadatos editables del activo actualizados (SHA-256 y ubicación intactos).",
    fieldErrors: {},
    entityId: result.data.id,
  };
}
