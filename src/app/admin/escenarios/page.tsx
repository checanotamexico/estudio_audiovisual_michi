import type { Metadata } from "next";
import Link from "next/link";
import { createSceneryItemAction } from "@/app/admin/escenarios/actions";
import { SceneryCatalogWorkspace } from "@/components/studio/SceneryCatalogWorkspace";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import {
  ADMIN_ASSETS_PATH,
  ADMIN_CHARACTERS_PATH,
  ADMIN_SCENERY_PATH,
} from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getSceneryStudioSnapshot,
  type ScenerySupabaseClient,
} from "@/lib/scenery/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Escenarios y utilería · Estudio Audiovisual Michinoticiero",
  description:
    "Gestión gobernada de escenarios interiores/exteriores, sets de televisión, ambientes regionales, mobiliario y utilería audiovisual (US-018).",
};

export default async function AdminSceneryPage() {
  await requireAdminSession({ nextPath: ADMIN_SCENERY_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as ScenerySupabaseClient;
  const snapshot = await getSceneryStudioSnapshot(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-teal-300">
            Fase 3 · US-018 — Entornos, sets y utilería
          </p>
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
            Escenarios, ambientes y utilería audiovisual
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">
            Administra escenarios interiores/exteriores, sets de televisión, ambientes regionales y
            utilería con versiones inmutables, referencias en{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-amber-200">
              media_assets
            </code>{" "}
            y aprobación humana vía{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-amber-200">
              editorial_approvals
            </code>
            .
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href={ADMIN_CHARACTERS_PATH}
            className="rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-emerald-300/40 hover:text-emerald-200"
          >
            Personajes (DOC-06)
          </Link>
          <Link
            href={ADMIN_ASSETS_PATH}
            className="rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-amber-300/40 hover:text-amber-200"
          >
            Biblioteca de activos →
          </Link>
        </div>
      </section>

      <StorageStatusBanner storageStatus={snapshot.storageStatus} />

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          {snapshot.errorMessage ?? "No fue posible cargar el catálogo de escenarios y utilería."}
        </div>
      ) : (
        <SceneryCatalogWorkspace
          snapshot={snapshot}
          onCreateItem={createSceneryItemAction}
        />
      )}
    </main>
  );
}
