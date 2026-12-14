import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  activateCharacterVersionAction,
  createCharacterVersionAction,
  recordDoc06DecisionAction,
  registerStudioAssetAction,
  revokeDoc06ApprovalAction,
} from "@/app/admin/personajes/actions";
import { CharacterGovernanceWorkspace } from "@/components/studio/CharacterGovernanceWorkspace";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import { ADMIN_CHARACTERS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getCharacterDetailByCode,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ficha de personaje · Estudio Audiovisual Michinoticiero",
  description:
    "Gobernanza DOC-06, versiones inmutables, referencias visuales y perfil vocal del personaje.",
};

export default async function AdminCharacterDetailPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  await requireAdminSession({
    nextPath: `${ADMIN_CHARACTERS_PATH}/${encodeURIComponent(code)}`,
  });

  const supabase =
    (await createSupabaseServerClient()) as unknown as StudioSupabaseClient;
  const { snapshot, character } = await getCharacterDetailByCode(supabase, code);

  if (snapshot.status === "ready" && !character) {
    notFound();
  }

  return (
    <main className="space-y-6 pb-10">
      <div className="flex items-center justify-between">
        <Link
          href={ADMIN_CHARACTERS_PATH}
          className="text-xs font-medium text-slate-300 transition hover:text-amber-200"
        >
          ← Volver al catálogo de los 8 personajes
        </Link>
      </div>

      <StorageStatusBanner storageStatus={snapshot.storageStatus} />

      {snapshot.status === "error" || !character ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          {snapshot.errorMessage ?? "No fue posible cargar la ficha del personaje."}
        </div>
      ) : (
        <CharacterGovernanceWorkspace
          character={character}
          storageStatus={snapshot.storageStatus}
          voiceProviders={snapshot.voiceProviders}
          onRecordDoc06={recordDoc06DecisionAction}
          onRevokeDoc06={revokeDoc06ApprovalAction}
          onActivateVersion={activateCharacterVersionAction}
          onCreateVersion={createCharacterVersionAction}
          onRegisterAsset={registerStudioAssetAction}
        />
      )}
    </main>
  );
}
