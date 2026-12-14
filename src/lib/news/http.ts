import "server-only";
import { NextResponse } from "next/server";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import { getAdminAuthContext } from "@/lib/auth/server";
import type { NewsSupabaseClient } from "@/lib/news/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const NEWS_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export type AuthorizedNewsApiContext =
  | {
      ok: true;
      session: AuthenticatedAdminSession;
      supabase: NewsSupabaseClient;
    }
  | {
      ok: false;
      response: NextResponse;
    };

export async function requireNewsAdminApiContext(): Promise<AuthorizedNewsApiContext> {
  const resolution = await getAdminAuthContext();

  if (resolution.status === "unauthenticated") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            resolution.reason === "session_expired"
              ? "Tu sesión expiró. Inicia sesión nuevamente."
              : "Autenticación administrativa requerida.",
          code:
            resolution.reason === "session_expired"
              ? "SESSION_EXPIRED"
              : "UNAUTHENTICATED",
        },
        { status: 401, headers: NEWS_NO_STORE_HEADERS },
      ),
    };
  }

  if (resolution.status === "forbidden") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Solo el administrador humano activo puede gestionar el Centro de Noticias.",
          code: "FORBIDDEN",
        },
        { status: 403, headers: NEWS_NO_STORE_HEADERS },
      ),
    };
  }

  if (resolution.status === "error") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "No fue posible verificar la sesión administrativa en este momento.",
          code: "AUTH_UNAVAILABLE",
        },
        { status: 503, headers: NEWS_NO_STORE_HEADERS },
      ),
    };
  }

  const supabase =
    (await createSupabaseServerClient()) as unknown as NewsSupabaseClient;

  return {
    ok: true,
    session: resolution.session,
    supabase,
  };
}
