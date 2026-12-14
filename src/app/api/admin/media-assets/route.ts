import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  getMediaAssetLibrarySnapshot,
  registerStudioMediaAsset,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import {
  mediaAssetFilterSchema,
  registerMediaAssetSchema,
} from "@/lib/studio/validation";

export async function GET(request: Request) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { searchParams } = new URL(request.url);
  const parsedFilters = mediaAssetFilterSchema.safeParse({
    assetClass: searchParams.get("assetClass") ?? undefined,
    characterId: searchParams.get("characterId") ?? undefined,
    retentionClass: searchParams.get("retentionClass") ?? undefined,
    onlyOriginals:
      searchParams.get("onlyOriginals") === "true" ? true : undefined,
    tag: searchParams.get("tag") ?? undefined,
  });

  if (!parsedFilters.success) {
    return NextResponse.json(
      {
        error: parsedFilters.error.issues[0]?.message ?? "Filtros de consulta inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const snapshot = await getMediaAssetLibrarySnapshot(
    auth.supabase as unknown as StudioSupabaseClient,
    parsedFilters.data,
  );

  if (snapshot.status === "error") {
    return NextResponse.json(
      {
        error: snapshot.errorMessage ?? "No fue posible consultar la biblioteca de activos.",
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

  const parsed = registerMediaAssetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de activo inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await registerStudioMediaAsset(
    auth.supabase as unknown as StudioSupabaseClient,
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
    { asset: result.data },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
