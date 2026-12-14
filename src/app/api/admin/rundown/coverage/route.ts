import { NextResponse } from "next/server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";
import { evaluateCoverageRequestSchema } from "@/lib/rundown/coverage";
import {
  evaluateAndRecordRundownCoverage,
  getRundownCoverageSnapshot,
} from "@/lib/rundown/coverage-server";

/**
 * Consulta el estado de cobertura de todas las secciones de la escaleta (US-013)
 * y el historial de propuestas sin relleno registradas.
 */
export async function GET() {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

  const snapshot = await getRundownCoverageSnapshot(auth.supabase);
  if (snapshot.status === "error") {
    return NextResponse.json(
      { error: snapshot.errorMessage, code: "RUNDOWN_COVERAGE_ERROR" },
      { status: 503, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: NEWS_NO_STORE_HEADERS,
  });
}

/**
 * Evalúa la cobertura por sección y registra propuestas etiquetadas (contexto, seguimiento,
 * servicio público y reducción/redistribución de tiempo) sujetas a aprobación humana.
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

  const parsed = evaluateCoverageRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Parámetros de evaluación de cobertura inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await evaluateAndRecordRundownCoverage(auth.supabase, parsed.data, {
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
    status: result.data.recordedProposals.length > 0 ? 201 : 200,
    headers: NEWS_NO_STORE_HEADERS,
  });
}
