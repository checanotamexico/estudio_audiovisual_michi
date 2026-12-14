import type { Metadata } from "next";
import Link from "next/link";
import { updateMediaAssetMetadataAction } from "@/app/admin/personajes/actions";
import { MediaAssetLibrary } from "@/components/studio/MediaAssetLibrary";
import { StorageStatusBanner } from "@/components/studio/StorageStatusBanner";
import { ADMIN_ASSETS_PATH, ADMIN_CHARACTERS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getMediaAssetLibrarySnapshot,
  type StudioSupabaseClient,
} from "@/lib/studio/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Biblioteca de activos · Estudio Audiovisual Michinoticiero",
  description:
    "Referencias visuales maestras, modelos 3D, muestras de voz y originales inmutables con trazabilidad SHA-256.",
};

export default async function AdminAssetsPage() {
  await requireAdminSession({ nextPath: ADMIN_ASSETS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as StudioSupabaseClient;
  const snapshot = await getMediaAssetLibrarySnapshot(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-sky-300">
            US-016 y US-017 · Biblioteca audiovisual
          </p>
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
            Activos, referencias visuales y muestras de voz
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">
            Consulta el inventario inmutable de activos registrados en{" "}
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-amber-200">
              media_assets
            </code>{" "}
            y actualiza únicamente sus metadatos permitidos (sección, etiquetas y reutilización).
          </p>
        </div>

        <Link
          href={ADMIN_CHARACTERS_PATH}
          className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200"
        >
          Ir a personajes (CAT-01 a CAT-08) →
        </Link>
      </section>

      <StorageStatusBanner storageStatus={snapshot.storageStatus} />

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          {snapshot.errorMessage ?? "No fue posible cargar la biblioteca de activos."}
        </div>
      ) : (
        <MediaAssetLibrary
          snapshot={snapshot}
          onUpdateMetadata={updateMediaAssetMetadataAction}
        />
      )}
    </main>
  );
}
