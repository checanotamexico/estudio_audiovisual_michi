import type { Metadata } from "next";
import {
  recordEditorialDecisionAction,
  revokeEditorialApprovalAction,
} from "@/app/admin/aprobaciones/actions";
import { EditorialApprovalsBoard } from "@/components/editorial/EditorialApprovalsBoard";
import { ADMIN_APPROVALS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getApprovalDashboardSnapshot,
  type EditorialSupabaseClient,
} from "@/lib/editorial/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Aprobaciones editoriales · Estudio Audiovisual Michinoticiero",
  description:
    "Revisión humana obligatoria, bloqueo por versión y hash SHA-256, y trazabilidad de aprobaciones editoriales.",
};

export default async function AdminApprovalsPage() {
  const session = await requireAdminSession({ nextPath: ADMIN_APPROVALS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as EditorialSupabaseClient;
  const snapshot = await getApprovalDashboardSnapshot(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="max-w-3xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-amber-300">
          US-008 · Gobierno editorial y bloqueo de versiones
        </p>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
          Aprobaciones editoriales
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Revisa entregables pendientes, aprueba o rechaza versiones exactas por hash SHA-256 y
          revoca autorizaciones vigentes cuando sea necesario. Todas las decisiones se registran
          exclusivamente mediante las funciones autorizadas de Supabase y quedan en la bitácora
          inmutable de auditoría.
        </p>
      </section>

      <EditorialApprovalsBoard
        snapshot={snapshot}
        timezone={session.profile.timezone}
        onRecordDecision={recordEditorialDecisionAction}
        onRevokeApproval={revokeEditorialApprovalAction}
      />
    </main>
  );
}
