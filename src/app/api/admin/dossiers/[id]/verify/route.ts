import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import { toHumanDossierActor } from "@/lib/dossier/server";
import { runDossierVerificationRequestSchema } from "@/lib/dossier/verification";
import { runDossierSourceVerification } from "@/lib/dossier/verification-server";

/**
 * Ejecuta la verificación de fuentes independientes (US-012) sobre un expediente editorial.
 * Produce un `ReporteVerificacion` versionado e inmutable; nunca corrige ni aprueba automáticamente.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: unknown = {};
  try {
    const raw = await request.text();
    body = raw.trim().length > 0 ? JSON.parse(raw) : {};
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const parsed = runDossierVerificationRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Parámetros de verificación inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const actor = toHumanDossierActor(auth.session);
  const result = await runDossierSourceVerification(
    auth.supabase,
    actor,
    id,
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: result.data.triggered ? 201 : 200,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}
