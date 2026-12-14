"use server";

import { revalidatePath } from "next/cache";
import { ADMIN_RUNDOWN_PATH } from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";
import type { NewsActionState } from "@/lib/news/schema";
import type { NewsSupabaseClient } from "@/lib/news/server";
import {
  RUNDOWN_SECTION_KEYS,
  evaluateCoverageRequestSchema,
  updateSectionCoveragePolicySchema,
  type RundownSectionKey,
} from "@/lib/rundown/coverage";
import {
  createSectionCoveragePolicyVersion,
  evaluateAndRecordRundownCoverage,
} from "@/lib/rundown/coverage-server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function readString(formData: FormData, key: string): string | null {
  const raw = formData.get(key);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveAdminRundownContext(): Promise<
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
            : "Solo el administrador humano activo puede operar el control de escaleta.",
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

export async function recordRundownCoverageAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const sectionKey = readString(formData, "sectionKey");
  const validSectionKeys =
    sectionKey && (RUNDOWN_SECTION_KEYS as readonly string[]).includes(sectionKey)
      ? [sectionKey as RundownSectionKey]
      : undefined;

  const parsed = evaluateCoverageRequestSchema.safeParse({
    sectionKeys: validSectionKeys,
    recordProposals: true,
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message:
        parsed.error.issues[0]?.message ??
        "Parámetros de análisis de cobertura inválidos.",
    };
  }

  const ctx = await resolveAdminRundownContext();
  if (!ctx.ok) return ctx.state;

  const res = await evaluateAndRecordRundownCoverage(ctx.supabase, parsed.data, {
    actorType: "admin",
    adminProfileId: ctx.adminProfileId,
  });

  if (!res.ok) {
    return {
      status: res.statusCode === 403 ? "forbidden" : "error",
      message: res.message,
    };
  }

  revalidatePath(ADMIN_RUNDOWN_PATH);
  return {
    status: "success",
    message: `Evaluación US-013 (política v${res.data.policyVersion}): ${res.data.insufficientCount} sección(es) con cobertura insuficiente, ${res.data.sufficientCount} suficiente(s), ${res.data.recordedProposals.length} propuesta(s) registrada(s) en espera de aprobación humana.`,
  };
}

export async function saveCoveragePolicyAction(
  _prev: NewsActionState,
  formData: FormData,
): Promise<NewsActionState> {
  const parsed = updateSectionCoveragePolicySchema.safeParse({
    minQualifiedNewsPerSection: Number(
      readString(formData, "minQualifiedNewsPerSection") ?? "2",
    ),
    minCompositePriority: Number(readString(formData, "minCompositePriority") ?? "55"),
    minReliabilityScore: Number(readString(formData, "minReliabilityScore") ?? "50"),
    excludeLowReliability: readString(formData, "excludeLowReliability") !== "false",
    defaultSectionDurationSec: Number(
      readString(formData, "defaultSectionDurationSec") ?? "120",
    ),
    minReducedDurationSec: Number(
      readString(formData, "minReducedDurationSec") ?? "45",
    ),
    reductionRatio: Number(readString(formData, "reductionRatio") ?? "0.5"),
    changeReason: readString(formData, "changeReason") ?? "",
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message:
        parsed.error.issues[0]?.message ?? "Configuración de umbrales inválida.",
    };
  }

  const ctx = await resolveAdminRundownContext();
  if (!ctx.ok) return ctx.state;

  const res = await createSectionCoveragePolicyVersion(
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

  revalidatePath(ADMIN_RUNDOWN_PATH);
  return {
    status: "success",
    message: `Política de cobertura v${res.data.versionNumber} activada (mín. ${res.data.minQualifiedNewsPerSection} noticias calificadas, prioridad >= ${res.data.minCompositePriority}).`,
  };
}
