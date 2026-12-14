import { z } from "zod";
import { sanitizeRedirectPath } from "@/lib/auth/redirects";
import { ADMIN_HOME_PATH } from "@/lib/auth/routes";

export const loginInputSchema = z.object({
  email: z
    .string({ error: "Ingresa tu correo electrónico." })
    .trim()
    .min(1, "Ingresa tu correo electrónico.")
    .max(254, "El correo electrónico excede la longitud permitida.")
    .email("Ingresa un correo electrónico válido.")
    .transform((value) => value.toLowerCase()),
  password: z
    .string({ error: "Ingresa tu contraseña." })
    .min(1, "Ingresa tu contraseña.")
    .max(256, "La contraseña excede la longitud permitida.")
    .refine((value) => value.trim().length > 0, {
      message: "Ingresa tu contraseña.",
    }),
  next: z
    .string()
    .optional()
    .transform((value) => sanitizeRedirectPath(value, ADMIN_HOME_PATH)),
});

export type ValidatedLoginInput = z.infer<typeof loginInputSchema>;

export interface LoginFieldErrors {
  email?: string;
  password?: string;
}

export type LoginActionStatus =
  | "idle"
  | "validation_error"
  | "auth_error"
  | "connection_error";

export interface LoginActionState {
  status: LoginActionStatus;
  message: string | null;
  fieldErrors: LoginFieldErrors;
}

export const INITIAL_LOGIN_ACTION_STATE: LoginActionState = {
  status: "idle",
  message: null,
  fieldErrors: {},
};

export interface LoginValidationFailure {
  success: false;
  fieldErrors: LoginFieldErrors;
  message: string;
}

export interface LoginValidationSuccess {
  success: true;
  data: ValidatedLoginInput;
}

export type LoginValidationResult =
  | LoginValidationSuccess
  | LoginValidationFailure;

/**
 * Valida exclusivamente email, password y `next` sanitizado.
 * Cualquier campo extra enviado desde el cliente (p. ej. `role`, `is_active`,
 * `isAdmin`) es descartado deliberadamente para impedir escalación de privilegios.
 */
export function parseLoginFormData(input: {
  email?: unknown;
  password?: unknown;
  next?: unknown;
}): LoginValidationResult {
  const result = loginInputSchema.safeParse({
    email: typeof input.email === "string" ? input.email : "",
    password: typeof input.password === "string" ? input.password : "",
    next: typeof input.next === "string" ? input.next : undefined,
  });

  if (result.success) {
    return {
      success: true,
      data: result.data,
    };
  }

  const fieldErrors: LoginFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (field === "email" && !fieldErrors.email) {
      fieldErrors.email = issue.message;
    } else if (field === "password" && !fieldErrors.password) {
      fieldErrors.password = issue.message;
    }
  }

  return {
    success: false,
    fieldErrors,
    message: "Revisa los campos marcados antes de continuar.",
  };
}

export type SafeAuthErrorKind =
  | "invalid_credentials"
  | "rate_limited"
  | "connection_error"
  | "session_expired"
  | "unknown_auth_error";

export interface SafeAuthError {
  kind: SafeAuthErrorKind;
  message: string;
}

export interface AuthErrorLike {
  name?: string;
  message?: string;
  status?: number;
  code?: string;
}

const CONNECTION_ERROR_PATTERNS = [
  /failed to fetch/i,
  /fetch failed/i,
  /network/i,
  /econnrefused/i,
  /enotfound/i,
  /etimedout/i,
  /timeout/i,
  /service unavailable/i,
  /bad gateway/i,
];

const SESSION_EXPIRED_PATTERNS = [
  /session[_ ]?expired/i,
  /jwt expired/i,
  /token is expired/i,
  /refresh_token_not_found/i,
  /invalid refresh token/i,
  /invalid jwt/i,
  /session_not_found/i,
];

export function isConnectionAuthError(error: AuthErrorLike | null | undefined): boolean {
  if (!error) {
    return false;
  }

  if (error.name === "AuthRetryableFetchError") {
    return true;
  }

  if (typeof error.status === "number" && (error.status === 0 || error.status >= 500)) {
    return true;
  }

  const haystack = `${error.code ?? ""} ${error.message ?? ""}`;
  return CONNECTION_ERROR_PATTERNS.some((pattern) => pattern.test(haystack));
}

export function isSessionExpiredAuthError(error: AuthErrorLike | null | undefined): boolean {
  if (!error) {
    return false;
  }

  const haystack = `${error.code ?? ""} ${error.message ?? ""}`;
  return SESSION_EXPIRED_PATTERNS.some((pattern) => pattern.test(haystack));
}

/**
 * Traduce errores de Supabase Auth a mensajes seguros para el usuario final
 * sin revelar si un correo existe en el sistema ni exponer detalles internos.
 */
export function mapSupabaseAuthError(
  error: AuthErrorLike | null | undefined,
): SafeAuthError {
  if (!error) {
    return {
      kind: "unknown_auth_error",
      message: "No fue posible completar el inicio de sesión. Inténtalo nuevamente.",
    };
  }

  if (isConnectionAuthError(error)) {
    return {
      kind: "connection_error",
      message:
        "No fue posible conectar con el servicio de autenticación. Verifica tu conexión e inténtalo nuevamente.",
    };
  }

  if (
    error.status === 429 ||
    error.code === "over_request_rate_limit" ||
    /rate limit/i.test(error.message ?? "")
  ) {
    return {
      kind: "rate_limited",
      message:
        "Demasiados intentos en poco tiempo. Espera unos minutos antes de volver a intentarlo.",
    };
  }

  if (isSessionExpiredAuthError(error)) {
    return {
      kind: "session_expired",
      message: "Tu sesión expiró. Inicia sesión nuevamente para continuar.",
    };
  }

  // Mensaje deliberadamente uniforme para credenciales inválidas, cuenta inexistente
  // o no confirmada, evitando la enumeración de cuentas.
  if (
    error.status === 400 ||
    error.status === 401 ||
    error.code === "invalid_credentials" ||
    error.code === "email_not_confirmed" ||
    /invalid login credentials/i.test(error.message ?? "") ||
    /email not confirmed/i.test(error.message ?? "")
  ) {
    return {
      kind: "invalid_credentials",
      message: "Credenciales inválidas. Verifica tu correo y contraseña.",
    };
  }

  return {
    kind: "unknown_auth_error",
    message: "No fue posible iniciar sesión en este momento. Inténtalo nuevamente.",
  };
}
