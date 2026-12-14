import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import { toHumanDossierActor } from "@/lib/dossier/server";
import { updateMonitorPolicySchema } from "@/lib/dossier/updates";
import {
  createUpdateMonitorPolicyVersion,
  listUpdateMonitorPolicies,
} from "@/lib/dossier/updates-server";

export async function GET(request: Request) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const result = await listUpdateMonitorPolicies(auth.supabase);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.message, code: result.code },
      { status: result.statusCode, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: DOSSIER_NO_STORE_HEADERS,
  });
}

export async function POST(request: Request) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const parsed = updateMonitorPolicySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Configuración de umbral inválida.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const actor = toHumanDossierActor(auth.session);
  const result = await createUpdateMonitorPolicyVersion(
    auth.supabase,
    actor,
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
