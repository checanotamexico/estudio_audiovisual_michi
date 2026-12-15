import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import {
  createValidatedScriptVersion,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";
import { uuidSchema } from "@/lib/scripts/validation";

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

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Objeto de solicitud inválido.", code: "VALIDATION_ERROR" },
      { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  const payload = body as {
    expectedParentVersionId?: unknown;
    scriptBody?: unknown;
  };
  let expectedParentVersionId: string | null = null;
  if (
    payload.expectedParentVersionId !== undefined &&
    payload.expectedParentVersionId !== null
  ) {
    const parentParsed = uuidSchema.safeParse(payload.expectedParentVersionId);
    if (!parentParsed.success) {
      return NextResponse.json(
        {
          error: "expectedParentVersionId debe ser un UUID válido o null.",
          code: "VALIDATION_ERROR",
        },
        { status: 422, headers: EDITORIAL_NO_STORE_HEADERS },
      );
    }
    expectedParentVersionId = parentParsed.data;
  }

  const { code } = await context.params;
  const result = await createValidatedScriptVersion(
    auth.supabase as unknown as ScriptsSupabaseClient,
    code,
    expectedParentVersionId,
    payload.scriptBody,
  );
  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.message,
        code: result.code,
        issues: result.issues,
      },
      { status: result.statusCode, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      scriptVersion: result.data,
      warnings: result.warnings ?? [],
    },
    { status: 201, headers: EDITORIAL_NO_STORE_HEADERS },
  );
}
