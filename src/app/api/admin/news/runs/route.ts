import { NextResponse } from "next/server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";
import { triggerResearchRunSchema } from "@/lib/news/schema";
import { executeNewsResearchRun } from "@/lib/news/server";

/**
 * Ejecuta una corrida de recopilación bajo demanda o reanuda un job pausado/fallido.
 */
export async function POST(request: Request) {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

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

  const parsed = triggerResearchRunSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Parámetros de corrida inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const result = await executeNewsResearchRun(auth.supabase, parsed.data, {
    actorType: "admin",
    adminProfileId: auth.session.profile.id,
  });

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
