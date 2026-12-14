import { NextResponse } from "next/server";
import { updateEvaluationWeightsSchema } from "@/lib/news/evaluation";
import {
  createEvaluationWeightsVersion,
  listEvaluationWeightConfigs,
} from "@/lib/news/evaluation-server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";

/**
 * Consulta la versión activa de pesos editoriales y el historial inmutable (US-011).
 */
export async function GET() {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

  const result = await listEvaluationWeightConfigs(auth.supabase);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: NEWS_NO_STORE_HEADERS,
  });
}

/**
 * Crea una nueva versión inmutable de pesos de evaluación editorial (solo admin humano activo).
 */
export async function POST(request: Request) {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const parsed = updateEvaluationWeightsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Configuración de pesos inválida.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await createEvaluationWeightsVersion(
    auth.supabase,
    auth.session.profile.id,
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 201,
    headers: NEWS_NO_STORE_HEADERS,
  });
}
