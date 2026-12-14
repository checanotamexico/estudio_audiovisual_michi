import { NextResponse } from "next/server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";
import { updateSectionCoveragePolicySchema } from "@/lib/rundown/coverage";
import {
  createSectionCoveragePolicyVersion,
  listSectionCoveragePolicies,
} from "@/lib/rundown/coverage-server";

/**
 * Consulta la política activa de umbrales de cobertura de escaleta (US-013) y su historial.
 */
export async function GET() {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

  const result = await listSectionCoveragePolicies(auth.supabase);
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
 * Versiona los umbrales de cobertura por sección (solo administrador humano activo).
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

  const parsed = updateSectionCoveragePolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Configuración de umbral inválida.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await createSectionCoveragePolicyVersion(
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
