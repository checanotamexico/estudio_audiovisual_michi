import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import { toHumanDossierActor } from "@/lib/dossier/server";
import { monitorUpdateRequestSchema } from "@/lib/dossier/updates";
import { monitorDossierForUpdates } from "@/lib/dossier/updates-server";

/**
 * Analiza una actualización entrante sobre un expediente (US-014) y crea una PropuestaCorreccion
 * o la descarta si está por debajo del umbral de relevancia. Nunca la aplica automáticamente.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const parsed = monitorUpdateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Datos de actualización inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const actor = toHumanDossierActor(auth.session);
  const result = await monitorDossierForUpdates(
    auth.supabase,
    actor,
    id,
    parsed.data,
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 201,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}
