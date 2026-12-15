import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  createRundownSegmentViaRpc,
  getEditionWorkspaceByCode,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";
import { createRundownSegmentRequestSchema } from "@/lib/scripts/validation";

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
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

  const parsed = createRundownSegmentRequestSchema.safeParse(body);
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

  const { code } = await context.params;
  const supabase = auth.supabase as unknown as ScriptsSupabaseClient;
  const ws = await getEditionWorkspaceByCode(supabase, code);
  if (!ws.ok) {
    return NextResponse.json(
      { error: ws.message, code: ws.code },
      { status: ws.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await createRundownSegmentViaRpc(
    supabase,
    ws.data.edition.id,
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
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
