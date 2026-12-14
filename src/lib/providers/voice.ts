import { z } from "zod";

const FORBIDDEN_SECRET_KEY_PATTERN =
  /(?:api[_-]?key|secret|token|password|passwd|credential|private[_-]?key|bearer|authorization|service[_-]?role)/i;

/**
 * Comprueba recursivamente que ningún objeto de configuración no secreta
 * (`voice_profile_spec`, `provider_configs.non_secret_config`, `technical_metadata`)
 * incluya llaves sospechosas de credenciales o tokens.
 */
export function findForbiddenSecretKeys(
  value: unknown,
  prefix = "",
): string[] {
  if (!value || typeof value !== "object") {
    return [];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      findForbiddenSecretKeys(item, `${prefix}[${index}]`),
    );
  }

  const hits: string[] = [];
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_SECRET_KEY_PATTERN.test(key)) {
      hits.push(path);
    }
    if (typeof nested === "string") {
      const trimmed = nested.trim();
      const hasSecretPattern =
        /(?:^|[\s=:])(?:sk-|sb_secret_|ghp_|gho_|AIza|xox[baprs]-|xi-[A-Za-z0-9_-]{16,})/i.test(
          trimmed,
        ) ||
        /\bAKIA[0-9A-Z]{16}\b/.test(trimmed) ||
        /\bbearer\s+[A-Za-z0-9._-]{12,}\b/i.test(trimmed) ||
        /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/.test(
          trimmed,
        );
      if (hasSecretPattern) {
        hits.push(`${path} (valor con formato de secreto)`);
      }
    }
    hits.push(...findForbiddenSecretKeys(nested, path));
  }
  return hits;
}

export const VOICE_PITCH_LEVELS = ["low", "medium", "high"] as const;
export type VoicePitchLevel = (typeof VOICE_PITCH_LEVELS)[number];

export const VOICE_PACE_LEVELS = ["calm", "measured", "dynamic", "energetic"] as const;
export type VoicePaceLevel = (typeof VOICE_PACE_LEVELS)[number];

export const voiceProfileSpecSchema = z
  .object({
    language: z
      .string()
      .trim()
      .min(2, "Indica el idioma del perfil de voz (ej. es-MX).")
      .max(20)
      .default("es-MX"),
    accent: z
      .string()
      .trim()
      .min(2, "Describe el acento o variante regional.")
      .max(80),
    pitch: z.enum(VOICE_PITCH_LEVELS).default("medium"),
    speakingPace: z.enum(VOICE_PACE_LEVELS).default("measured"),
    timbre: z
      .string()
      .trim()
      .min(3, "Describe el timbre vocal del personaje.")
      .max(160),
    toneGuidelines: z
      .string()
      .trim()
      .min(5, "Incluye lineamientos de tono editorial para la voz.")
      .max(500),
    forbiddenStyles: z.array(z.string().trim().min(2).max(100)).max(12).default([]),
    pronunciationGlossary: z
      .record(z.string().trim().min(1).max(60), z.string().trim().min(1).max(120))
      .default({}),
    sampleRateHz: z.number().int().min(16000).max(96000).default(48000),
    targetLufs: z.number().min(-24).max(-10).default(-16),
    providerCode: z.string().trim().min(2).max(64).nullable().default(null),
    providerVoiceRef: z.string().trim().min(2).max(120).nullable().default(null),
  })
  .superRefine((data, ctx) => {
    const secretHits = findForbiddenSecretKeys(data);
    if (secretHits.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `El perfil de voz no puede incluir credenciales ni secretos (${secretHits.join(", ")}).`,
      });
    }
  });

export type VoiceProfileSpec = z.infer<typeof voiceProfileSpecSchema>;

export interface VoiceSynthesisRequest {
  readonly characterCode: string;
  readonly characterVersionId: string;
  readonly voiceRefAssetId: string | null;
  readonly voiceProfile: VoiceProfileSpec;
  readonly text: string;
  readonly idempotencyKey: string;
}

export interface VoiceSynthesisDryRunReceipt {
  readonly providerCode: string;
  readonly isSimulated: true;
  readonly estimatedDurationMs: number;
  readonly format: "audio/wav";
  readonly sampleRateHz: number;
  readonly idempotencyKey: string;
  readonly warnings: readonly string[];
}

export interface VoiceProviderHealth {
  readonly providerCode: string;
  readonly configured: boolean;
  readonly integrationStage: "designed" | "configured" | "tested" | "production";
  readonly isPaidExternal: boolean;
  readonly notes: string;
}

/**
 * Contrato desacoplado para futuros adaptadores de síntesis/clonación de voz (US-017).
 * En Bloque 1 no se contrata ni invoca ningún proveedor de pago externo.
 */
export interface VoiceProviderAdapter {
  readonly providerCode: string;
  readonly isExternalPaid: boolean;
  checkHealth(): Promise<VoiceProviderHealth>;
  planSynthesis(request: VoiceSynthesisRequest): Promise<VoiceSynthesisDryRunReceipt>;
}

/**
 * Adaptador determinista sin costo para validar el contrato de integración de voz (US-017)
 * sin invocar APIs externas de pago ni requerir credenciales productivas.
 */
export class DeterministicVoiceContractAdapter implements VoiceProviderAdapter {
  readonly providerCode = "deterministic_voice_contract";
  readonly isExternalPaid = false;

  async checkHealth(): Promise<VoiceProviderHealth> {
    return {
      providerCode: this.providerCode,
      configured: true,
      integrationStage: "designed",
      isPaidExternal: false,
      notes:
        "Adaptador contractual sin costo externo. Ningún proveedor de voz productivo está conectado todavía.",
    };
  }

  async planSynthesis(
    request: VoiceSynthesisRequest,
  ): Promise<VoiceSynthesisDryRunReceipt> {
    const words = request.text.trim().split(/\s+/).filter(Boolean).length;
    const wordsPerSecond =
      request.voiceProfile.speakingPace === "calm"
        ? 2.1
        : request.voiceProfile.speakingPace === "dynamic"
          ? 2.7
          : request.voiceProfile.speakingPace === "energetic"
            ? 3.0
            : 2.4;

    const estimatedDurationMs = Math.max(1000, Math.round((words / wordsPerSecond) * 1000));
    const warnings: string[] = [];

    if (!request.voiceRefAssetId) {
      warnings.push(
        "El personaje aún no tiene una muestra maestra de voz (voice_ref_asset_id) vinculada.",
      );
    }

    return {
      providerCode: this.providerCode,
      isSimulated: true,
      estimatedDurationMs,
      format: "audio/wav",
      sampleRateHz: request.voiceProfile.sampleRateHz,
      idempotencyKey: request.idempotencyKey,
      warnings,
    };
  }
}
