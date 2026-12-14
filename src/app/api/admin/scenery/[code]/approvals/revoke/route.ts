import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { toHumanAdminActor } from "@/lib/editorial/server";
import {
  executeSceneryApprovalRevocation,
  resolveSceneryItemByCode,
  type ScenerySupabaseClient,
} from "@/lib/scenery/server";
import { revokeSceneryApprovalSchema } from "@/lib/scenery/validation";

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

  const parsed = revokeSceneryApprovalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Motivo de revocación inválido.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await executeSceneryApprovalRevocation(
    supabase,
    toHumanAdminActor(auth.session),
    parsed.data,
    { expectedSceneryItemId: itemRes.data.id },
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
