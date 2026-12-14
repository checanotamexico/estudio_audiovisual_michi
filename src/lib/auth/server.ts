import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  type AdminAuthResolution,
  type AuthenticatedAdminSession,
  hasSupabaseAuthCookie,
  isSupabaseAuthCookieName,
  resolveAdminAuth,
} from "@/lib/auth/resolver";
import { buildLoginRedirectUrl } from "@/lib/auth/redirects";
import { ACCESS_DENIED_PATH } from "@/lib/auth/routes";
import { isPublicSupabaseConfigured } from "@/lib/env";
import { assertServerEnvironment } from "@/lib/env.server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type {
  AdminAuthResolution,
  AdminProfile,
  AuthenticatedAdminSession,
} from "@/lib/auth/resolver";

export async function clearSupabaseAuthCookies(): Promise<void> {
  assertServerEnvironment("clearSupabaseAuthCookies");

  const cookieStore = await cookies();
  for (const cookie of cookieStore.getAll()) {
    if (!isSupabaseAuthCookieName(cookie.name)) {
      continue;
    }

    try {
      cookieStore.set(cookie.name, "", {
        path: "/",
        maxAge: 0,
        expires: new Date(0),
        sameSite: "lax",
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
      });
    } catch {
      // Server Components cannot mutate cookies; Route Handlers / Server Actions / proxy handle it.
    }
  }
}

/**
 * Resuelve en el servidor la identidad autenticada y el perfil administrativo activo
 * usando exclusivamente el cliente SSR con RLS (nunca `service_role`).
 */
export async function getAdminAuthContext(): Promise<AdminAuthResolution> {
  assertServerEnvironment("getAdminAuthContext");

  if (!isPublicSupabaseConfigured()) {
    return { status: "error", reason: "misconfigured" };
  }

  const cookieStore = await cookies();
  const hasAuthCookies = hasSupabaseAuthCookie(cookieStore.getAll());
  const supabase = await createSupabaseServerClient();

  return resolveAdminAuth(supabase, { hasAuthCookies });
}

/**
 * Guardia obligatoria de servidor para layouts, páginas y acciones administrativas.
 * Redirige siempre cuando no exista sesión válida o perfil administrativo activo.
 */
export async function requireAdminSession(options?: {
  nextPath?: string;
}): Promise<AuthenticatedAdminSession> {
  assertServerEnvironment("requireAdminSession");

  const resolution = await getAdminAuthContext();

  switch (resolution.status) {
    case "authorized":
      return resolution.session;
    case "unauthenticated":
      redirect(buildLoginRedirectUrl(options?.nextPath, resolution.reason));
    case "forbidden":
      redirect(ACCESS_DENIED_PATH);
    case "error":
      redirect(
        buildLoginRedirectUrl(
          options?.nextPath,
          resolution.reason === "misconfigured"
            ? "service_unavailable"
            : "connection_error",
        ),
      );
  }
}

/**
 * Cierra la sesión activa en Supabase Auth y elimina cookies de autenticación residuales.
 */
export async function signOutCurrentSession(): Promise<void> {
  assertServerEnvironment("signOutCurrentSession");

  if (isPublicSupabaseConfigured()) {
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Aunque el servicio remoto falle o la sesión ya expirara, limpiamos cookies locales.
    }
  }

  await clearSupabaseAuthCookies();
}
