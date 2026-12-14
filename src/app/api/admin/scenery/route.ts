import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  createSceneryItem,
  getSceneryStudioSnapshot,
  type ScenerySupabaseClient,
} from "@/lib/scenery/server";
import {
  createSceneryItemSchema,
  sceneryFilterSchema,
} from "@/lib/scenery/validation";

export async function GET(request: Request) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { searchParams } = new URL(request.url);
  const parsedFilters = sceneryFilterSchema.safeParse({
    itemKind: searchParams.get("itemKind") ?? undefined,
    category: searchParams.get("category") ?? undefined,
    lifecycleStatus: searchParams.get("lifecycleStatus") ?? undefined,
    displayStatus: searchParams.get("displayStatus") ?? undefined,
    sectionKey: searchParams.get("sectionKey") ?? undefined,
    characterId: searchParams.get("characterId") ?? undefined,
  });

  if (!parsedFilters.success) {
    return NextResponse.json(
      {
        error: parsedFilters.error.issues[0]?.message ?? "Filtros inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const snapshot = await getSceneryStudioSnapshot(
    auth.supabase as unknown as ScenerySupabaseClient,
    parsedFilters.data,
  );

  if (snapshot.status === "error") {
    return NextResponse.json(
      {
        error: snapshot.errorMessage ?? "No fue posible consultar escenarios y utilería.",
        code: "SCENERY_QUERY_FAILED",
      },
      { status: 503, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: EDITORIAL_NO_STORE_HEADERS,
  });
}

export async function POST(request: Request) {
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

  const parsed = createSceneryItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Datos de escenario o utilería inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await createSceneryItem(
    auth.supabase as unknown as ScenerySupabaseClient,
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
    { item: result.data },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
