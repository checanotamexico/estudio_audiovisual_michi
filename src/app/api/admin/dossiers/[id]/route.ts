import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import { getEditorialDossierDetail } from "@/lib/dossier/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const snapshot = await getEditorialDossierDetail(auth.supabase, id);

  if (snapshot.status === "not_found") {
    return NextResponse.json(
      { error: "Expediente editorial no encontrado.", code: "NOT_FOUND" },
      { status: 404, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  if (snapshot.status === "error") {
    return NextResponse.json(
      { error: snapshot.errorMessage, code: "DOSSIER_DETAIL_FAILED" },
      { status: 503, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}
