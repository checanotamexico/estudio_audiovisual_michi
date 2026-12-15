import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  getEditionWorkspaceByCode,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { code } = await context.params;
  const result = await getEditionWorkspaceByCode(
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
