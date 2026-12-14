"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { resolveAdminAuth } from "@/lib/auth/resolver";
import {
  type LoginActionState,
  mapSupabaseAuthError,
  parseLoginFormData,
} from "@/lib/auth/validation";
import { ACCESS_DENIED_PATH } from "@/lib/auth/routes";
import { isPublicSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function loginAction(
  _previousState: LoginActionState,
  formData: FormData,
): Promise<LoginActionState> {
  const parsed = parseLoginFormData({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next"),
  });

  if (!parsed.success) {
    return {
      status: "validation_error",
      message: parsed.message,
      fieldErrors: parsed.fieldErrors,
    };
  }

  if (!isPublicSupabaseConfigured()) {
    return {
      status: "connection_error",
      message:
        "El servicio de autenticación no está configurado en este entorno. Contacta al responsable técnico.",
      fieldErrors: {},
    };
  }

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return {
      status: "connection_error",
      message:
        "No fue posible conectar con el servicio de autenticación. Inténtalo nuevamente.",
      fieldErrors: {},
    };
  }

  let signInError: { name?: string; message?: string; status?: number; code?: string } | null =
    null;

  try {
    const result = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    signInError = result.error;
  } catch (error) {
    signInError =
      error instanceof Error ? { name: error.name, message: error.message } : { message: "network" };
  }

  if (signInError) {
    const safeError = mapSupabaseAuthError(signInError);
    return {
      status:
        safeError.kind === "connection_error" ? "connection_error" : "auth_error",
      message: safeError.message,
      fieldErrors: {},
    };
  }

  const resolution = await resolveAdminAuth(supabase, { hasAuthCookies: true });

  if (resolution.status === "authorized") {
    revalidatePath("/admin", "layout");
    redirect(parsed.data.next);
  }

  if (resolution.status === "forbidden") {
    revalidatePath("/admin", "layout");
    redirect(ACCESS_DENIED_PATH);
  }

  if (resolution.status === "error") {
    return {
      status: "connection_error",
      message:
        "No fue posible verificar tu perfil administrativo por un error de conexión. Inténtalo nuevamente.",
      fieldErrors: {},
    };
  }

  return {
    status: "auth_error",
    message: "No fue posible establecer una sesión válida. Inténtalo nuevamente.",
    fieldErrors: {},
  };
}
