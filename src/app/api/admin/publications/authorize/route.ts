import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  executeGuardedPublicationAuthorization,
  toHumanAdminActor,
} from "@/lib/editorial/server";
import { authorizePublicationSchema } from "@/lib/editorial/validation";

/**
 * Compuerta estricta de autorización de publicación.
 * Bloquea cualquier intento sin aprobación final expresa y vigente sobre la versión y hash exactos,
 * o cuando exista una nueva versión que invalide la aprobación anterior.
 */
export async function POST(request: Request) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const parsed = authorizePublicationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Solicitud de autorización de publicación inválida.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await executeGuardedPublicationAuthorization(
    auth.supabase,
    toHumanAdminActor(auth.session),
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.message,
        code: result.code,
        details: result.details,
      },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      publication: result.data,
    },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
