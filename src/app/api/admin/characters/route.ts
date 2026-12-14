import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  getCharacterStudioSnapshot,
  type StudioSupabaseClient,
} from "@/lib/studio/server";

/**
 * Lista el catálogo oficial de los ocho personajes (CAT-01 a CAT-08), sus versiones,
 * estado DOC-06 de las 4 áreas y activos visuales/voz/3D asociados.
 */
export async function GET(request: Request) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const snapshot = await getCharacterStudioSnapshot(
    auth.supabase as unknown as StudioSupabaseClient,
  );
  if (snapshot.status === "error") {
    return NextResponse.json(
      {
        error: snapshot.errorMessage ?? "No fue posible consultar el catálogo de personajes.",
        code: "STUDIO_QUERY_FAILED",
      },
      { status: 503, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: EDITORIAL_NO_STORE_HEADERS,
  });
}
