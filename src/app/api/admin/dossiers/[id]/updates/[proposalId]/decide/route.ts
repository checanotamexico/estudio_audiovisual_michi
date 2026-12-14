import { NextResponse } from "next/server";
import {
  DOSSIER_NO_STORE_HEADERS,
  requireDossierAdminApiContext,
} from "@/lib/dossier/http";
import { toHumanDossierActor } from "@/lib/dossier/server";
import { decideUpdateProposalSchema } from "@/lib/dossier/updates";
import { decideUpdateProposal } from "@/lib/dossier/updates-server";

/**
 * Aprueba (generando nueva versión del expediente) o rechaza una propuesta de corrección (US-014).
 * Exclusivo para el administrador humano activo; nunca republica automáticamente.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; proposalId: string }> },
) {
  const auth = await requireDossierAdminApiContext(request);
  if (!auth.ok) return auth.response;

  const { id, proposalId } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Cuerpo JSON inválido.", code: "INVALID_JSON" },
      { status: 400, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const parsed = decideUpdateProposalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Datos de decisión editorial inválidos.",
        code: "VALIDATION_ERROR",
      },
      { status: 422, headers: DOSSIER_NO_STORE_HEADERS },
    );
  }

  const actor = toHumanDossierActor(auth.session);
  const result = await decideUpdateProposal(
    auth.supabase,
    actor,
    id,
    proposalId,
    parsed.data,
  );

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
