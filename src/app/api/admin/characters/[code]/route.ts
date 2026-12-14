import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  getCharacterDetailByCode,
  type StudioSupabaseClient,
} from "@/lib/studio/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { code } = await context.params;
  const { snapshot, character } = await getCharacterDetailByCode(
    auth.supabase as unknown as StudioSupabaseClient,
    code,
  );

  if (snapshot.status === "error") {
    return NextResponse.json(
      {
        error: snapshot.errorMessage ?? "No fue posible consultar el personaje.",
        code: "STUDIO_QUERY_FAILED",
      },
      { status: 503, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  if (!character) {
    return NextResponse.json(
      { error: `Personaje ${code} no encontrado.`, code: "CHARACTER_NOT_FOUND" },
      { status: 404, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      character,
      storageStatus: snapshot.storageStatus,
      voiceProviders: snapshot.voiceProviders,
    },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
