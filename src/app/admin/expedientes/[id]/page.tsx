import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  addDossierClaimAction,
  addDossierEvidenceAction,
  addDossierSourceAction,
  addDossierVerificationAction,
  createDossierCorrectionAction,
  createDossierVersionAction,
  decideDossierUpdateAction,
  monitorDossierUpdateAction,
  runDossierVerificationAction,
  saveUpdatePolicyAction,
  saveVerificationPolicyAction,
} from "@/app/admin/expedientes/actions";
import { DossierDetailWorkspace } from "@/components/dossier/DossierDetailWorkspace";
import { ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getEditorialDossierDetail,
  type DossierSupabaseClient,
} from "@/lib/dossier/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Detalle de expediente editorial · Estudio Audiovisual Michinoticiero",
};

export default async function AdminDossierDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requireAdminSession({
    nextPath: `${ADMIN_DOSSIERS_PATH}/${id}`,
  });

  const supabase =
    (await createSupabaseServerClient()) as unknown as DossierSupabaseClient;
  const snapshot = await getEditorialDossierDetail(supabase, id);

  if (snapshot.status === "not_found") {
    notFound();
  }

  return (
    <main className="pb-10">
      <DossierDetailWorkspace
        snapshot={snapshot}
        timezone={session.profile.timezone}
        onAddSource={addDossierSourceAction}
        onAddClaim={addDossierClaimAction}
        onAddEvidence={addDossierEvidenceAction}
        onAddVerification={addDossierVerificationAction}
        onRunSourceVerification={runDossierVerificationAction}
        onSaveVerificationPolicy={saveVerificationPolicyAction}
        onMonitorUpdate={monitorDossierUpdateAction}
        onDecideUpdateProposal={decideDossierUpdateAction}
        onSaveUpdatePolicy={saveUpdatePolicyAction}
        onCreateVersion={createDossierVersionAction}
        onCreateCorrection={createDossierCorrectionAction}
      />
    </main>
  );
}
