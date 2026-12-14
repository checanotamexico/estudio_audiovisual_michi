import { z } from "zod";
import { findForbiddenSecretKeys } from "@/lib/providers/voice";
import {
  LOCAL_ADAPTER_MAX_BASE64_CHARS,
  SCENERY_STUDIO_ASSET_CLASSES,
} from "@/lib/storage/types";
import {
  isCategoryValidForKind,
} from "@/lib/scenery/rules";
import {
  SCENERY_CANONICAL_SECTIONS,
  SCENERY_CATEGORIES,
  SCENERY_DISPLAY_STATUSES,
  SCENERY_ITEM_KINDS,
  SCENERY_LIFECYCLE_STATUSES,
  SCENERY_LINK_TYPES,
} from "@/lib/scenery/types";

const CANONICAL_SECTION_KEY_SET = new Set<string>(
  SCENERY_CANONICAL_SECTIONS.map((sec) => sec.key),
);

const sectionKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((val) => CANONICAL_SECTION_KEY_SET.has(val), {
    message: "Clave de sección editorial no reconocida en el catálogo canónico.",
  });

const dedupeStrings = (values: string[]): string[] => Array.from(new Set(values));

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCENERY_CODE_REGEX = /^[A-Z]{2,8}-[A-Z0-9-]{1,24}$/;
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

export const createSceneryItemSchema = z
  .object({
    code: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => SCENERY_CODE_REGEX.test(v), {
        message: "Usa un código con formato PREFIJO-ID (ej. ENV-SET-01 o PROP-MIC-01).",
      }),
    itemKind: z.enum(SCENERY_ITEM_KINDS),
    category: z.enum(SCENERY_CATEGORIES),
    name: z
      .string()
      .trim()
      .min(3, "El nombre debe tener al menos 3 caracteres.")
      .max(120),
    description: z
      .string()
      .trim()
      .min(8, "Describe el escenario o elemento de utilería (mínimo 8 caracteres).")
      .max(1000),
    regionTags: z
      .array(z.string().trim().min(1).max(40))
      .max(16)
      .default([])
      .transform(dedupeStrings),
    sectionKeys: z
      .array(sectionKeySchema)
      .max(12)
      .default([])
      .transform(dedupeStrings),
    manualTags: z
      .array(z.string().trim().min(1).max(40))
      .max(20)
      .default([])
      .transform(dedupeStrings),
  })
  .superRefine((data, ctx) => {
    if (!isCategoryValidForKind(data.itemKind, data.category)) {
      ctx.addIssue({
        code: "custom",
        path: ["category"],
        message: `La categoría "${data.category}" no corresponde al tipo "${data.itemKind}".`,
      });
    }
  });

export type CreateSceneryItemInput = z.input<typeof createSceneryItemSchema>;

export const updateSceneryItemMetadataSchema = z.object({
  category: z.enum(SCENERY_CATEGORIES),
  name: z
    .string()
    .trim()
    .min(3, "El nombre debe tener al menos 3 caracteres.")
    .max(120),
  description: z
    .string()
    .trim()
    .min(8, "Describe el escenario o elemento de utilería (mínimo 8 caracteres).")
    .max(1000),
  lifecycleStatus: z.enum(["draft", "archived"]).optional(),
  regionTags: z
    .array(z.string().trim().min(1).max(40))
    .max(16)
    .optional()
    .transform((v) => (v === undefined ? undefined : dedupeStrings(v))),
  sectionKeys: z
    .array(sectionKeySchema)
    .max(12)
    .optional()
    .transform((v) => (v === undefined ? undefined : dedupeStrings(v))),
  manualTags: z
    .array(z.string().trim().min(1).max(40))
    .max(20)
    .optional()
    .transform((v) => (v === undefined ? undefined : dedupeStrings(v))),
});

export type UpdateSceneryItemMetadataInput = z.input<
  typeof updateSceneryItemMetadataSchema
>;

export const createSceneryVersionSchema = z.object({
  sceneryItemId: uuidSchema,
  parentVersionId: uuidSchema.nullable().optional().default(null),
  visualStyleSpec: safeJsonRecordSchema.default({}),
  spatialAndPropsSpec: safeJsonRecordSchema.default({}),
  technicalMetadata: safeJsonRecordSchema.default({}),
  visualRefAssetId: uuidSchema,
  model3dAssetId: uuidSchema.nullable().optional().default(null),
  additionalRefAssetIds: z.array(uuidSchema).max(10).default([]),
  changeReason: z
    .string()
    .trim()
    .min(5, "Describe el motivo del cambio (mínimo 5 caracteres).")
    .max(500),
});

export type CreateSceneryVersionInput = z.input<
  typeof createSceneryVersionSchema
>;

export const recordSceneryDecisionSchema = z
  .object({
    sceneryItemId: uuidSchema,
    sceneryVersionId: uuidSchema,
    decision: z.enum(["approved", "rejected"]),
    expectedVersionNumber: z.number().int().positive().optional(),
    expectedSpecSha256: z
      .string()
      .trim()
      .regex(SHA256_REGEX, "SHA-256 inválido.")
      .optional()
      .transform((v) => (v ? v.toLowerCase() : undefined)),
    rationale: z
      .string()
      .trim()
      .max(800)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((data, ctx) => {
    if (data.decision === "rejected" && (!data.rationale || data.rationale.length < 5)) {
      ctx.addIssue({
        code: "custom",
        path: ["rationale"],
        message: "El rechazo requiere un motivo claro (mínimo 5 caracteres).",
      });
    }
  });

export type RecordSceneryDecisionInput = z.input<
  typeof recordSceneryDecisionSchema
>;

export const revokeSceneryApprovalSchema = z.object({
  approvalId: uuidSchema,
  rationale: z
    .string()
    .trim()
    .min(5, "La revocación exige un motivo claro (mínimo 5 caracteres).")
    .max(800),
});

export type RevokeSceneryApprovalInput = z.input<
  typeof revokeSceneryApprovalSchema
>;

export const activateSceneryVersionSchema = z.object({
  sceneryItemId: uuidSchema,
  sceneryVersionId: uuidSchema,
});

export type ActivateSceneryVersionInput = z.input<
  typeof activateSceneryVersionSchema
>;

export const createSceneryLinkSchema = z
  .object({
    sceneryItemId: uuidSchema,
    linkType: z.enum(SCENERY_LINK_TYPES),
    relatedSceneryItemId: uuidSchema.nullable().optional().default(null),
    characterId: uuidSchema.nullable().optional().default(null),
    sectionKey: z
      .string()
      .trim()
      .max(60)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    placementNotes: z
      .string()
      .trim()
      .max(400)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((data, ctx) => {
    if (data.linkType === "environment_prop" && !data.relatedSceneryItemId) {
      ctx.addIssue({
        code: "custom",
        path: ["relatedSceneryItemId"],
        message: "Selecciona un objeto de utilería (prop) para vincular.",
      });
    }
    if (data.linkType === "character_scenery" && !data.characterId) {
      ctx.addIssue({
        code: "custom",
        path: ["characterId"],
        message: "Selecciona un personaje oficial para vincular.",
      });
    }
    if (data.linkType === "section_scenery" && !data.sectionKey) {
      ctx.addIssue({
        code: "custom",
        path: ["sectionKey"],
        message: "Selecciona una sección editorial para vincular.",
      });
    }
  });

export type CreateSceneryLinkInput = z.input<typeof createSceneryLinkSchema>;

export const registerSceneryMediaAssetSchema = z.object({
  sceneryItemId: uuidSchema.nullable().optional().default(null),
  entityCode: z.string().trim().min(2).max(40).default("scenery"),
  itemKind: z.enum(SCENERY_ITEM_KINDS).default("environment"),
  assetClass: z.enum(SCENERY_STUDIO_ASSET_CLASSES),
  sectionKey: z
    .string()
    .trim()
    .max(80)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  manualTags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  isReusable: z.boolean().default(true),
  fileName: z.string().trim().min(1, "Indica el nombre del archivo.").max(180),
  mimeType: z.string().trim().min(3, "Indica el tipo MIME del archivo.").max(120),
  contentBase64: z
    .string()
    .trim()
    .min(1, "Proporciona el contenido del archivo en base64 para el adaptador local.")
    .max(
      LOCAL_ADAPTER_MAX_BASE64_CHARS,
      "El payload excede el límite de 8 MB permitido para el adaptador local (Opción B).",
    ),
  technicalMetadata: safeJsonRecordSchema.optional().default({}),
  expectedSha256: z
    .string()
    .trim()
    .regex(SHA256_REGEX, "El SHA-256 esperado debe tener 64 caracteres hexadecimales.")
    .optional()
    .transform((v) => (v ? v.toLowerCase() : undefined)),
});

export type RegisterSceneryMediaAssetInput = z.input<
  typeof registerSceneryMediaAssetSchema
>;

export const sceneryFilterSchema = z.object({
  itemKind: z.enum(SCENERY_ITEM_KINDS).optional(),
  category: z.enum(SCENERY_CATEGORIES).optional(),
  lifecycleStatus: z.enum(SCENERY_LIFECYCLE_STATUSES).optional(),
  displayStatus: z.enum(SCENERY_DISPLAY_STATUSES).optional(),
  sectionKey: z.string().trim().min(1).max(60).optional(),
  characterId: uuidSchema.optional(),
});

export type SceneryFilterInput = z.input<typeof sceneryFilterSchema>;
