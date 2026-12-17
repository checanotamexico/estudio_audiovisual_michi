"use server";

import { revalidatePath } from "next/cache";
import { ADMIN_APPROVALS_PATH, ADMIN_HOME_PATH } from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  executeApprovalRevocation,
  executeEditorialDecision,
  toHumanAdminActor,
  type EditorialSupabaseClient,
} from "@/lib/editorial/server";
import {
  type EditorialActionState,
  parseDecisionFormData,
  parseRevokeFormData,
} from "@/lib/editorial/validation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function resolveActionAdminContext(): Promise<
  | {
      ok: true;
      actor: ReturnType<typeof toHumanAdminActor>;
      supabase: EditorialSupabaseClient;
    }
  | { ok: false; state: EditorialActionState }
> {
  const resolution = await getAdminAuthContext();

  if (resolution.status === "unauthenticated") {
    return {
      ok: false,
      state: {
        status: "forbidden",
        message:
          resolution.reason === "session_expired"
            ? "Tu sesión expiró. Inicia sesión nuevamente para registrar decisiones editoriales."
            : "Debes iniciar sesión como administrador humano para continuar.",
        fieldErrors: {},
      },
    };
  }

  if (resolution.status === "forbidden") {
    return {
      ok: false,
      state: {
        status: "forbidden",
        message: "Tu cuenta no tiene permisos administrativos activos.",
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
    (await createSupabaseServerClient()) as unknown as EditorialSupabaseClient;

  return {
    ok: true,
    actor: toHumanAdminActor(resolution.session),
    supabase,
  };
}

export async function recordEditorialDecisionAction(
  _previousState: EditorialActionState,
  formData: FormData,
): Promise<EditorialActionState> {
  const parsed = parseDecisionFormData(formData);
  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.message,
      fieldErrors: parsed.fieldErrors,
    };
  }

  const context = await resolveActionAdminContext();
  if (!context.ok) {
    return context.state;
  }

  const result = await executeEditorialDecision(
    context.supabase,
    context.actor,
    parsed.data,
  );

  if (!result.ok) {
    return {
      status: result.statusCode === 403 ? "forbidden" : "error",
      message: result.message,
      fieldErrors: {},
    };
  }

  revalidatePath(ADMIN_APPROVALS_PATH);
  revalidatePath(ADMIN_HOME_PATH);

  const decisionLabel =
    parsed.data.decision === "approved"
      ? "Aprobación registrada"
      : parsed.data.decision === "rejected"
        ? "Rechazo registrado"
        : "Excepción de QA registrada";

  const jobSuffix =
    parsed.data.decision === "rejected" && result.data.enqueuedJobId
      ? ` Se encoló job de ${result.data.regenerationMode === "targeted" ? "corrección puntual" : "regeneración completa"} (${result.data.enqueuedJobType}: ${result.data.enqueuedJobId}).`
      : parsed.data.decision === "rejected" && result.data.enqueuedJobWarning
        ? ` Aviso al encolar regeneración: ${result.data.enqueuedJobWarning}`
        : "";

  return {
    status: "success",
    message: `${decisionLabel} y vinculada a la versión exacta en el libro inmutable y auditoría.${jobSuffix}`,
    approvalId: result.data.id,
    decision: parsed.data.decision,
    enqueuedJobId: result.data.enqueuedJobId ?? null,
    enqueuedJobType: result.data.enqueuedJobType ?? null,
    regenerationMode: result.data.regenerationMode ?? null,
    fieldErrors: {},
  };
}

export async function revokeEditorialApprovalAction(
  _previousState: EditorialActionState,
  formData: FormData,
): Promise<EditorialActionState> {
  const parsed = parseRevokeFormData(formData);
  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.message,
      fieldErrors: parsed.fieldErrors,
    };
  }

  const context = await resolveActionAdminContext();
  if (!context.ok) {
    return context.state;
  }

  const result = await executeApprovalRevocation(
    context.supabase,
    context.actor,
    parsed.data,
  );

  if (!result.ok) {
    return {
      status: result.statusCode === 403 ? "forbidden" : "error",
      message: result.message,
      fieldErrors: {},
    };
  }

  revalidatePath(ADMIN_APPROVALS_PATH);
  revalidatePath(ADMIN_HOME_PATH);

  return {
    status: "success",
    message:
      "Aprobación revocada. La publicación de esta versión quedó bloqueada y registrada en auditoría.",
    approvalId: result.data.id,
    decision: "revoked",
    fieldErrors: {},
  };
}
