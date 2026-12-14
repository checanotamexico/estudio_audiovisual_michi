import { NextResponse } from "next/server";
import { z } from "zod";
import {
  NEWS_NO_STORE_HEADERS,
  requireNewsAdminApiContext,
} from "@/lib/news/http";
import { toggleNewsSourceActive } from "@/lib/news/server";

const toggleSchema = z.object({
  isActive: z.boolean(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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

  const parsed = toggleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Especifica isActive (boolean).", code: "VALIDATION_ERROR" },
      { status: 422, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  const { id } = await context.params;
  const result = await toggleNewsSourceActive(
    auth.supabase,
    auth.session.profile.id,
    id,
    parsed.data.isActive,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: NEWS_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    { source: result.data },
    { status: 200, headers: NEWS_NO_STORE_HEADERS },
  );
}
