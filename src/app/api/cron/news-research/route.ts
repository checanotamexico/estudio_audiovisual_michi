import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { NEWS_NO_STORE_HEADERS } from "@/lib/news/http";
import { triggerResearchRunSchema } from "@/lib/news/schema";
import { executeScheduledNewsResearchRun } from "@/lib/news/worker";

function isValidCronSecret(request: Request, expectedSecret: string): boolean {
  const bearer = request.headers.get("authorization");
  const headerSecret =
    request.headers.get("x-cron-secret") ??
    (bearer?.startsWith("Bearer ") ? bearer.slice("Bearer ".length).trim() : null);

  if (!headerSecret) return false;
  const a = Buffer.from(headerSecret, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Endpoint programado (FR-33) para captura automatizada de noticias mediante scheduler/cron.
 * Autenticado exclusivamente por CRON_SECRET; opera como worker sin capacidad de aprobar ni publicar.
 */
export async function POST(request: Request) {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      {
        error: "Scheduler de captura no configurado (CRON_SECRET ausente).",
        code: "CRON_NOT_CONFIGURED",
      },
      { status: 503, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  if (!isValidCronSecret(request, expectedSecret)) {
    return NextResponse.json(
      { error: "Credencial de scheduler inválida.", code: "UNAUTHORIZED_CRON" },
      { status: 401, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  let body: unknown = {};
  try {
    const raw = await request.text();
    if (raw.trim().length > 0) {
      body = JSON.parse(raw);
    }
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const parsed = triggerResearchRunSchema.safeParse({
    ...(typeof body === "object" && body !== null ? body : {}),
    triggerMode: "scheduled",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Parámetros de captura programada inválidos.", code: "VALIDATION_ERROR" },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await executeScheduledNewsResearchRun(parsed.data);

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { run: result.data },
    { status: 201, headers: NEWS_NO_STORE_HEADERS },
  );
}
