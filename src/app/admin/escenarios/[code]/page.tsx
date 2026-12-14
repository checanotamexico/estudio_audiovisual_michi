import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  activateSceneryVersionAction,
  createSceneryLinkAction,
  createSceneryVersionAction,
  deleteSceneryLinkAction,
  recordSceneryDecisionAction,
  registerSceneryMediaAssetAction,
  revokeSceneryApprovalAction,
  updateSceneryItemMetadataAction,
} from "@/app/admin/escenarios/actions";
import { SceneryDetailWorkspace } from "@/components/studio/SceneryDetailWorkspace";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import { ADMIN_SCENERY_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getSceneryItemDetailByCode,
  type ScenerySupabaseClient,
} from "@/lib/scenery/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Detalle de escenario / utilería · Estudio Audiovisual Michinoticiero",
  description:
    "Versionado inmutable, referencias visuales/3D, aprobaciones humanas y asociaciones con personajes y secciones (US-018).",
};

export default async function AdminSceneryDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  await requireAdminSession({
    nextPath: `${ADMIN_SCENERY_PATH}/${encodeURIComponent(code)}`,
  });

  const supabase =
    (await createSupabaseServerClient()) as unknown as ScenerySupabaseClient;
  const { snapshot, item } = await getSceneryItemDetailByCode(supabase, code);

  if (snapshot.status === "ready" && !item) {
    notFound();
  }

  return (
    <main className="space-y-6 pb-10">
      <div className="flex items-center justify-between">
        <Link
          href={ADMIN_SCENERY_PATH}
          className="text-xs font-medium text-slate-300 transition hover:text-teal-200"
        >
          ← Volver al catálogo de escenarios y utilería
        </Link>
      </div>

      <StorageStatusBanner storageStatus={snapshot.storageStatus} />

      {snapshot.status === "error" || !item ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          {snapshot.errorMessage ?? "No fue posible cargar la ficha del elemento."}
        </div>
      ) : (
        <SceneryDetailWorkspace
          item={item}
          snapshot={snapshot}
          onUpdateMetadata={updateSceneryItemMetadataAction}
          onRegisterMedia={registerSceneryMediaAssetAction}
          onCreateVersion={createSceneryVersionAction}
          onRecordDecision={recordSceneryDecisionAction}
          onRevokeApproval={revokeSceneryApprovalAction}
          onActivateVersion={activateSceneryVersionAction}
          onCreateLink={createSceneryLinkAction}
          onDeleteLink={deleteSceneryLinkAction}
        />
      )}
    </main>
  );
}
