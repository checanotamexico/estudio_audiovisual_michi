import { NextResponse } from "next/server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";
import { createNewsSourceSchema } from "@/lib/news/schema";
import { createNewsSource } from "@/lib/news/server";

/**
 * Registra una fuente de noticias configurable (RSS, API o sitio web permitido).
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

  const parsed = createNewsSourceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Datos de fuente inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await createNewsSource(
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

  return NextResponse.json(
    { source: result.data },
    { status: 201, headers: NEWS_NO_STORE_HEADERS },
  );
}
