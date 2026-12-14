"use client";

import { useActionState, useState } from "react";
import {
  INITIAL_STUDIO_ACTION_STATE,
  type MediaAssetLibrarySnapshot,
  type StudioActionState,
} from "@/lib/studio/types";

interface MediaAssetLibraryProps {
  snapshot: MediaAssetLibrarySnapshot;
  onUpdateMetadata: (
    prev: StudioActionState,
    formData: FormData,
  ) => Promise<StudioActionState>;
}

export function MediaAssetLibrary({
  snapshot,
  onUpdateMetadata,
}: MediaAssetLibraryProps) {
  const [classFilter, setClassFilter] = useState<string>("all");
  const [characterFilter, setCharacterFilter] = useState<string>("all");
  const [state, updateAction, isPending] = useActionState(
    onUpdateMetadata,
    INITIAL_STUDIO_ACTION_STATE,
  );

  const filteredAssets = snapshot.assets.filter((asset) => {
    if (classFilter !== "all" && asset.assetClass !== classFilter) {
      return false;
    }
    if (characterFilter !== "all" && asset.characterId !== characterFilter) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {state.message ? (
        <div
          role="alert"
          className={
            state.status === "success"
              ? "rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-4 py-3 text-xs text-emerald-100"
              : "rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100"
          }
        >
          {state.message}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span>Clase:</span>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
          >
            <option value="all">Todas ({snapshot.assets.length})</option>
            <option value="character_master_image">Imágenes maestras</option>
            <option value="voice_master_sample">Muestras de voz</option>
            <option value="voice_stem">Pistas de voz (90 días)</option>
            <option value="character_3d_model">Modelos 3D</option>
            <option value="original_source">Originales</option>
          </select>
        </label>

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span>Personaje:</span>
          <select
            value={characterFilter}
            onChange={(e) => setCharacterFilter(e.target.value)}
            className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
          >
            <option value="all">Todos</option>
            {snapshot.characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {filteredAssets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-sm text-slate-400">
          No hay activos audiovisuales registrados para el filtro seleccionado. Registra
          referencias visuales, modelos 3D o muestras de voz desde la ficha de cada personaje.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredAssets.map((asset) => (
            <article
              key={asset.id}
              className="rounded-2xl border border-white/10 bg-white/[0.04] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-lg border border-sky-300/30 bg-sky-300/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                  {asset.assetClass}
                </span>
                <span className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-slate-300">
                  {asset.retentionClass}
                </span>
              </div>

              <p className="mt-3 truncate font-mono text-xs text-slate-100">
                {asset.storageBucket}/{asset.storageKey}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {asset.characterCode
                  ? `${asset.characterCode} · ${asset.characterName}`
                  : "Activo general"}{" "}
                · {asset.mimeType} · {asset.byteSize} bytes
                {asset.durationMs ? ` · ${asset.durationMs} ms` : ""}
              </p>
              <p className="mt-1 truncate font-mono text-[11px] text-slate-500">
                sha256: {asset.sha256}
              </p>
              {asset.signedPreview &&
              asset.signedPreview.existsInLocalMemory === false ? (
                <p className="mt-1.5 rounded-lg border border-amber-300/30 bg-amber-300/10 px-2.5 py-1 text-[11px] text-amber-200">
                  Binario efímero no presente en la memoria de esta instancia (modo Opción B;
                  metadatos y SHA-256 preservados en PostgreSQL).
                </p>
              ) : null}

              <form
                action={updateAction}
                className="mt-4 space-y-2 border-t border-white/10 pt-3"
              >
                <input type="hidden" name="assetId" value={asset.id} />
                <input
                  type="hidden"
                  name="characterCode"
                  value={asset.characterCode ?? ""}
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    name="sectionKey"
                    defaultValue={asset.sectionKey ?? ""}
                    placeholder="section_key"
                    className="rounded-lg border border-white/15 bg-[#0b1220] px-2.5 py-1.5 text-xs text-slate-100"
                  />
                  <input
                    type="text"
                    name="manualTags"
                    defaultValue={asset.manualTags.join(", ")}
                    placeholder="etiquetas, separadas"
                    className="rounded-lg border border-white/15 bg-[#0b1220] px-2.5 py-1.5 text-xs text-slate-100"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <select
                      name="isReusable"
                      defaultValue={asset.isReusable ? "true" : "false"}
                      className="rounded-lg border border-white/15 bg-[#0b1220] px-2 py-1 text-xs text-slate-100"
                    >
                      <option value="true">Reutilizable: Sí</option>
                      <option value="false">Reutilizable: No</option>
                    </select>
                  </label>
                  <button
                    type="submit"
                    disabled={isPending}
                    className="rounded-lg border border-amber-300/35 bg-amber-300/10 px-3 py-1 text-xs font-medium text-amber-200 transition hover:bg-amber-300/20 disabled:opacity-60"
                  >
                    Guardar metadatos
                  </button>
                </div>
              </form>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
