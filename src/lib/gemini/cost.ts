import "server-only";

export const GEMINI_FLASH_MODEL = "gemini-2.5-flash" as const;
export const GEMINI_PROVIDER_CODE = "google-gemini" as const;

// Tarifas aproximadas USD por 1M de tokens para gemini-2.5-flash
const GEMINI_FLASH_INPUT_USD_PER_1M = 0.15;
const GEMINI_FLASH_OUTPUT_USD_PER_1M = 0.6;
const GEMINI_FLASH_BLENDED_USD_PER_1M = 0.3;

export interface GeminiUsageMetadataLike {
  promptTokenCount?: number | null;
  candidatesTokenCount?: number | null;
  totalTokenCount?: number | null;
}

/**
 * Calcula el consumo de tokens y el costo estimado en USD para `gemini-2.5-flash`.
 */
export function calculateGeminiFlashCostUsd(
  usage?: GeminiUsageMetadataLike | null,
): { tokensUsed: number; costUsd: number } {
  if (!usage) {
    return { tokensUsed: 0, costUsd: 0 };
  }

  const promptTokens = Math.max(0, Number(usage.promptTokenCount ?? 0));
  const outputTokens = Math.max(0, Number(usage.candidatesTokenCount ?? 0));
  const totalTokens = Math.max(
    0,
    Number(usage.totalTokenCount ?? promptTokens + outputTokens),
  );

  if (totalTokens === 0 && promptTokens === 0 && outputTokens === 0) {
    return { tokensUsed: 0, costUsd: 0 };
  }

  const rawCost =
    promptTokens > 0 || outputTokens > 0
      ? (promptTokens * GEMINI_FLASH_INPUT_USD_PER_1M +
          outputTokens * GEMINI_FLASH_OUTPUT_USD_PER_1M) /
        1_000_000
      : (totalTokens * GEMINI_FLASH_BLENDED_USD_PER_1M) / 1_000_000;

  return {
    tokensUsed: totalTokens,
    costUsd: Number(Math.max(0, rawCost).toFixed(6)),
  };
}

export interface CostLedgerInsertInput {
  providerConfigId: string | null | undefined;
  editionId?: string | null;
  capsuleVersionId?: string | null;
  productionJobId?: string | null;
  processType: string;
  usageUnits: number;
  unitType?: string;
  costUsd: number;
}

/**
 * Registra consumo de tokens y costo USD en `cost_ledger` sin bloquear ni abortar
 * el flujo editorial o de generación si la inserción falla o falta `provider_config_id`.
 */
export async function recordCostLedgerNonBlocking(
  client: {
    from: (table: string) => {
      insert: (row: Record<string, unknown>) => PromiseLike<{ error?: unknown }>;
    };
  },
  entry: CostLedgerInsertInput,
): Promise<boolean> {
  if (!entry.providerConfigId) {
    return false;
  }

  try {
    const res = await client.from("cost_ledger").insert({
      provider_config_id: entry.providerConfigId,
      edition_id: entry.editionId ?? null,
      capsule_version_id: entry.capsuleVersionId ?? null,
      production_job_id: entry.productionJobId ?? null,
      process_type: entry.processType,
      usage_units: Math.max(0, Number(entry.usageUnits.toFixed(4))),
      unit_type: entry.unitType ?? "tokens",
      cost_usd: Math.max(0, Number(entry.costUsd.toFixed(6))),
    });
    return !res?.error;
  } catch {
    return false;
  }
}
