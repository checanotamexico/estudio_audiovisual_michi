"use server";

import { revalidatePath } from "next/cache";
import { ADMIN_NEWS_PATH } from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  EVALUATION_DIMENSIONS,
  EVALUATION_RUBRIC_VERSION,
  evaluateNewsRequestSchema,
  updateEvaluationWeightsSchema,
  type EvaluationWeights,
} from "@/lib/news/evaluation";
import {
  createEvaluationWeightsVersion,
  evaluateNewsItems,
} from "@/lib/news/evaluation-server";
import {
  createNewsSourceSchema,
  triggerResearchRunSchema,
  type NewsActionState,
} from "@/lib/news/schema";
import {
  createNewsSource,
  executeNewsResearchRun,
  toggleNewsSourceActive,
  type NewsSupabaseClient,
} from "@/lib/news/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function readString(formData: FormData, key: string): string | null {
  const raw = formData.get(key);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveAdminNewsActionContext(): Promise<
  | { ok: true; adminProfileId: string; supabase: NewsSupabaseClient }
  | { ok: false; state: NewsActionState }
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
            : "Solo el administrador humano activo puede operar el Centro de Noticias.",
      },
    };
  }

  const supabase =
    (await createSupabaseServerClient()) as unknown as NewsSupabaseClient;
  return {
    ok: true,
    adminProfileId: resolution.session.profile.id,
    supabase,
  };
}

export async function createNewsSourceAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const topics = formData
    .getAll("topics")
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);

  const parsed = createNewsSourceSchema.safeParse({
    slug: readString(formData, "slug") ?? "",
    name: readString(formData, "name") ?? "",
    sourceType: readString(formData, "sourceType") ?? "rss",
    regionScope: readString(formData, "regionScope") ?? "mexico",
    baseUrl: readString(formData, "baseUrl") ?? "",
    reliabilityTier: readString(formData, "reliabilityTier") ?? "standard",
    topics: topics.length > 0 ? topics : ["general"],
    scheduleCron: readString(formData, "scheduleCron"),
    rateLimitPerHour: readString(formData, "rateLimitPerHour") ?? "60",
    timeoutMs: readString(formData, "timeoutMs") ?? "8000",
    maxItemsPerRun: readString(formData, "maxItemsPerRun") ?? "15",
    isActive: true,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Revisa los datos de la fuente.",
    };
  }

  const ctx = await resolveAdminNewsActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createNewsSource(ctx.supabase, ctx.adminProfileId, parsed.data);
  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(ADMIN_NEWS_PATH);
  return {
    status: "success",
    message: `Fuente '${res.data.name}' conectada para cobertura ${res.data.regionScope}.`,
    sourceId: res.data.id,
  };
}

export async function toggleNewsSourceAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const sourceId = readString(formData, "sourceId");
  const nextActive = readString(formData, "isActive") === "true";
  if (!sourceId) {
    return { status: "validation_error", message: "Falta el identificador de fuente." };
  }

  const ctx = await resolveAdminNewsActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await toggleNewsSourceActive(
    ctx.supabase,
    ctx.adminProfileId,
    sourceId,
    nextActive,
  );
  if (!res.ok) {
    return { status: "error", message: res.message };
  }

  revalidatePath(ADMIN_NEWS_PATH);
  return {
    status: "success",
    message: `Fuente '${res.data.name}' ${nextActive ? "activada" : "pausada"}.`,
    sourceId: res.data.id,
  };
}

export async function runNewsResearchAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const region = readString(formData, "region");
  const resumeJobId = readString(formData, "resumeJobId");
  const cacheTtlMinutes = readString(formData, "cacheTtlMinutes") ?? "15";

  const parsed = triggerResearchRunSchema.safeParse({
    triggerMode: "on_demand",
    regions: region ? [region] : undefined,
    resumeJobId,
    cacheTtlMinutes: Number(cacheTtlMinutes),
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Parámetros de captura inválidos.",
    };
  }

  const ctx = await resolveAdminNewsActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await executeNewsResearchRun(ctx.supabase, parsed.data, {
    actorType: "admin",
    adminProfileId: ctx.adminProfileId,
  });

  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(ADMIN_NEWS_PATH);
  return {
    status: "success",
    message: `Corrida ${res.data.status}: ${res.data.itemsCreated} nuevas, ${res.data.itemsDeduplicated} duplicadas agrupadas, ${res.data.sourcesFailed} fuente(s) con error.`,
    jobId: res.data.jobId,
  };
}

export async function evaluateNewsItemsAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const newsItemId = readString(formData, "newsItemId");
  const forceReevaluate = readString(formData, "forceReevaluate") === "true";

  const parsed = evaluateNewsRequestSchema.safeParse({
    newsItemIds: newsItemId ? [newsItemId] : undefined,
    forceReevaluate,
    useLlm: false,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Parámetros de evaluación inválidos.",
    };
  }

  const ctx = await resolveAdminNewsActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await evaluateNewsItems(ctx.supabase, parsed.data, {
    actorType: "admin",
    adminProfileId: ctx.adminProfileId,
  });

  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(ADMIN_NEWS_PATH);
  return {
    status: "success",
    message: `Evaluación v-pesos ${res.data.weightConfigVersion}: ${res.data.evaluatedCount} evaluada(s), ${res.data.skippedUpToDateCount} al día, ${res.data.lowReliabilityCount} marcada(s) como baja_confiabilidad. Ninguna fue aprobada automáticamente.`,
  };
}

export async function saveEvaluationWeightsAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const weightsObj: Record<string, number> = {};
  for (const key of EVALUATION_DIMENSIONS) {
    const rawPct = readString(formData, `weight_${key}`);
    const pct = rawPct !== null ? Number(rawPct) : NaN;
    weightsObj[key] = Number.isFinite(pct) ? Number((pct / 100).toFixed(4)) : -1;
  }

  const parsed = updateEvaluationWeightsSchema.safeParse({
    weights: weightsObj as EvaluationWeights,
    changeReason: readString(formData, "changeReason") ?? "",
    rubricVersion: EVALUATION_RUBRIC_VERSION,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message:
        parsed.error.issues[0]?.message ??
        "Los 7 pesos deben sumar exactamente 100% y documentar el motivo del cambio.",
    };
  }

  const ctx = await resolveAdminNewsActionContext();
  if (!ctx.ok) return ctx.state;

  const res = await createEvaluationWeightsVersion(
    ctx.supabase,
    ctx.adminProfileId,
    parsed.data,
  );

  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(ADMIN_NEWS_PATH);
  return {
    status: "success",
    message: `Nueva versión de pesos v${res.data.versionNumber} activada y auditada. Puedes reevaluar la bandeja para reflejar el nuevo criterio.`,
  };
}
