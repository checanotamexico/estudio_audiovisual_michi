import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  executeDoc06Revocation,
  resolveCharacterIdByCode,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import { revokeDoc06ApprovalSchema } from "@/lib/studio/validation";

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
  const supabase = auth.supabase as unknown as StudioSupabaseClient;
  const charRes = await resolveCharacterIdByCode(supabase, code);
  if (!charRes.ok) {
    return NextResponse.json(
      { error: charRes.message, code: charRes.code },
      { status: charRes.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const parsed = revokeDoc06ApprovalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Motivo de revocación DOC-06 inválido.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await executeDoc06Revocation(
    supabase,
    toHumanAdminActor(auth.session),
    parsed.data,
    { expectedCharacterId: charRes.data.id },
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code, details: result.details },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { revocation: result.data },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
