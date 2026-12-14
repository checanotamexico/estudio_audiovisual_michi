import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  createSceneryLink,
  deleteSceneryLink,
  resolveSceneryItemByCode,
  type ScenerySupabaseClient,
} from "@/lib/scenery/server";
import { createSceneryLinkSchema } from "@/lib/scenery/validation";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const supabase = auth.supabase as unknown as ScenerySupabaseClient;
  const itemRes = await resolveSceneryItemByCode(supabase, code);
  if (!itemRes.ok) {
    return NextResponse.json(
      { error: itemRes.message, code: itemRes.code },
      { status: itemRes.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const parsed = createSceneryLinkSchema.safeParse({
    ...(typeof body === "object" && body !== null ? body : {}),
    sceneryItemId: itemRes.data.id,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de asociación inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await createSceneryLink(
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
    { link: result.data },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { searchParams } = new URL(request.url);
  const linkId = (searchParams.get("linkId") ?? "").trim();
  if (!UUID_REGEX.test(linkId)) {
    return NextResponse.json(
      { error: "Parámetro linkId inválido.", code: "INVALID_UUID" },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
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

  const result = await deleteSceneryLink(
    supabase,
    toHumanAdminActor(auth.session),
    linkId,
    itemRes.data.id,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { removedLinkId: result.data.id },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
