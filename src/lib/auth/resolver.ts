import {
  type AuthErrorLike,
  isConnectionAuthError,
  isSessionExpiredAuthError,
} from "@/lib/auth/validation";

export interface AdminProfileRow {
  id: string;
  auth_user_id: string;
  role: string;
  display_name: string;
  timezone: string;
  is_active: boolean;
}

export interface AdminProfile {
  id: string;
  authUserId: string;
  role: "admin";
  displayName: string;
  timezone: string;
  isActive: true;
}

export interface AuthenticatedAdminSession {
  userId: string;
  email: string | null;
  profile: AdminProfile;
}

export type UnauthenticatedReason = "auth_required" | "session_expired";

export type ForbiddenReason =
  | "no_admin_profile"
  | "inactive_admin_profile"
  | "invalid_admin_role";

export type AdminAuthErrorReason = "connection_error" | "misconfigured";

export type AdminAuthResolution =
  | {
      status: "authorized";
      session: AuthenticatedAdminSession;
    }
  | {
      status: "unauthenticated";
      reason: UnauthenticatedReason;
    }
  | {
      status: "forbidden";
      userId: string;
      email: string | null;
      reason: ForbiddenReason;
    }
  | {
      status: "error";
      reason: AdminAuthErrorReason;
    };

export interface AuthUserLike {
  id: string;
  email?: string | null;
}

export interface AdminProfileQueryResult {
  data: AdminProfileRow | null;
  error: AuthErrorLike | null;
}

export interface AdminProfileQueryBuilder {
  select: (columns: string) => {
    eq: (column: string, value: string) => {
      maybeSingle: () => PromiseLike<AdminProfileQueryResult>;
    };
  };
}

export interface AuthCapableSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: AuthUserLike | null };
      error: AuthErrorLike | null;
    }>;
  };
  from: (table: string) => unknown;
}

const SUPABASE_AUTH_COOKIE_PATTERN = /^sb-[a-z0-9-]+-auth-token(?:\.\d+)?$/i;

export function isSupabaseAuthCookieName(name: string): boolean {
  return SUPABASE_AUTH_COOKIE_PATTERN.test(name);
}

export function hasSupabaseAuthCookie(
  cookies: ReadonlyArray<{ name: string; value?: string }>,
): boolean {
  return cookies.some(
    (cookie) =>
      isSupabaseAuthCookieName(cookie.name) &&
      typeof cookie.value === "string" &&
      cookie.value.length > 0,
  );
}

/**
 * Verifica en dos pasos independientes:
 * 1) Identidad autenticada mediante `supabase.auth.getUser()` (validada en servidor, nunca solo `getSession()`).
 * 2) Autorización administrativa real contra `public.admin_profiles` usando el cliente SSR sujeto a RLS.
 *
 * Nunca confía en `user_metadata`, headers o campos de rol enviados por el cliente.
 */
export async function resolveAdminAuth(
  supabase: AuthCapableSupabaseClient,
  options?: { hasAuthCookies?: boolean },
): Promise<AdminAuthResolution> {
  const hasAuthCookies = options?.hasAuthCookies ?? false;

  let userResult: {
    data: { user: AuthUserLike | null };
    error: AuthErrorLike | null;
  };

  try {
    userResult = await supabase.auth.getUser();
  } catch (error) {
    const authError: AuthErrorLike =
      error instanceof Error ? { name: error.name, message: error.message } : {};
    if (isConnectionAuthError(authError)) {
      return { status: "error", reason: "connection_error" };
    }

    return {
      status: "unauthenticated",
      reason: hasAuthCookies ? "session_expired" : "auth_required",
    };
  }

  const {
    data: { user },
    error: userError,
  } = userResult;

  if (userError) {
    if (isConnectionAuthError(userError)) {
      return { status: "error", reason: "connection_error" };
    }

    return {
      status: "unauthenticated",
      reason:
        hasAuthCookies || isSessionExpiredAuthError(userError)
          ? "session_expired"
          : "auth_required",
    };
  }

  if (!user || typeof user.id !== "string" || user.id.length === 0) {
    return {
      status: "unauthenticated",
      reason: hasAuthCookies ? "session_expired" : "auth_required",
    };
  }

  let profileResult: {
    data: AdminProfileRow | null;
    error: AuthErrorLike | null;
  };

  try {
    const queryBuilder = supabase.from(
      "admin_profiles",
    ) as AdminProfileQueryBuilder;
    profileResult = await queryBuilder
      .select("id, auth_user_id, role, display_name, timezone, is_active")
      .eq("auth_user_id", user.id)
      .maybeSingle();
  } catch {
    return { status: "error", reason: "connection_error" };
  }

  const { data: profile, error: profileError } = profileResult;

  if (profileError) {
    return { status: "error", reason: "connection_error" };
  }

  const email = typeof user.email === "string" ? user.email : null;

  if (!profile || profile.auth_user_id !== user.id) {
    return {
      status: "forbidden",
      userId: user.id,
      email,
      reason: "no_admin_profile",
    };
  }

  if (profile.role !== "admin") {
    return {
      status: "forbidden",
      userId: user.id,
      email,
      reason: "invalid_admin_role",
    };
  }

  if (profile.is_active !== true) {
    return {
      status: "forbidden",
      userId: user.id,
      email,
      reason: "inactive_admin_profile",
    };
  }

  return {
    status: "authorized",
    session: {
      userId: user.id,
      email,
      profile: {
        id: profile.id,
        authUserId: profile.auth_user_id,
        role: "admin",
        displayName: profile.display_name,
        timezone: profile.timezone,
        isActive: true,
      },
    },
  };
}
