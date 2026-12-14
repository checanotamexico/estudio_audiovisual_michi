import { NextResponse } from "next/server";
import { evaluateNewsRequestSchema } from "@/lib/news/evaluation";
import { evaluateNewsItems } from "@/lib/news/evaluation-server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";

/**
 * Ejecuta la evaluación editorial en 7 dimensiones (US-011) para una noticia específica
 * o para todas las noticias pendientes/desactualizadas. Nunca aprueba ni publica noticias.
 */
export async function POST(request: Request) {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

  let body: unknown = {};
  try {
    const raw = await request.text();
    body = raw.trim().length > 0 ? JSON.parse(raw) : {};
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const parsed = evaluateNewsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Parámetros de evaluación inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await evaluateNewsItems(auth.supabase, parsed.data, {
    actorType: "admin",
    adminProfileId: auth.session.profile.id,
  });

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
