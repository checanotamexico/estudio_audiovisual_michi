import { z } from "zod";
import {
  findForbiddenSecretKeys,
  voiceProfileSpecSchema,
} from "@/lib/providers/voice";
import {
  ASSET_RETENTION_CLASSES,
  CHARACTER_STUDIO_ASSET_CLASSES,
  LOCAL_ADAPTER_MAX_BASE64_CHARS,
  MEDIA_ASSET_CLASSES,
} from "@/lib/storage/types";
import { DOC06_REVIEW_AREAS } from "@/lib/studio/types";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/i;
const SHA256_REGEX = /^[0-9a-f]{64}$/i;

const uuidSchema = z.string().trim().regex(UUID_REGEX, "UUID inválido.");

const safeJsonRecordSchema = z
  .record(z.string().trim().min(1).max(64), z.unknown())
  .superRefine((data, ctx) => {
    const hits = findForbiddenSecretKeys(data);
    if (hits.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: `No se permiten credenciales ni secretos en metadatos (${hits.join(", ")}).`,
      });
    }
  });

export const createCharacterVersionSchema = z.object({
  characterId: uuidSchema,
  parentVersionId: uuidSchema.nullable().optional().default(null),
  canonicalColorsHex: z
    .record(
      z.string().trim().min(1).max(40),
      z.string().trim().regex(HEX_COLOR_REGEX, "Color hexadecimal inválido (usa #RRGGBB)."),
    )
    .refine((obj) => Object.keys(obj).length >= 1, {
      message: "Define al menos un color canónico (#RRGGBB).",
    }),
  wardrobeAndTraits: safeJsonRecordSchema,
  narrativeStyle: safeJsonRecordSchema,
  voiceProfileSpec: voiceProfileSpecSchema,
  visualRefAssetId: uuidSchema,
  voiceRefAssetId: uuidSchema.nullable().optional().default(null),
  model3dAssetId: uuidSchema.nullable().optional().default(null),
  changeReason: z
    .string()
    .trim()
    .min(5, "Describe el motivo del cambio (mínimo 5 caracteres).")
    .max(500),
});

export type CreateCharacterVersionInput = z.input<
  typeof createCharacterVersionSchema
>;

export const recordDoc06DecisionSchema = z
  .object({
    characterId: uuidSchema,
    characterVersionId: uuidSchema,
    reviewArea: z.enum(DOC06_REVIEW_AREAS),
    decision: z.enum(["approved", "rejected"]),
    reviewerName: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    notes: z
      .string()
      .trim()
      .max(800)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((data, ctx) => {
    if (data.decision === "rejected" && (!data.notes || data.notes.length < 5)) {
      ctx.addIssue({
        code: "custom",
        path: ["notes"],
        message: "El rechazo DOC-06 requiere notas explicativas (mínimo 5 caracteres).",
      });
    }
  });

export type RecordDoc06DecisionInput = z.input<typeof recordDoc06DecisionSchema>;

export const revokeDoc06ApprovalSchema = z.object({
  initialApprovalId: uuidSchema,
  notes: z
    .string()
    .trim()
    .min(5, "La revocación DOC-06 exige un motivo claro (mínimo 5 caracteres).")
    .max(800),
});

export type RevokeDoc06ApprovalInput = z.infer<typeof revokeDoc06ApprovalSchema>;

export const activateCharacterVersionSchema = z.object({
  characterId: uuidSchema,
  characterVersionId: uuidSchema,
});

export type ActivateCharacterVersionInput = z.infer<
  typeof activateCharacterVersionSchema
>;

export const registerMediaAssetSchema = z
  .object({
    assetClass: z.enum(CHARACTER_STUDIO_ASSET_CLASSES),
    isOriginal: z.boolean().default(true),
    parentAssetId: uuidSchema.nullable().optional().default(null),
    characterId: uuidSchema.nullable().optional().default(null),
    sectionKey: z
      .string()
      .trim()
      .max(80)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    manualTags: z
      .array(z.string().trim().min(1).max(40))
      .max(20)
      .default([]),
    isReusable: z.boolean().default(true),
    fileName: z
      .string()
      .trim()
      .min(1, "Indica el nombre del archivo.")
      .max(180),
    mimeType: z
      .string()
      .trim()
      .min(3, "Indica el tipo MIME del archivo.")
      .max(120),
    contentBase64: z
      .string()
      .trim()
      .min(1, "Proporciona el contenido del archivo en base64 para el adaptador local.")
      .max(
        LOCAL_ADAPTER_MAX_BASE64_CHARS,
        "El payload excede el límite de 8 MB permitido para el adaptador local (Opción B).",
      ),
    durationMs: z
      .number()
      .int()
      .positive("La duración debe ser mayor a 0 ms.")
      .nullable()
      .optional()
      .default(null),
    retentionClass: z.enum(ASSET_RETENTION_CLASSES).optional(),
    technicalMetadata: safeJsonRecordSchema.optional().default({}),
    expectedSha256: z
      .string()
      .trim()
      .regex(SHA256_REGEX, "El SHA-256 esperado debe tener 64 caracteres hexadecimales.")
      .optional()
      .transform((v) => (v ? v.toLowerCase() : undefined)),
  })
  .superRefine((data, ctx) => {
    if (
      (data.assetClass === "character_master_image" ||
        data.assetClass === "voice_master_sample" ||
        data.assetClass === "character_3d_model") &&
      !data.characterId
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["characterId"],
        message: `Los activos de clase ${data.assetClass} deben asociarse a un personaje oficial.`,
      });
    }
  });

export type RegisterMediaAssetInput = z.input<typeof registerMediaAssetSchema>;

export const updateMediaAssetMetadataSchema = z.object({
  sectionKey: z
    .string()
    .trim()
    .max(80)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  manualTags: z.array(z.string().trim().min(1).max(40)).max(20),
  isReusable: z.boolean(),
});

export type UpdateMediaAssetMetadataInput = z.input<
  typeof updateMediaAssetMetadataSchema
>;

export const mediaAssetFilterSchema = z.object({
  assetClass: z.enum(MEDIA_ASSET_CLASSES).optional(),
  characterId: uuidSchema.optional(),
  retentionClass: z.enum(ASSET_RETENTION_CLASSES).optional(),
  onlyOriginals: z.boolean().optional(),
  tag: z.string().trim().min(1).max(40).optional(),
});

export type MediaAssetFilterInput = z.infer<typeof mediaAssetFilterSchema>;

export interface StudioDbErrorLike {
  code?: string;
  message?: string;
  details?: string;
}

export function mapStudioDbError(error: StudioDbErrorLike | null | undefined): {
  statusCode: number;
  code: string;
  message: string;
} {
  const sqlState = error?.code ?? "";
  const raw = error?.message ?? "";

  if (sqlState === "42501") {
    return {
      statusCode: 403,
      code: "FORBIDDEN_OPERATION",
      message: raw || "Operación no permitida por las reglas de seguridad o inmutabilidad.",
    };
  }

  if (sqlState === "23505") {
    return {
      statusCode: 409,
      code: "CONFLICT",
      message:
        raw || "Ya existe un registro vigente o único con los mismos identificadores.",
    };
  }

  if (sqlState === "23514") {
    return {
      statusCode: 422,
      code: "INVARIANT_VIOLATION",
      message: raw || "Los datos incumplen una restricción editorial o de gobernanza DOC-06.",
    };
  }

  if (sqlState === "23503") {
    return {
      statusCode: 404,
      code: "REFERENCE_NOT_FOUND",
      message: raw || "No se encontró el personaje, versión o activo referenciado.",
    };
  }

  return {
    statusCode: 503,
    code: "STUDIO_DATABASE_ERROR",
    message: "No fue posible completar la operación en base de datos en este momento.",
  };
}

export function parseCommaSeparatedTags(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }
  const unique = new Set<string>();
  for (const part of raw.split(",")) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned.length > 0 && cleaned.length <= 40) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique).slice(0, 20);
}
