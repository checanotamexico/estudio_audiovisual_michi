import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EditionDetailWorkspace } from "@/components/scripts/EditionDetailWorkspace";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import { ADMIN_SCRIPTS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getEditionWorkspaceByCode,
  getEditionWorkspaceCatalogs,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";
import { createMediaStorageAdapter } from "@/lib/storage/local-adapter";
import { buildStorageRuntimeStatus } from "@/lib/studio/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Taller de edición y guion · Estudio Audiovisual Michinoticiero",
  description:
    "Escaleta editorial de 900 s vía RPCs, editor estructurado ScriptBodyV1, historial inmutable y validación EditionScriptHandoffV1 (US-020).",
};

export default async function AdminScriptEditionDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  await requireAdminSession({
    nextPath: `${ADMIN_SCRIPTS_PATH}/${encodeURIComponent(code)}`,
  });

  const supabase =
    (await createSupabaseServerClient()) as unknown as ScriptsSupabaseClient;

  const [workspaceResult, catalogsResult] = await Promise.all([
    getEditionWorkspaceByCode(supabase, code),
    getEditionWorkspaceCatalogs(supabase),
  ]);

  if (!workspaceResult.ok && workspaceResult.statusCode === 404) {
    notFound();
  }

  const storageStatus = buildStorageRuntimeStatus(createMediaStorageAdapter());

  return (
    <main className="space-y-6 pb-10">
      <div className="flex items-center justify-between">
        <Link
          href={ADMIN_SCRIPTS_PATH}
          className="text-xs font-medium text-slate-300 transition hover:text-violet-200"
        >
          ← Volver a ediciones y guiones
        </Link>
      </div>

      <StorageStatusBanner storageStatus={storageStatus} />

      {!workspaceResult.ok ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          No fue posible cargar la edición: {workspaceResult.message}
        </div>
      ) : (
        <EditionDetailWorkspace
          workspace={workspaceResult.data}
          catalogs={
            catalogsResult.ok
              ? catalogsResult.data
              : {
                  characters: [],
                  eligibleNews: [],
                  approvedCoverageProposals: [],
                }
          }
        />
      )}
    </main>
  );
}
