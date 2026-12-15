import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  generateDeterministicDraftForEdition,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";

/**
 * POST /api/admin/editions/[code]/scripts/draft (US-020 / DEC-020-09).
 *
 * Genera un borrador determinista `ScriptBodyV1` (cost_usd = 0) hidratando
 * fuentes (con `excerpt` exacto de BD), afirmaciones y evidencias reales de los
 * expedientes asignados en el rundown. No persiste filas ni llama APIs externas.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) return auth.response;

  let changeReason: string | undefined;
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      const parsed = JSON.parse(text) as { changeReason?: unknown };
      if (typeof parsed.changeReason === "string") {
        changeReason = parsed.changeReason;
      }
    }
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const { code } = await context.params;
  const result = await generateDeterministicDraftForEdition(
    auth.supabase as unknown as ScriptsSupabaseClient,
    code,
    { changeReason },
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { draft: result.data },
    { status: 200, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
