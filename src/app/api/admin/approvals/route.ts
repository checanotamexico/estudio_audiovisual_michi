import { NextResponse } from "next/server";
import {
  EDITORIAL_NO_STORE_HEADERS,
  requireEditorialAdminApiContext,
} from "@/lib/editorial/http";
import { getApprovalDashboardSnapshot } from "@/lib/editorial/server";

/**
 * Consulta la cola de entregables pendientes, historial de aprobaciones y bitácora editorial.
 */
export async function GET(request: Request) {
  const auth = await requireEditorialAdminApiContext(request);
  if (!auth.ok) {
    return auth.response;
  }

  const snapshot = await getApprovalDashboardSnapshot(auth.supabase);
  if (snapshot.status === "error") {
    return NextResponse.json(
      {
        error: snapshot.errorMessage ?? "No fue posible consultar los entregables pendientes.",
        code: "EDITORIAL_QUERY_FAILED",
      },
      { status: 503, headers: EDITORIAL_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(snapshot, {
    status: 200,
    headers: EDITORIAL_NO_STORE_HEADERS,
  });
}
