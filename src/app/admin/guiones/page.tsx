import type { Metadata } from "next";
import { EditionsCatalogWorkspace } from "@/components/scripts/EditionsCatalogWorkspace";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import { ADMIN_SCRIPTS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getEditionWorkspaceCatalogs,
  listEditions,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";
import { createMediaStorageAdapter } from "@/lib/storage/local-adapter";
import { buildStorageRuntimeStatus } from "@/lib/studio/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Guiones y rundown editorial · Estudio Audiovisual Michinoticiero",
  description:
    "Ediciones regulares de 900 s y especiales, escaleta atómica, guiones estructurados ScriptBodyV1 y contrato EditionScriptHandoffV1 (US-020).",
};

export default async function AdminScriptsPage() {
  await requireAdminSession({ nextPath: ADMIN_SCRIPTS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as ScriptsSupabaseClient;

  const [editionsResult, catalogsResult] = await Promise.all([
    listEditions(supabase),
    getEditionWorkspaceCatalogs(supabase),
  ]);

  const storageStatus = buildStorageRuntimeStatus(createMediaStorageAdapter());

  return (
    <main className="space-y-6 pb-10">
      <StorageStatusBanner storageStatus={storageStatus} />

      <EditionsCatalogWorkspace
        initialEditions={editionsResult.ok ? editionsResult.data : []}
        characters={catalogsResult.ok ? catalogsResult.data.characters : []}
        loadError={editionsResult.ok ? null : editionsResult.message}
      />
    </main>
  );
}
