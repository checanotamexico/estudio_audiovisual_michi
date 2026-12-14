import "server-only";
import { NextResponse } from "next/server";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  detectForbiddenDossierAutomationHeaders,
  type DossierSupabaseClient,
} from "@/lib/dossier/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const DOSSIER_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export type AuthorizedDossierApiContext =
  | {
      ok: true;
      session: AuthenticatedAdminSession;
      supabase: DossierSupabaseClient;
    }
  | {
      ok: false;
      response: NextResponse;
    };

/**
 * Guardia común de servidor para endpoints de expedientes editoriales.
 * Valida sesión SSR + admin_profiles activo (RLS) y rechaza encabezados de worker/IA.
 */
export async function requireDossierAdminApiContext(
  request: Request,
): Promise<AuthorizedDossierApiContext> {
  const automationCheck = detectForbiddenDossierAutomationHeaders(request.headers);
  if (automationCheck.forbidden) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: automationCheck.reason,
          code: "WORKER_EDITORIAL_FORBIDDEN",
        },
        { status: 403, headers: DOSSIER_NO_STORE_HEADERS },
      ),
    };
  }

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
        { status: 401, headers: DOSSIER_NO_STORE_HEADERS },
      ),
    };
  }

  if (resolution.status === "forbidden") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Solo el administrador humano activo puede acceder a expedientes editoriales.",
          code: "FORBIDDEN",
        },
        { status: 403, headers: DOSSIER_NO_STORE_HEADERS },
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
        { status: 503, headers: DOSSIER_NO_STORE_HEADERS },
      ),
    };
  }

  const supabase =
    (await createSupabaseServerClient()) as unknown as DossierSupabaseClient;

  return {
    ok: true,
    session: resolution.session,
    supabase,
  };
}
