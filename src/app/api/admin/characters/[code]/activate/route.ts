import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  activateCharacterVersion,
  getCharacterDetailByCode,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import { activateCharacterVersionSchema } from "@/lib/studio/validation";

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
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

  const { code } = await context.params;
  const supabase = auth.supabase as unknown as StudioSupabaseClient;
  const { character } = await getCharacterDetailByCode(supabase, code);
  if (!character) {
    return NextResponse.json(
      { error: `Personaje ${code} no encontrado.`, code: "CHARACTER_NOT_FOUND" },
      { status: 404, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const parsed = activateCharacterVersionSchema.safeParse({
    ...(typeof body === "object" && body !== null ? body : {}),
    characterId: character.id,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Solicitud de activación inválida.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await activateCharacterVersion(
    supabase,
    toHumanAdminActor(auth.session),
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code, details: result.details },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { character: result.data },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
