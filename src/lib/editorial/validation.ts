import { z } from "zod";
import {
  isHashBoundApprovalScope,
  isVersionedApprovalScope,
  SHA256_HEX_REGEX,
} from "@/lib/editorial/approval";
import {
  EDITORIAL_APPROVAL_SCOPES,
  type EditorialApprovalScope,
  type RecordableDecision,
} from "@/lib/editorial/types";

const uuidSchema = z.string().uuid("Identificador UUID inválido.");

const sha256Schema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    SHA256_HEX_REGEX,
    "El hash SHA-256 debe tener exactamente 64 caracteres hexadecimales.",
  );

export const recordEditorialDecisionSchema = z
  .object({
    approvalScope: z.enum(EDITORIAL_APPROVAL_SCOPES),
    targetId: uuidSchema,
    decision: z.enum(["approved", "rejected", "exception_approved"]),
    targetVersionNumber: z.coerce
      .number()
      .int("El número de versión debe ser un entero.")
      .min(1, "El número de versión debe ser mayor o igual a 1.")
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    targetSha256: z
      .string()
      .trim()
      .toLowerCase()
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    rationale: z
      .string()
      .trim()
      .max(1000, "El motivo no puede exceder 1000 caracteres.")
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    regenerationMode: z
      .enum(["targeted", "full"])
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    targetCapsuleId: uuidSchema
      .nullable()
      .optional()
      .transform((val) => val ?? null),
    correctionSegmentKey: z
      .string()
      .trim()
      .max(80, "La clave de segmento no puede exceder 80 caracteres.")
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .superRefine((data, ctx) => {
    if (isVersionedApprovalScope(data.approvalScope)) {
      if (data.targetVersionNumber === null) {
        ctx.addIssue({
          code: "custom",
          path: ["targetVersionNumber"],
          message: "El número de versión exacto es obligatorio para este ámbito.",
        });
      }
      if (!data.targetSha256 || !SHA256_HEX_REGEX.test(data.targetSha256)) {
        ctx.addIssue({
          code: "custom",
          path: ["targetSha256"],
          message:
            "El hash SHA-256 exacto (64 hex) es obligatorio para aprobar o rechazar versiones.",
        });
      }
    } else if (isHashBoundApprovalScope(data.approvalScope)) {
      if (!data.targetSha256 || !SHA256_HEX_REGEX.test(data.targetSha256)) {
        ctx.addIssue({
          code: "custom",
          path: ["targetSha256"],
          message: "El hash SHA-256 del paquete sellado es obligatorio.",
        });
      }
    }

    if (
      (data.decision === "rejected" || data.decision === "exception_approved") &&
      (!data.rationale || data.rationale.length < 3)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["rationale"],
        message:
          data.decision === "rejected"
            ? "El rechazo exige un motivo editorial de al menos 3 caracteres."
            : "La excepción de QA exige una justificación de al menos 3 caracteres.",
      });
    }

    if (
      data.decision === "exception_approved" &&
      data.approvalScope !== "qa_exception"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["decision"],
        message: "La decisión 'exception_approved' solo aplica al ámbito 'qa_exception'.",
      });
    }
  });

export type RecordEditorialDecisionInput = z.input<
  typeof recordEditorialDecisionSchema
>;

export const revokeEditorialApprovalSchema = z.object({
  approvalId: uuidSchema,
  rationale: z
    .string()
    .trim()
    .min(3, "La revocación exige un motivo claro de al menos 3 caracteres.")
    .max(1000, "El motivo no puede exceder 1000 caracteres."),
});

export type RevokeEditorialApprovalInput = z.infer<
  typeof revokeEditorialApprovalSchema
>;

export const authorizePublicationSchema = z.object({
  deliverableVersionId: uuidSchema,
  targetId: uuidSchema,
  finalApprovalId: uuidSchema,
  expectedVersionNumber: z.coerce
    .number()
    .int("El número de versión debe ser entero.")
    .min(1, "El número de versión debe ser >= 1."),
  expectedSha256: sha256Schema,
  idempotencyKey: z
    .string()
    .trim()
    .min(4, "La clave de idempotencia debe tener al menos 4 caracteres.")
    .max(128, "La clave de idempotencia no puede exceder 128 caracteres."),
  scheduledFor: z
    .string()
    .datetime({ offset: true, message: "Fecha programada inválida (ISO 8601)." })
    .nullable()
    .optional()
    .transform((val) => val ?? null),
});

export type AuthorizePublicationInput = z.infer<typeof authorizePublicationSchema>;

export interface EditorialActionState {
  status: "idle" | "success" | "validation_error" | "forbidden" | "error";
  message: string | null;
  approvalId?: string;
  decision?: RecordableDecision | "revoked";
  enqueuedJobId?: string | null;
  enqueuedJobType?: "capsule_render" | "newscast_assemble" | null;
  regenerationMode?: "targeted" | "full" | null;
  fieldErrors: Partial<
    Record<
      | "targetId"
      | "targetVersionNumber"
      | "targetSha256"
      | "rationale"
      | "approvalId"
      | "regenerationMode"
      | "targetCapsuleId",
      string
    >
  >;
}

export const INITIAL_EDITORIAL_ACTION_STATE: EditorialActionState = {
  status: "idle",
  message: null,
  fieldErrors: {},
};

function readFormString(formData: FormData, key: string): string | null {
  const raw = formData.get(key);
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseDecisionFormData(formData: FormData):
  | { success: true; data: RecordEditorialDecisionInput }
  | {
      success: false;
      message: string;
      fieldErrors: EditorialActionState["fieldErrors"];
    } {
  const rawVersion = readFormString(formData, "targetVersionNumber");
  const parsed = recordEditorialDecisionSchema.safeParse({
    approvalScope: readFormString(formData, "approvalScope") as EditorialApprovalScope,
    targetId: readFormString(formData, "targetId"),
    decision: readFormString(formData, "decision"),
    targetVersionNumber: rawVersion !== null ? Number(rawVersion) : null,
    targetSha256: readFormString(formData, "targetSha256"),
    rationale: readFormString(formData, "rationale"),
    regenerationMode: readFormString(formData, "regenerationMode"),
    targetCapsuleId: readFormString(formData, "targetCapsuleId"),
    correctionSegmentKey: readFormString(formData, "correctionSegmentKey"),
  });

  if (!parsed.success) {
    const fieldErrors: EditorialActionState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (
        field === "targetId" ||
        field === "targetVersionNumber" ||
        field === "targetSha256" ||
        field === "rationale" ||
        field === "regenerationMode" ||
        field === "targetCapsuleId"
      ) {
        fieldErrors[field] = issue.message;
      }
    }
    return {
      success: false,
      message: parsed.error.issues[0]?.message ?? "Revisa los datos de la decisión editorial.",
      fieldErrors,
    };
  }

  return { success: true, data: parsed.data };
}

export function parseRevokeFormData(formData: FormData):
  | { success: true; data: RevokeEditorialApprovalInput }
  | {
      success: false;
      message: string;
      fieldErrors: EditorialActionState["fieldErrors"];
    } {
  const parsed = revokeEditorialApprovalSchema.safeParse({
    approvalId: readFormString(formData, "approvalId"),
    rationale: readFormString(formData, "rationale"),
  });

  if (!parsed.success) {
    const fieldErrors: EditorialActionState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === "approvalId" || field === "rationale") {
        fieldErrors[field] = issue.message;
      }
    }
    return {
      success: false,
      message: parsed.error.issues[0]?.message ?? "Revisa los datos de revocación.",
      fieldErrors,
    };
  }

  return { success: true, data: parsed.data };
}

export interface PostgresLikeError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

/**
 * Traduce errores provenientes de RPCs y triggers PostgreSQL a mensajes claros y seguros.
 */
export function mapEditorialRpcError(error: PostgresLikeError | null | undefined): {
  statusCode: number;
  code: string;
  message: string;
} {
  const rawMessage = error?.message ?? "";
  const pgCode = error?.code ?? "";

  if (
    pgCode === "42501" ||
    /administrador humano autenticado|No autorizado|permission denied/i.test(rawMessage)
  ) {
    return {
      statusCode: 403,
      code: "FORBIDDEN",
      message:
        rawMessage.includes("administrador humano")
          ? "Solo el administrador humano autenticado activo puede registrar o revocar aprobaciones editoriales."
          : "Operación editorial denegada por las reglas de seguridad de base de datos.",
    };
  }

  if (pgCode === "23505") {
    if (/revokes_approval_id|single_revocation/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "ALREADY_REVOKED",
        message: "Esta aprobación ya fue revocada anteriormente.",
      };
    }
    if (/idempotency_key|active_deliverable_target/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "DUPLICATE_PUBLICATION",
        message:
          "Ya existe una publicación activa o con la misma clave de idempotencia para esta versión y destino.",
      };
    }
    return {
      statusCode: 409,
      code: "CONFLICT",
      message: "La operación entra en conflicto con un registro existente.",
    };
  }

  if (pgCode === "23514" || pgCode === "22023") {
    if (/sha256|Versión o content_sha256/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "VERSION_OR_HASH_MISMATCH",
        message:
          "La versión o el hash SHA-256 enviado no coincide con la versión registrada en base de datos.",
      };
    }
    if (/QA bloqueante/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "BLOCKING_QA_UNRESOLVED",
        message:
          "Existen controles QA bloqueantes fallidos sin excepción justificada para esta versión.",
      };
    }
    if (/DOC-06/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "DOC06_GOVERNANCE_INVALID",
        message:
          "El entregable depende de un personaje cuya gobernanza DOC-06 ya no está vigente.",
      };
    }
    if (/edición especial|propuesta aprobada/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "SPECIAL_PROPOSAL_UNAPPROVED",
        message:
          "No se puede aprobar ni publicar una edición especial sin propuesta editorial aprobada.",
      };
    }
    if (/rechazada no puede reactivarse/i.test(rawMessage)) {
      return {
        statusCode: 409,
        code: "VERSION_REJECTED",
        message:
          "Una versión rechazada no puede reactivarse; genera y aprueba una nueva versión.",
      };
    }
    return {
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: rawMessage || "Los datos editoriales no cumplen las reglas de integridad.",
    };
  }

  if (pgCode === "23503") {
    return {
      statusCode: 404,
      code: "NOT_FOUND",
      message: "La entidad o aprobación referenciada no existe.",
    };
  }

  return {
    statusCode: 500,
    code: "EDITORIAL_OPERATION_FAILED",
    message:
      "No fue posible completar la operación editorial en este momento. Inténtalo nuevamente.",
  };
}
