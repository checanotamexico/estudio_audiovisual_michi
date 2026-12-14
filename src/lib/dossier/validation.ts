import { z } from "zod";
import { requiresAttributionForClassification } from "@/lib/dossier/rules";
import {
  CLAIM_CLASSIFICATIONS,
  CLAIM_VERIFICATION_STATUSES,
  DOSSIER_EDITORIAL_STATUSES,
  DOSSIER_SOURCE_TYPES,
  EVIDENCE_REVIEW_STATUSES,
  EVIDENCE_TYPES,
  REGION_SCOPES,
  SOURCE_AVAILABILITY_STATUSES,
  SOURCE_RELIABILITY_TIERS,
  VERIFICATION_RESULTS,
} from "@/lib/dossier/types";

const uuidSchema = z.string().uuid("Identificador UUID inválido.");

const optionalNullableString = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen, `No puede exceder ${maxLen} caracteres.`)
    .nullable()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null));

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((val) => (val && val.length > 0 ? val : null))
  .refine(
    (val) => {
      if (val === null) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "La URL debe iniciar con http:// o https://." },
  );

const requiredHttpUrlSchema = z
  .string()
  .trim()
  .min(1, "La URL de origen es obligatoria.")
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "La URL de origen debe iniciar con http:// o https://." },
  );

const optionalIsoDatetimeSchema = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((val) => (val && val.length > 0 ? val : null))
  .refine(
    (val) => val === null || !Number.isNaN(Date.parse(val)),
    { message: "Fecha y hora inválida." },
  );

export const createDossierSchema = z.object({
  newsItemId: uuidSchema.nullable().optional().transform((v) => v ?? null),
  title: z
    .string()
    .trim()
    .min(4, "El título debe tener al menos 4 caracteres.")
    .max(240, "El título no puede exceder 240 caracteres."),
  summary: z
    .string()
    .trim()
    .min(10, "El resumen debe tener al menos 10 caracteres.")
    .max(2000, "El resumen no puede exceder 2000 caracteres."),
  category: z
    .string()
    .trim()
    .min(2, "La categoría es obligatoria.")
    .max(80, "La categoría no puede exceder 80 caracteres."),
  regionScope: z.enum(REGION_SCOPES),
  editorialStatus: z.enum(DOSSIER_EDITORIAL_STATUSES).default("open"),
  contextNotes: optionalNullableString(4000),
  isTragic: z.boolean().optional().default(false),
});
export type CreateDossierInput = z.infer<typeof createDossierSchema>;

export const addDossierSourceSchema = z
  .object({
    editorialSourceId: uuidSchema.nullable().optional().transform((v) => v ?? null),
    sourceName: z
      .string()
      .trim()
      .min(2, "El nombre de la fuente o medio es obligatorio.")
      .max(200, "El nombre de la fuente no puede exceder 200 caracteres."),
    sourceUrl: optionalHttpUrlSchema,
    sourceType: z.enum(DOSSIER_SOURCE_TYPES),
    authorOrEntity: optionalNullableString(200),
    publishedAt: optionalIsoDatetimeSchema,
    consultedAt: optionalIsoDatetimeSchema,
    excerpt: z
      .string()
      .trim()
      .min(5, "El extracto o descripción relevante es obligatorio.")
      .max(3000, "El extracto no puede exceder 3000 caracteres."),
    reliabilityTier: z.enum(SOURCE_RELIABILITY_TIERS).default("standard"),
    availabilityStatus: z.enum(SOURCE_AVAILABILITY_STATUSES).default("available"),
    editorNotes: optionalNullableString(1500),
  })
  .superRefine((data, ctx) => {
    if (data.sourceUrl && data.consultedAt === "") {
      ctx.addIssue({
        code: "custom",
        path: ["consultedAt"],
        message: "Toda fuente con URL debe registrar fecha y hora de consulta.",
      });
    }
  });
export type AddDossierSourceInput = z.infer<typeof addDossierSourceSchema>;

export const addDossierClaimSchema = z
  .object({
    claimText: z
      .string()
      .trim()
      .min(5, "La afirmación o elemento informativo debe tener al menos 5 caracteres.")
      .max(1500, "La afirmación no puede exceder 1500 caracteres."),
    classification: z.enum(CLAIM_CLASSIFICATIONS).default("pending_verification"),
    attribution: optionalNullableString(300),
    verificationStatus: z.enum(CLAIM_VERIFICATION_STATUSES).default("pending"),
    editorNotes: optionalNullableString(1500),
  })
  .superRefine((data, ctx) => {
    if (requiresAttributionForClassification(data.classification) && !data.attribution) {
      ctx.addIssue({
        code: "custom",
        path: ["attribution"],
        message:
          "Las declaraciones, versiones de fuentes y opiniones requieren atribución explícita.",
      });
    }
  });
export type AddDossierClaimInput = z.infer<typeof addDossierClaimSchema>;

export const addDossierEvidenceSchema = z.object({
  sourceId: uuidSchema,
  claimId: uuidSchema.nullable().optional().transform((v) => v ?? null),
  evidenceType: z.enum(EVIDENCE_TYPES),
  excerptOrData: z
    .string()
    .trim()
    .min(5, "El fragmento, dato o evidencia es obligatorio.")
    .max(3000, "El fragmento de evidencia no puede exceder 3000 caracteres."),
  mediaAssetId: uuidSchema.nullable().optional().transform((v) => v ?? null),
  reviewStatus: z.enum(EVIDENCE_REVIEW_STATUSES).default("pending_review"),
  observations: optionalNullableString(1500),
});
export type AddDossierEvidenceInput = z.infer<typeof addDossierEvidenceSchema>;

export const addDossierVerificationSchema = z.object({
  claimId: uuidSchema.nullable().optional().transform((v) => v ?? null),
  editorialSourceId: uuidSchema.nullable().optional().transform((v) => v ?? null),
  sourceUrl: requiredHttpUrlSchema,
  consultedAt: optionalIsoDatetimeSchema,
  claimType: z.enum(CLAIM_CLASSIFICATIONS),
  excerptSummary: z
    .string()
    .trim()
    .min(5, "El resumen del contraste o verificación es obligatorio.")
    .max(2500, "El resumen no puede exceder 2500 caracteres."),
  verificationResult: z.enum(VERIFICATION_RESULTS),
  contrastedSourceIds: z.array(uuidSchema).optional().default([]),
  agreementsSummary: optionalNullableString(1500),
  contradictionsSummary: optionalNullableString(1500),
  editorialCriteria: optionalNullableString(1500),
  pendingItems: optionalNullableString(1500),
});
export type AddDossierVerificationInput = z.infer<
  typeof addDossierVerificationSchema
>;

export const createDossierVersionSchema = z.object({
  title: z
    .string()
    .trim()
    .min(4, "El título debe tener al menos 4 caracteres.")
    .max(240),
  summary: z
    .string()
    .trim()
    .min(10, "El resumen debe tener al menos 10 caracteres.")
    .max(2000),
  contextNotes: optionalNullableString(4000),
  editorialStatus: z.enum(DOSSIER_EDITORIAL_STATUSES),
  changeReason: z
    .string()
    .trim()
    .min(5, "Debes indicar el motivo del cambio para conservar el historial de versiones.")
    .max(1000),
});
export type CreateDossierVersionInput = z.infer<typeof createDossierVersionSchema>;

export const createDossierCorrectionSchema = z.object({
  correctedField: z
    .string()
    .trim()
    .min(2, "Indica qué información se corrigió.")
    .max(120),
  detectedUpdateSummary: z
    .string()
    .trim()
    .min(5, "Describe el cambio o actualización detectada.")
    .max(2000),
  proposedAction: z
    .string()
    .trim()
    .min(5, "Describe la acción editorial propuesta o aplicada.")
    .max(2000),
  correctionReason: z
    .string()
    .trim()
    .min(5, "Registra el motivo y justificación de la corrección.")
    .max(1500),
  newTitle: optionalNullableString(240),
  newSummary: optionalNullableString(2000),
  newContextNotes: optionalNullableString(4000),
  affectedEditionIds: z.array(uuidSchema).optional().default([]),
  affectedCapsuleIds: z.array(uuidSchema).optional().default([]),
  affectedPublicationId: uuidSchema.nullable().optional().transform((v) => v ?? null),
});
export type CreateDossierCorrectionInput = z.infer<
  typeof createDossierCorrectionSchema
>;

export interface DossierActionState {
  status: "idle" | "success" | "validation_error" | "forbidden" | "error";
  message: string | null;
  recordId?: string;
}

export const INITIAL_DOSSIER_ACTION_STATE: DossierActionState = {
  status: "idle",
  message: null,
};

export interface PostgresLikeError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
}

export function mapDossierDbError(error: PostgresLikeError | null | undefined): {
  statusCode: number;
  code: string;
  message: string;
} {
  const rawMessage = error?.message ?? "";
  const pgCode = error?.code ?? "";

  if (
    pgCode === "42501" ||
    /administrador humano|permission denied|service_role no puede|inmutable/i.test(rawMessage)
  ) {
    return {
      statusCode: 403,
      code: "FORBIDDEN",
      message:
        rawMessage.includes("inmutable")
          ? rawMessage
          : "Operación denegada por las políticas de seguridad e inmutabilidad del expediente.",
    };
  }

  if (pgCode === "23505") {
    if (/news_item_id|dossier_code/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "DUPLICATE_DOSSIER",
        message: "Ya existe un expediente editorial para esta noticia.",
      };
    }
    return {
      statusCode: 409,
      code: "CONFLICT",
      message: "Ya existe un registro con los mismos identificadores únicos.",
    };
  }

  if (pgCode === "23503") {
    return {
      statusCode: 404,
      code: "NOT_FOUND",
      message: "La noticia, fuente, versión o entidad referenciada no existe.",
    };
  }

  if (pgCode === "23514" || pgCode === "22023") {
    return {
      statusCode: 422,
      code: "INTEGRITY_VIOLATION",
      message:
        rawMessage ||
        "Los datos no cumplen las reglas de integridad editorial del expediente.",
    };
  }

  return {
    statusCode: 500,
    code: "DOSSIER_OPERATION_FAILED",
    message:
      "No fue posible completar la operación en el expediente editorial en este momento.",
  };
}
