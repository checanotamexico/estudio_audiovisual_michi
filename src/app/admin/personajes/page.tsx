import type { Metadata } from "next";
import Link from "next/link";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import { ADMIN_ASSETS_PATH, ADMIN_CHARACTERS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getCharacterStudioSnapshot,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Personajes y gobernanza DOC-06 · Estudio Audiovisual Michinoticiero",
  description:
    "Catálogo oficial de los ocho personajes (CAT-01 a CAT-08), versiones inmutables, referencias visuales, voces y gobernanza DOC-06.",
};

export default async function AdminCharactersPage() {
  await requireAdminSession({ nextPath: ADMIN_CHARACTERS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as StudioSupabaseClient;
  const snapshot = await getCharacterStudioSnapshot(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-amber-300">
            Fase 3 · Bloque 1 (US-015, US-016 y US-017)
          </p>
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
            Estudio de personajes y gobernanza DOC-06
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">
            Gestiona las ocho identidades oficiales de El Michinoticiero, sus versiones inmutables,
            referencias maestras visuales/3D, perfiles de voz y las cuatro aprobaciones obligatorias
            DOC-06 por versión exacta.
          </p>
        </div>

        <Link
          href={ADMIN_ASSETS_PATH}
          className="rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-amber-300/40 hover:text-amber-200"
        >
          Ver biblioteca de activos →
        </Link>
      </section>

      <StorageStatusBanner storageStatus={snapshot.storageStatus} />

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          {snapshot.errorMessage ?? "No fue posible cargar el catálogo de personajes."}
        </div>
      ) : (
        <>
          <section
            aria-label="Resumen de gobernanza de personajes"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
                Personajes oficiales
              </p>
              <p className="mt-2 text-2xl font-semibold text-slate-100">
                {snapshot.summary.totalOfficial} / 8
              </p>
              <p className="mt-1 text-xs text-slate-400">CAT-01 a CAT-08</p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
                DOC-06 completos
              </p>
              <p className="mt-2 text-2xl font-semibold text-amber-300">
                {snapshot.summary.governanceCompleteCount} / 8
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {snapshot.summary.productionReadyCount} habilitados en producción
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
                Versiones y activos visuales
              </p>
              <p className="mt-2 text-2xl font-semibold text-slate-100">
                {snapshot.summary.totalVersions} v · {snapshot.summary.totalVisualAssets} img
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {snapshot.summary.total3dAssets} modelos 3D registrados
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
              <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
                Muestras maestras de voz
              </p>
              <p className="mt-2 text-2xl font-semibold text-sky-300">
                {snapshot.summary.totalVoiceAssets}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {snapshot.voiceProviders.length} proveedor(es) registrados en servidor
              </p>
            </div>
          </section>

          <section aria-label="Catálogo oficial" className="grid gap-4 md:grid-cols-2">
            {snapshot.characters.map((char) => {
              const doc06Count =
                char.activeVersion?.doc06.approvedCount ??
                char.latestVersion?.doc06.approvedCount ??
                0;

              return (
                <article
                  key={char.id}
                  className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.04] p-6"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg border border-amber-300/35 bg-amber-300/10 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
                          {char.code}
                        </span>
                        {char.isOpenerCloser ? (
                          <span className="rounded-lg border border-sky-300/30 bg-sky-300/10 px-2 py-0.5 text-[11px] text-sky-200">
                            Apertura/Cierre · Trágicas
                          </span>
                        ) : null}
                      </div>

                      <span
                        className={
                          char.productionReady
                            ? "rounded-full border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200"
                            : "rounded-full border border-rose-400/35 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-200"
                        }
                      >
                        {char.productionReady ? "Listo" : "Bloqueado"} · {doc06Count}/4 DOC-06
                      </span>
                    </div>

                    <h2 className="mt-3 text-xl font-semibold text-slate-100">
                      {char.name}
                    </h2>
                    <p className="mt-1.5 text-sm leading-6 text-slate-400">
                      {char.editorialFunction}
                    </p>

                    <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-slate-300">
                      <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                        Versiones: {char.versions.length}
                      </span>
                      <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                        Visuales: {char.visualAssetCount}
                      </span>
                      <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                        Voces: {char.voiceAssetCount}
                      </span>
                      <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                        3D: {char.model3dAssetCount}
                      </span>
                    </div>
                  </div>

                  <div className="mt-5 border-t border-white/10 pt-4">
                    <Link
                      href={`${ADMIN_CHARACTERS_PATH}/${char.code}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200"
                    >
                      Gestionar ficha, DOC-06 y activos
                      <span aria-hidden="true">→</span>
                    </Link>
                  </div>
                </article>
              );
            })}
          </section>
        </>
      )}
    </main>
  );
}
