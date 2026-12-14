import { NextResponse } from "next/server";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";
import { newsCenterFilterSchema } from "@/lib/news/schema";
import { getNewsCenterSnapshot } from "@/lib/news/server";

/**
 * Consulta y filtra ítems recopilados en el Centro de Noticias por región, tema, medio y fecha.
 */
export async function GET(request: Request) {
  const auth = await requireNewsAdminApiContext();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const parsedFilters = newsCenterFilterSchema.safeParse({
    region: url.searchParams.get("region") || undefined,
    topic: url.searchParams.get("topic") || undefined,
    media: url.searchParams.get("media") || undefined,
    date: url.searchParams.get("date") || undefined,
    query: url.searchParams.get("query") || undefined,
    dimension: url.searchParams.get("dimension") || undefined,
    minScore: url.searchParams.get("minScore") || undefined,
    priorityBand: url.searchParams.get("priorityBand") || undefined,
    claimNature: url.searchParams.get("claimNature") || undefined,
    reliabilityFlag: url.searchParams.get("reliabilityFlag") || undefined,
    sortBy: url.searchParams.get("sortBy") || undefined,
  });

  if (!parsedFilters.success) {
    return NextResponse.json(
      {
        error: parsedFilters.error.issues[0]?.message ?? "Filtros de consulta inválidos.",
        code: "INVALID_FILTERS",
      },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const snapshot = await getNewsCenterSnapshot(auth.supabase, parsedFilters.data);
  if (snapshot.status === "error") {
    return NextResponse.json(
      { error: snapshot.errorMessage, code: "NEWS_CENTER_ERROR" },
      { status: 503, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: NEWS_NO_STORE_HEADERS,
  });
}
