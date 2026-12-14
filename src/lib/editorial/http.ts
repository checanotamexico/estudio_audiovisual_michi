import "server-only";
import { NextResponse } from "next/server";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import { getAdminAuthContext } from "@/lib/auth/server";
import {
  detectForbiddenAutomationActor,
  type EditorialSupabaseClient,
} from "@/lib/editorial/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const EDITORIAL_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export type AuthorizedEditorialApiContext =
  | {
      ok: true;
      session: AuthenticatedAdminSession;
      supabase: EditorialSupabaseClient;
    }
  | {
      ok: false;
      response: NextResponse;
    };

/**
 * Resuelve y valida en servidor la sesión del administrador humano para rutas API editoriales.
 * Bloquea explícitamente encabezados de worker/IA y nunca usa `service_role`.
 */
export async function requireEditorialAdminApiContext(
  request: Request,
): Promise<AuthorizedEditorialApiContext> {
  const automationCheck = detectForbiddenAutomationActor(request.headers);
  if (automationCheck.forbidden) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: automationCheck.reason,
          code: "WORKER_APPROVAL_FORBIDDEN",
        },
        { status: 403, headers: EDITORIAL_NO_STORE_HEADERS },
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
        { status: 401, headers: EDITORIAL_NO_STORE_HEADERS },
      ),
    };
  }

  if (resolution.status === "forbidden") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "Solo el administrador humano activo puede operar aprobaciones editoriales.",
          code: "FORBIDDEN",
        },
        { status: 403, headers: EDITORIAL_NO_STORE_HEADERS },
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
        { status: 503, headers: EDITORIAL_NO_STORE_HEADERS },
      ),
    };
  }

  const supabase =
    (await createSupabaseServerClient()) as unknown as EditorialSupabaseClient;

  return {
    ok: true,
    session: resolution.session,
    supabase,
  };
}
