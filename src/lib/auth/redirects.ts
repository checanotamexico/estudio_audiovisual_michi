import {
  ACCESS_DENIED_PATH,
  ADMIN_HOME_PATH,
  isProtectedPagePath,
  LOGIN_PATH,
} from "@/lib/auth/routes";

export type LoginReason =
  | "auth_required"
  | "session_expired"
  | "signed_out"
  | "connection_error"
  | "service_unavailable";

const VALID_LOGIN_REASONS = new Set<LoginReason>([
  "auth_required",
  "session_expired",
  "signed_out",
  "connection_error",
  "service_unavailable",
]);

const SAFE_ORIGIN = "https://estudio.local";
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_SLASH_OR_BACKSLASH_PATTERN = /%(?:2f|5c)/i;

export function parseLoginReason(
  value: string | string[] | null | undefined,
): LoginReason | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate) {
    return null;
  }

  return VALID_LOGIN_REASONS.has(candidate as LoginReason)
    ? (candidate as LoginReason)
    : null;
}

/**
 * Sanitiza el parámetro `next` para impedir redirecciones abiertas (open redirect).
 * Solo permite rutas internas administrativas protegidas del mismo origen.
 */
export function sanitizeRedirectPath(
  rawNext: string | string[] | null | undefined,
  fallback: string = ADMIN_HOME_PATH,
): string {
  const candidate = (Array.isArray(rawNext) ? rawNext[0] : rawNext)?.trim();
  if (!candidate) {
    return fallback;
  }

  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    CONTROL_CHAR_PATTERN.test(candidate) ||
    ENCODED_SLASH_OR_BACKSLASH_PATTERN.test(candidate)
  ) {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate, SAFE_ORIGIN);
  } catch {
    return fallback;
  }

  if (parsed.origin !== SAFE_ORIGIN) {
    return fallback;
  }

  if (
    parsed.pathname.startsWith("//") ||
    parsed.pathname === LOGIN_PATH ||
    parsed.pathname === ACCESS_DENIED_PATH ||
    parsed.pathname.startsWith("/api/")
  ) {
    return fallback;
  }

  if (!isProtectedPagePath(parsed.pathname)) {
    return fallback;
  }

  const normalizedPath =
    parsed.pathname === "/dashboard" ? ADMIN_HOME_PATH : parsed.pathname;

  return `${normalizedPath}${parsed.search}`;
}

export function buildLoginRedirectUrl(
  nextPath?: string | null,
  reason?: LoginReason,
): string {
  const params = new URLSearchParams();

  if (nextPath) {
    const safeNext = sanitizeRedirectPath(nextPath, "");
    if (safeNext) {
      params.set("next", safeNext);
    }
  }

  if (reason && VALID_LOGIN_REASONS.has(reason)) {
    params.set("reason", reason);
  }

  const query = params.toString();
  return query ? `${LOGIN_PATH}?${query}` : LOGIN_PATH;
}
