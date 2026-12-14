import "server-only";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  type AuthCapableSupabaseClient,
  hasSupabaseAuthCookie,
  isSupabaseAuthCookieName,
  resolveAdminAuth,
} from "@/lib/auth/resolver";
import {
  buildLoginRedirectUrl,
  sanitizeRedirectPath,
} from "@/lib/auth/redirects";
import {
  ACCESS_DENIED_PATH,
  ADMIN_HOME_PATH,
  DASHBOARD_ALIAS_PATH,
  isProtectedApiPath,
  isProtectedPagePath,
  LOGIN_PATH,
} from "@/lib/auth/routes";
import {
  getRequiredSupabasePublicEnv,
  isPublicSupabaseConfigured,
} from "@/lib/env";

interface CookieMutation {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
}

export interface SessionProxyOptions {
  createClient?: (
    request: NextRequest,
    onCookiesSet: (cookiesToSet: CookieMutation[]) => void,
  ) => AuthCapableSupabaseClient;
  isConfigured?: () => boolean;
}

function applyCookieMutations(
  target: NextResponse,
  mutations: ReadonlyArray<CookieMutation>,
): void {
  for (const { name, value, options } of mutations) {
    target.cookies.set(name, value, options);
  }
}

function clearStaleAuthCookies(
  request: NextRequest,
  response: NextResponse,
): void {
  for (const cookie of request.cookies.getAll()) {
    if (!isSupabaseAuthCookieName(cookie.name)) {
      continue;
    }

    response.cookies.set(cookie.name, "", {
      path: "/",
      maxAge: 0,
      expires: new Date(0),
      sameSite: "lax",
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
    });
  }
}

function createRedirectWithCookies(
  request: NextRequest,
  destinationPath: string,
  cookieMutations: ReadonlyArray<CookieMutation>,
  clearStaleCookies: boolean,
): NextResponse {
  const redirectUrl = new URL(destinationPath, request.url);
  const response = NextResponse.redirect(redirectUrl);
  response.headers.set("Cache-Control", "private, no-store");
  applyCookieMutations(response, cookieMutations);
  if (clearStaleCookies) {
    clearStaleAuthCookies(request, response);
  }
  return response;
}

function createJsonErrorWithCookies(
  request: NextRequest,
  status: number,
  body: { error: string; code: string },
  cookieMutations: ReadonlyArray<CookieMutation>,
  clearStaleCookies: boolean,
): NextResponse {
  const response = NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
  applyCookieMutations(response, cookieMutations);
  if (clearStaleCookies) {
    clearStaleAuthCookies(request, response);
  }
  return response;
}

function defaultCreateProxySupabaseClient(
  request: NextRequest,
  onCookiesSet: (cookiesToSet: CookieMutation[]) => void,
): AuthCapableSupabaseClient {
  const { url, anonKey } = getRequiredSupabasePublicEnv();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        onCookiesSet(cookiesToSet);
      },
    },
  });
}

/**
 * Capa 1 (Next.js 16 `proxy.ts`): renueva cookies SSR de Supabase y aplica protección
 * temprana sobre rutas administrativas (`/admin*`, `/dashboard*`, `/api/admin*`).
 *
 * IMPORTANTE: Las páginas, layouts y Route Handlers administrativos ejecutan además
 * validación independiente en servidor (`requireAdminSession` / `getAdminAuthContext`)
 * como defensa en profundidad.
 */
export async function handleSessionProxy(
  request: NextRequest,
  options?: SessionProxyOptions,
): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  const isProtectedPage = isProtectedPagePath(pathname);
  const isProtectedApi = isProtectedApiPath(pathname);
  const isLoginRoute = pathname === LOGIN_PATH;
  const isAccessDeniedRoute = pathname === ACCESS_DENIED_PATH;

  const isConfigured = (options?.isConfigured ?? isPublicSupabaseConfigured)();

  if (!isConfigured) {
    if (isProtectedApi) {
      return NextResponse.json(
        {
          error: "El servicio de autenticación no está disponible.",
          code: "SERVICE_UNAVAILABLE",
        },
        {
          status: 503,
          headers: { "Cache-Control": "private, no-store" },
        },
      );
    }

    if (isProtectedPage) {
      const requestedPath = `${pathname}${request.nextUrl.search}`;
      return createRedirectWithCookies(
        request,
        buildLoginRedirectUrl(requestedPath, "service_unavailable"),
        [],
        false,
      );
    }

    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const collectedCookieMutations: CookieMutation[] = [];

  const onCookiesSet = (cookiesToSet: CookieMutation[]) => {
    for (const cookie of cookiesToSet) {
      request.cookies.set(cookie.name, cookie.value);
      collectedCookieMutations.push(cookie);
    }

    response = NextResponse.next({ request });
    applyCookieMutations(response, collectedCookieMutations);
  };

  const clientFactory = options?.createClient ?? defaultCreateProxySupabaseClient;
  const supabase = clientFactory(request, onCookiesSet);
  const hasAuthCookies = hasSupabaseAuthCookie(request.cookies.getAll());

  // En rutas públicas ajenas a autenticación sin cookies de sesión evitamos llamadas innecesarias.
  if (
    !isProtectedPage &&
    !isProtectedApi &&
    !isLoginRoute &&
    !isAccessDeniedRoute &&
    !hasAuthCookies
  ) {
    return response;
  }

  const resolution = await resolveAdminAuth(supabase, { hasAuthCookies });

  if (isProtectedApi) {
    if (resolution.status === "authorized") {
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }

    if (resolution.status === "unauthenticated") {
      return createJsonErrorWithCookies(
        request,
        401,
        {
          error:
            resolution.reason === "session_expired"
              ? "La sesión ha expirado. Inicia sesión nuevamente."
              : "Autenticación requerida.",
          code:
            resolution.reason === "session_expired"
              ? "SESSION_EXPIRED"
              : "UNAUTHENTICATED",
        },
        collectedCookieMutations,
        resolution.reason === "session_expired",
      );
    }

    if (resolution.status === "forbidden") {
      return createJsonErrorWithCookies(
        request,
        403,
        {
          error: "Acceso administrativo denegado.",
          code: "FORBIDDEN",
        },
        collectedCookieMutations,
        false,
      );
    }

    return createJsonErrorWithCookies(
      request,
      503,
      {
        error: "No fue posible verificar la sesión en este momento.",
        code: "AUTH_UNAVAILABLE",
      },
      collectedCookieMutations,
      false,
    );
  }

  if (isProtectedPage) {
    if (resolution.status === "authorized") {
      if (pathname === DASHBOARD_ALIAS_PATH) {
        return createRedirectWithCookies(
          request,
          ADMIN_HOME_PATH,
          collectedCookieMutations,
          false,
        );
      }

      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }

    if (resolution.status === "unauthenticated") {
      const requestedPath = `${pathname}${request.nextUrl.search}`;
      return createRedirectWithCookies(
        request,
        buildLoginRedirectUrl(requestedPath, resolution.reason),
        collectedCookieMutations,
        resolution.reason === "session_expired",
      );
    }

    if (resolution.status === "forbidden") {
      return createRedirectWithCookies(
        request,
        ACCESS_DENIED_PATH,
        collectedCookieMutations,
        false,
      );
    }

    const requestedPath = `${pathname}${request.nextUrl.search}`;
    return createRedirectWithCookies(
      request,
      buildLoginRedirectUrl(requestedPath, "connection_error"),
      collectedCookieMutations,
      false,
    );
  }

  if (isLoginRoute) {
    if (resolution.status === "authorized") {
      const destination = sanitizeRedirectPath(
        request.nextUrl.searchParams.get("next"),
        ADMIN_HOME_PATH,
      );
      return createRedirectWithCookies(
        request,
        destination,
        collectedCookieMutations,
        false,
      );
    }

    if (resolution.status === "forbidden") {
      return createRedirectWithCookies(
        request,
        ACCESS_DENIED_PATH,
        collectedCookieMutations,
        false,
      );
    }

    if (
      resolution.status === "unauthenticated" &&
      resolution.reason === "session_expired"
    ) {
      clearStaleAuthCookies(request, response);
    }

    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  if (isAccessDeniedRoute) {
    if (resolution.status === "authorized") {
      return createRedirectWithCookies(
        request,
        ADMIN_HOME_PATH,
        collectedCookieMutations,
        false,
      );
    }

    if (resolution.status === "unauthenticated") {
      return createRedirectWithCookies(
        request,
        buildLoginRedirectUrl(undefined, resolution.reason),
        collectedCookieMutations,
        resolution.reason === "session_expired",
      );
    }

    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  return response;
}
