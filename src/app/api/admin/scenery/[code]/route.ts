import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  getSceneryItemDetailByCode,
  resolveSceneryItemByCode,
  type ScenerySupabaseClient,
  updateSceneryItemMetadata,
} from "@/lib/scenery/server";
import { updateSceneryItemMetadataSchema } from "@/lib/scenery/validation";

export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { code } = await context.params;
  const { snapshot, item } = await getSceneryItemDetailByCode(
    auth.supabase as unknown as ScenerySupabaseClient,
    code,
  );

  if (snapshot.status === "error") {
    return NextResponse.json(
      {
        error: snapshot.errorMessage ?? "No fue posible consultar el elemento.",
        code: "SCENERY_QUERY_FAILED",
      },
      { status: 503, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  if (!item) {
    return NextResponse.json(
      {
        error: `Escenario o elemento de utilería ${code} no encontrado.`,
        code: "SCENERY_ITEM_NOT_FOUND",
      },
      { status: 404, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      item,
      storageStatus: snapshot.storageStatus,
      availableMediaAssets: snapshot.availableMediaAssets,
      characters: snapshot.characters,
    },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}

export async function PATCH(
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
  const supabase = auth.supabase as unknown as ScenerySupabaseClient;
  const itemRes = await resolveSceneryItemByCode(supabase, code);
  if (!itemRes.ok) {
    return NextResponse.json(
      { error: itemRes.message, code: itemRes.code },
      { status: itemRes.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const parsed = updateSceneryItemMetadataSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Metadatos inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await updateSceneryItemMetadata(
    supabase,
    toHumanAdminActor(auth.session),
    itemRes.data.id,
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code, details: result.details },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { item: result.data },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
