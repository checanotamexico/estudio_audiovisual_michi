import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import { toHumanDossierActor } from "@/lib/dossier/server";
import { updateVerificationPolicySchema } from "@/lib/dossier/verification";
import {
  createVerificationPolicyVersion,
  listVerificationPolicies,
} from "@/lib/dossier/verification-server";

/**
 * Consulta la política activa de umbrales de verificación (US-012) y su historial versionado.
 */
export async function GET(request: Request) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const result = await listVerificationPolicies(auth.supabase);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}

/**
 * Crea una nueva versión inmutable de política de umbrales de verificación (solo admin humano activo).
 */
export async function POST(request: Request) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const parsed = updateVerificationPolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Configuración de umbral inválida.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const actor = toHumanDossierActor(auth.session);
  const result = await createVerificationPolicyVersion(
    auth.supabase,
    actor,
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 201,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}
