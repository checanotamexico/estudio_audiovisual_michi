import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { executeEditorialCutoffRun } from "@/lib/cron/editorial-cutoff";
import { NEWS_NO_STORE_HEADERS } from "@/lib/news/http";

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
 * Endpoint programado (04:30 AM CST / `30 10 * * *`) para ejecutar el corte editorial
 * automático: avanza guiones con las notas de mayor puntaje en ausencia humana.
 * Autenticado exclusivamente mediante CRON_SECRET.
 */
export async function POST(request: Request) {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      {
        error: "Scheduler de corte editorial no configurado (CRON_SECRET ausente).",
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

  let body: { broadcastDate?: string; useGemini?: boolean } = {};
  try {
    const raw = await request.text();
    if (raw.trim().length > 0) {
      const parsed = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) {
        body = parsed as { broadcastDate?: string; useGemini?: boolean };
      }
    }
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await executeEditorialCutoffRun({
    broadcastDate:
      typeof body.broadcastDate === "string" ? body.broadcastDate : undefined,
    useGemini: typeof body.useGemini === "boolean" ? body.useGemini : true,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { cutoff: result.data },
    { status: 200, headers: NEWS_NO_STORE_HEADERS },
  );
}
