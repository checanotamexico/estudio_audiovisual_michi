import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  type StudioSupabaseClient,
  updateStudioMediaAssetMetadata,
} from "@/lib/studio/server";
import { updateMediaAssetMetadataSchema } from "@/lib/studio/validation";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Actualiza exclusivamente los metadatos editables permitidos por US-006 (`section_key`,
 * `manual_tags`, `is_reusable`), preservando la inmutabilidad de `storage_*`, `sha256` e `is_original`.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: "Identificador de activo inválido.", code: "INVALID_UUID" },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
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

  const parsed = updateMediaAssetMetadataSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Metadatos de activo inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await updateStudioMediaAssetMetadata(
    auth.supabase as unknown as StudioSupabaseClient,
    toHumanAdminActor(auth.session),
    id,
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
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
