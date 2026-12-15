import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  getEditionScriptHandoffByCode,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";

/**
 * GET /api/admin/editions/[code]/handoff (US-020 / RF-20-14).
 *
 * Construye y valida el contrato `EditionScriptHandoffV1` a partir de un único
 * snapshot MVCC consistente (`get_edition_handoff_consistent_snapshot`).
 * No crea filas en tablas de US-021/US-022 ni dispara producción (HAND-20-09).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { code } = await context.params;
  const result = await getEditionScriptHandoffByCode(
    auth.supabase as unknown as ScriptsSupabaseClient,
    code,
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
