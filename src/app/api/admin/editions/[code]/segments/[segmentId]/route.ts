import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  deleteRundownSegmentViaRpc,
  getEditionWorkspaceByCode,
  type ScriptsSupabaseClient,
  updateRundownSegmentViaRpc,
} from "@/lib/scripts/server";
import { updateRundownSegmentRequestSchema } from "@/lib/scripts/validation";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ code: string; segmentId: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const parsed = updateRundownSegmentRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de segmento inválidos.",
        code: "VALIDATION_ERROR",
        issues: parsed.error.issues,
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const { code, segmentId } = await context.params;
  const supabase = auth.supabase as unknown as ScriptsSupabaseClient;
  const ws = await getEditionWorkspaceByCode(supabase, code);
  if (!ws.ok) {
    return NextResponse.json(
      { error: ws.message, code: ws.code },
      { status: ws.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await updateRundownSegmentViaRpc(
    supabase,
    ws.data.edition.id,
    segmentId,
    parsed.data,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { segment: result.data },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ code: string; segmentId: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { code, segmentId } = await context.params;
  const supabase = auth.supabase as unknown as ScriptsSupabaseClient;
  const ws = await getEditionWorkspaceByCode(supabase, code);
  if (!ws.ok) {
    return NextResponse.json(
      { error: ws.message, code: ws.code },
      { status: ws.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await deleteRundownSegmentViaRpc(
    supabase,
    ws.data.edition.id,
    segmentId,
  );
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: EDITORIAL_NO_STORE_HEADERS,
  });
}
