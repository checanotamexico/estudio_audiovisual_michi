import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  executeEditorialDecision,
  toHumanAdminActor,
} from "@/lib/editorial/server";
import { recordEditorialDecisionSchema } from "@/lib/editorial/validation";

/**
 * Registra una aprobación, rechazo o excepción de QA vía RPC `record_editorial_decision`.
 */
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

  const parsed = recordEditorialDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de decisión editorial inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const result = await executeEditorialDecision(
    auth.supabase,
    toHumanAdminActor(auth.session),
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.message,
        code: result.code,
        details: result.details,
      },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      approval: result.data,
    },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
