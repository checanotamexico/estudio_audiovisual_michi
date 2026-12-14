import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import {
  addDossierVerification,
  toHumanDossierActor,
} from "@/lib/dossier/server";
import { addDossierVerificationSchema } from "@/lib/dossier/validation";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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

  const parsed = addDossierVerificationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de verificación inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const { id } = await context.params;
  const result = await addDossierVerification(
    auth.supabase,
    toHumanDossierActor(auth.session),
    id,
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { verification: result.data },
    { status: 201, headers: DOSSIER_NO_STORE_HEADERS },
  );
}
