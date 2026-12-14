import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import {
  createEditorialDossier,
  listEditorialDossiers,
  toHumanDossierActor,
} from "@/lib/dossier/server";
import { createDossierSchema } from "@/lib/dossier/validation";

export async function GET(request: Request) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const snapshot = await listEditorialDossiers(auth.supabase);
  if (snapshot.status === "error") {
    return NextResponse.json(
      { error: snapshot.errorMessage, code: "DOSSIER_LIST_FAILED" },
      { status: 503, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}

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

  const parsed = createDossierSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de expediente inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const result = await createEditorialDossier(
    auth.supabase,
    toHumanDossierActor(auth.session),
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { dossier: result.data },
    { status: 201, headers: DOSSIER_NO_STORE_HEADERS },
  );
}
