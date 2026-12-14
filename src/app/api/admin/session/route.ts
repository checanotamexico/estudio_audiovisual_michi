import { NextResponse } from "next/server";
import { getAdminAuthContext } from "@/lib/auth/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
};

/**
 * Endpoint administrativo protegido de verificación de sesión y perfil.
 * Valida en servidor la sesión Supabase Auth y el registro activo en `admin_profiles`
 * sin confiar en encabezados ni campos de rol provenientes del cliente.
 */
export async function GET() {
  const resolution = await getAdminAuthContext();

  if (resolution.status === "unauthenticated") {
    return NextResponse.json(
      {
        error:
          resolution.reason === "session_expired"
            ? "Tu sesión expiró. Inicia sesión nuevamente."
            : "Autenticación requerida.",
        code:
          resolution.reason === "session_expired"
            ? "SESSION_EXPIRED"
            : "UNAUTHENTICATED",
      },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  if (resolution.status === "forbidden") {
    return NextResponse.json(
      {
        error: "Acceso administrativo denegado.",
        code: "FORBIDDEN",
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  if (resolution.status === "error") {
    return NextResponse.json(
      {
        error: "No fue posible verificar la sesión administrativa en este momento.",
        code: "AUTH_UNAVAILABLE",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      authenticated: true,
      admin: {
        id: resolution.session.profile.id,
        displayName: resolution.session.profile.displayName,
        role: resolution.session.profile.role,
        timezone: resolution.session.profile.timezone,
        email: resolution.session.email,
      },
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
