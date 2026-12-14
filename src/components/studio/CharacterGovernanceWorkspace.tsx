"use client";

import { useActionState, useState } from "react";
import {
  DOC06_REVIEW_AREA_LABELS,
  DOC06_REVIEW_AREAS,
  INITIAL_STUDIO_ACTION_STATE,
  type CharacterCatalogItem,
  type Doc06ReviewArea,
  type StorageRuntimeStatus,
  type StudioActionState,
  type VoiceProviderConfigSummary,
} from "@/lib/studio/types";

interface CharacterGovernanceWorkspaceProps {
  character: CharacterCatalogItem;
  storageStatus: StorageRuntimeStatus;
  voiceProviders: readonly VoiceProviderConfigSummary[];
  onRecordDoc06: (
    prev: StudioActionState,
    formData: FormData,
  ) => Promise<StudioActionState>;
  onRevokeDoc06: (
    prev: StudioActionState,
    formData: FormData,
  ) => Promise<StudioActionState>;
  onActivateVersion: (
    prev: StudioActionState,
    formData: FormData,
  ) => Promise<StudioActionState>;
  onCreateVersion: (
    prev: StudioActionState,
    formData: FormData,
  ) => Promise<StudioActionState>;
  onRegisterAsset: (
    prev: StudioActionState,
    formData: FormData,
  ) => Promise<StudioActionState>;
}

function ActionFeedback({ state }: { state: StudioActionState }) {
  if (!state.message) {
    return null;
  }

  const tone =
    state.status === "success"
      ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-100"
      : "border-rose-400/35 bg-rose-500/10 text-rose-100";

  return (
    <div role="alert" className={`rounded-xl border px-4 py-3 text-xs leading-5 ${tone}`}>
      {state.message}
    </div>
  );
}

export function CharacterGovernanceWorkspace({
  character,
  storageStatus,
  voiceProviders,
  onRecordDoc06,
  onRevokeDoc06,
  onActivateVersion,
  onCreateVersion,
  onRegisterAsset,
}: CharacterGovernanceWorkspaceProps) {
  const [selectedVersionId, setSelectedVersionId] = useState<string>(
    character.activeVersion?.id ?? character.latestVersion?.id ?? "",
  );
  const [doc06State, doc06Action, doc06Pending] = useActionState(
    onRecordDoc06,
    INITIAL_STUDIO_ACTION_STATE,
  );
  const [revokeState, revokeAction, revokePending] = useActionState(
    onRevokeDoc06,
    INITIAL_STUDIO_ACTION_STATE,
  );
  const [activateState, activateAction, activatePending] = useActionState(
    onActivateVersion,
    INITIAL_STUDIO_ACTION_STATE,
  );
  const [versionState, versionAction, versionPending] = useActionState(
    onCreateVersion,
    INITIAL_STUDIO_ACTION_STATE,
  );
  const [assetState, assetAction, assetPending] = useActionState(
    onRegisterAsset,
    INITIAL_STUDIO_ACTION_STATE,
  );

  const selectedVersion =
    character.versions.find((v) => v.id === selectedVersionId) ??
    character.latestVersion ??
    null;

  const visualAssets = character.assets.filter(
    (a) => a.assetClass === "character_master_image",
  );
  const voiceAssets = character.assets.filter(
    (a) => a.assetClass === "voice_master_sample",
  );
  const modelAssets = character.assets.filter(
    (a) => a.assetClass === "character_3d_model",
  );

  return (
    <div className="space-y-8">
      {/* 1. Estado de gobernanza y selección de versión */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-amber-300/35 bg-amber-300/10 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
                {character.code}
              </span>
              {character.isOpenerCloser ? (
                <span className="rounded-lg border border-sky-300/35 bg-sky-300/10 px-2.5 py-0.5 text-xs font-medium text-sky-200">
                  Apertura, cierre y noticias trágicas
                </span>
              ) : null}
              <span
                className={
                  character.productionReady
                    ? "rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-0.5 text-xs font-medium text-emerald-200"
                    : "rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-0.5 text-xs font-medium text-rose-200"
                }
              >
                {character.productionReady
                  ? "Habilitado para producción"
                  : "Producción bloqueada (DOC-06 incompleto)"}
              </span>
            </div>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-50">
              {character.name}
            </h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">
              {character.editorialFunction}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Sección: <code className="text-slate-200">{character.sectionKey}</code> · Segmentos
              base: <code className="text-slate-200">{character.defaultSegments.join(", ")}</code>{" "}
              · Regiones:{" "}
              <code className="text-slate-200">
                {character.regionAffinity.join(", ") || "nacional"}
              </code>
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0b1220] px-4 py-3 text-right">
            <p className="text-[11px] uppercase tracking-[0.16em] text-slate-400">
              Versión activa
            </p>
            <p className="mt-1 text-base font-semibold text-amber-300">
              {character.activeVersion
                ? `v${character.activeVersion.versionNumber}`
                : "Sin versión activa"}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {character.versions.length} versión(es) registradas
            </p>
          </div>
        </div>
      </section>

      {/* 2. Matriz DOC-06 (4 áreas obligatorias por versión exacta) */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
              US-015 · Gobernanza DOC-06
            </p>
            <h2 className="mt-1 text-xl font-semibold text-slate-100">
              Aprobaciones obligatorias de las cuatro áreas
            </h2>
          </div>

          {character.versions.length > 0 ? (
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <span>Versión evaluada:</span>
              <select
                value={selectedVersion?.id ?? ""}
                onChange={(e) => setSelectedVersionId(e.target.value)}
                className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
              >
                {character.versions.map((ver) => (
                  <option key={ver.id} value={ver.id}>
                    v{ver.versionNumber} ({ver.doc06.approvedCount}/4 DOC-06)
                    {character.activeVersionId === ver.id ? " · ACTIVA" : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <ActionFeedback state={doc06State} />
        <ActionFeedback state={revokeState} />
        <ActionFeedback state={activateState} />

        {!selectedVersion ? (
          <div className="rounded-xl border border-dashed border-white/15 p-5 text-sm text-slate-400">
            Este personaje aún no tiene versiones canónicas registradas. Primero registra al menos
            una imagen maestra (<code className="text-slate-200">character_master_image</code>) y
            crea la versión <strong>v1</strong> abajo para iniciar la gobernanza DOC-06.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b1220] p-4 text-xs">
              <div className="space-y-1">
                <p className="text-slate-200">
                  Versión <strong>v{selectedVersion.versionNumber}</strong> ·{" "}
                  <span className="text-amber-300">
                    {selectedVersion.doc06.approvedCount}/4 áreas vigentes
                  </span>
                </p>
                <p className="font-mono text-[11px] text-slate-400">
                  spec_sha256: {selectedVersion.specSha256}
                </p>
              </div>

              {selectedVersion.doc06.isComplete &&
              character.activeVersionId !== selectedVersion.id ? (
                <form action={activateAction}>
                  <input type="hidden" name="characterId" value={character.id} />
                  <input type="hidden" name="characterCode" value={character.code} />
                  <input
                    type="hidden"
                    name="characterVersionId"
                    value={selectedVersion.id}
                  />
                  <button
                    type="submit"
                    disabled={activatePending}
                    className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-60"
                  >
                    {activatePending ? "Activando…" : `Activar v${selectedVersion.versionNumber}`}
                  </button>
                </form>
              ) : null}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {DOC06_REVIEW_AREAS.map((area: Doc06ReviewArea) => {
                const areaStatus = selectedVersion.doc06.areas.find(
                  (a) => a.area === area,
                )!;
                const meta = DOC06_REVIEW_AREA_LABELS[area];

                return (
                  <article
                    key={area}
                    className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#0b1220]/90 p-4"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-100">
                          {meta.title}
                        </h3>
                        <span
                          className={
                            areaStatus.status === "approved"
                              ? "rounded-full border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200"
                              : areaStatus.status === "rejected" ||
                                  areaStatus.status === "revoked"
                                ? "rounded-full border border-rose-400/35 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-medium text-rose-200"
                                : "rounded-full border border-amber-300/30 bg-amber-300/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200"
                          }
                        >
                          {areaStatus.status === "approved"
                            ? "Aprobada vigente"
                            : areaStatus.status === "rejected"
                              ? "Rechazada"
                              : areaStatus.status === "revoked"
                                ? "Revocada"
                                : "Pendiente"}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-5 text-slate-400">
                        {meta.description}
                      </p>

                      {areaStatus.activeApproval ? (
                        <p className="mt-2 text-[11px] text-emerald-200/90">
                          Aprobada por {areaStatus.activeApproval.reviewerName ?? areaStatus.activeApproval.decidedByName} ·{" "}
                          {areaStatus.activeApproval.decidedAt.slice(0, 19).replace("T", " ")} UTC
                        </p>
                      ) : areaStatus.latestDecision?.notes ? (
                        <p className="mt-2 text-[11px] text-rose-200/90">
                          Última nota ({areaStatus.latestDecision.decision}):{" "}
                          {areaStatus.latestDecision.notes}
                        </p>
                      ) : null}
                    </div>

                    <div className="mt-4 border-t border-white/10 pt-3">
                      {areaStatus.activeApproval ? (
                        <form action={revokeAction} className="space-y-2">
                          <input type="hidden" name="characterCode" value={character.code} />
                          <input
                            type="hidden"
                            name="initialApprovalId"
                            value={areaStatus.activeApproval.id}
                          />
                          <input
                            type="text"
                            name="notes"
                            required
                            minLength={5}
                            placeholder="Motivo obligatorio para revocar esta área DOC-06…"
                            className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                          />
                          <button
                            type="submit"
                            disabled={revokePending}
                            className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-500/25 disabled:opacity-60"
                          >
                            {revokePending ? "Revocando…" : "Revocar aprobación"}
                          </button>
                        </form>
                      ) : (
                        <form action={doc06Action} className="space-y-2">
                          <input type="hidden" name="characterId" value={character.id} />
                          <input type="hidden" name="characterCode" value={character.code} />
                          <input
                            type="hidden"
                            name="characterVersionId"
                            value={selectedVersion.id}
                          />
                          <input type="hidden" name="reviewArea" value={area} />
                          <input
                            type="text"
                            name="reviewerName"
                            placeholder="Nombre del revisor (opcional)"
                            className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                          />
                          <input
                            type="text"
                            name="notes"
                            placeholder="Observaciones (obligatorio al rechazar)"
                            className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="submit"
                              name="decision"
                              value="approved"
                              disabled={doc06Pending}
                              className="rounded-lg bg-amber-300 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:opacity-60"
                            >
                              Aprobar área
                            </button>
                            <button
                              type="submit"
                              name="decision"
                              value="rejected"
                              disabled={doc06Pending}
                              className="rounded-lg border border-rose-400/35 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/15 disabled:opacity-60"
                            >
                              Rechazar
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {selectedVersion.doc06.history.length > 0 ? (
              <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4">
                <p className="text-xs font-semibold text-slate-200">
                  Historial append-only DOC-06 (v{selectedVersion.versionNumber})
                </p>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-400">
                  {selectedVersion.doc06.history.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-1.5 last:border-b-0"
                    >
                      <span>
                        <strong className="text-slate-200">{entry.reviewArea}</strong> ·{" "}
                        {entry.decision} · {entry.reviewerName ?? entry.decidedByName}
                        {entry.notes ? ` — "${entry.notes}"` : ""}
                      </span>
                      <span className="font-mono text-[11px]">
                        {entry.decidedAt.slice(0, 19).replace("T", " ")} UTC
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 3. Registro de referencias visuales, modelos 3D y muestras maestras de voz (US-016 & US-017) */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">
            US-016 y US-017 · Activos visuales, 3D y muestras de voz
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Registrar activo canónico del personaje ({storageStatus.activeProvider})
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Los originales quedan inmutables en <code className="text-slate-200">media_assets</code>{" "}
            con SHA-256 calculado en servidor y clase de retención{" "}
            <code className="text-slate-200">character_canonical</code>.
          </p>
        </div>

        <ActionFeedback state={assetState} />

        <form action={assetAction} className="grid gap-4 md:grid-cols-2">
          <input type="hidden" name="characterId" value={character.id} />
          <input type="hidden" name="characterCode" value={character.code} />
          <input type="hidden" name="sectionKey" value={character.sectionKey} />

          <label className="space-y-1 text-xs text-slate-300">
            <span>Clase de activo</span>
            <select
              name="assetClass"
              defaultValue="character_master_image"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="character_master_image">
                Referencia visual maestra (character_master_image)
              </option>
              <option value="voice_master_sample">
                Muestra maestra de voz (voice_master_sample)
              </option>
              <option value="character_3d_model">
                Modelo 3D canónico (character_3d_model)
              </option>
              <option value="original_source">
                Fuente original de diseño (original_source)
              </option>
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Archivo local (PNG/WEBP/WAV/MP3/GLB)</span>
            <input
              type="file"
              name="file"
              required
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-200"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Etiquetas separadas por coma</span>
            <input
              type="text"
              name="manualTags"
              placeholder="frente, estudio, neutro, v1"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Duración en ms (solo para muestras de voz)</span>
            <input
              type="number"
              name="durationMs"
              min={1000}
              max={600000}
              placeholder="15000"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={assetPending}
              className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:opacity-60"
            >
              {assetPending ? "Calculando SHA-256 y registrando…" : "Registrar activo canónico"}
            </button>
          </div>
        </form>

        <div className="grid gap-3 pt-2 md:grid-cols-3">
          <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4">
            <p className="text-xs font-semibold text-slate-200">
              Referencias visuales ({visualAssets.length})
            </p>
            <ul className="mt-2 space-y-1.5 text-[11px] text-slate-400">
              {visualAssets.map((a) => (
                <li key={a.id} className="truncate font-mono">
                  {a.storageKey} · {a.sha256.slice(0, 10)}…
                </li>
              ))}
              {visualAssets.length === 0 ? <li>Sin referencias visuales aún.</li> : null}
            </ul>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4">
            <p className="text-xs font-semibold text-slate-200">
              Muestras de voz ({voiceAssets.length})
            </p>
            <ul className="mt-2 space-y-1.5 text-[11px] text-slate-400">
              {voiceAssets.map((a) => (
                <li key={a.id} className="truncate font-mono">
                  {a.storageKey} · {a.durationMs ? `${a.durationMs}ms` : "s/d"}
                </li>
              ))}
              {voiceAssets.length === 0 ? <li>Sin muestras de voz aún.</li> : null}
            </ul>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4">
            <p className="text-xs font-semibold text-slate-200">
              Modelos 3D ({modelAssets.length})
            </p>
            <ul className="mt-2 space-y-1.5 text-[11px] text-slate-400">
              {modelAssets.map((a) => (
                <li key={a.id} className="truncate font-mono">
                  {a.storageKey} · {a.sha256.slice(0, 10)}…
                </li>
              ))}
              {modelAssets.length === 0 ? <li>Sin modelos 3D registrados.</li> : null}
            </ul>
          </div>
        </div>
      </section>

      {/* 4. Crear nueva versión inmutable + perfil de voz (US-015 & US-017) */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
            US-015 y US-017 · Nueva versión inmutable y perfil vocal
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Crear versión v{(character.latestVersion?.versionNumber ?? 0) + 1}
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Toda nueva versión nace en <code className="text-slate-200">awaiting_approval</code>{" "}
            sin heredar aprobaciones previas. Los parámetros de voz son estrictamente no secretos.
          </p>
        </div>

        <ActionFeedback state={versionState} />

        <form action={versionAction} className="grid gap-4 md:grid-cols-2">
          <input type="hidden" name="characterId" value={character.id} />
          <input type="hidden" name="characterCode" value={character.code} />
          <input
            type="hidden"
            name="parentVersionId"
            value={character.latestVersion?.id ?? ""}
          />

          <label className="space-y-1 text-xs text-slate-300">
            <span>Referencia visual maestra (obligatoria)</span>
            <select
              name="visualRefAssetId"
              required
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Selecciona una imagen maestra…</option>
              {visualAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.storageKey} ({a.sha256.slice(0, 10)}…)
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Muestra maestra de voz (US-017, opcional)</span>
            <select
              name="voiceRefAssetId"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Sin muestra de voz todavía</option>
              {voiceAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.storageKey} ({a.sha256.slice(0, 10)}…)
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Modelo 3D (opcional)</span>
            <select
              name="model3dAssetId"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Sin modelo 3D</option>
              {modelAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.storageKey}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs text-slate-300">
              <span>Color primario (#RRGGBB)</span>
              <input
                type="text"
                name="primaryColorHex"
                defaultValue="#E6A23C"
                required
                className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-xs text-slate-100"
              />
            </label>
            <label className="space-y-1 text-xs text-slate-300">
              <span>Color secundario (#RRGGBB)</span>
              <input
                type="text"
                name="secondaryColorHex"
                defaultValue="#0B1220"
                required
                className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-xs text-slate-100"
              />
            </label>
          </div>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Vestuario y rasgos canónicos</span>
            <input
              type="text"
              name="wardrobeSummary"
              required
              placeholder="Saco editorial oscuro, micrófono solapa, mirada firme"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Registro narrativo y límites editoriales</span>
            <input
              type="text"
              name="narrativeRegister"
              required
              placeholder="Periodístico sobrio, claro, sin sensacionalismo"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Acento / variante regional (voz)</span>
            <input
              type="text"
              name="voiceAccent"
              required
              defaultValue="Español de México (centro)"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Timbre vocal</span>
            <input
              type="text"
              name="voiceTimbre"
              required
              placeholder="Cálido, articulado, dicción noticiosa"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300 md:col-span-2">
            <span>Lineamientos de tono de voz (sin secretos)</span>
            <input
              type="text"
              name="voiceToneGuidelines"
              required
              placeholder="Mantener serenidad en notas sensibles y claridad en cierres de sección."
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300 md:col-span-2">
            <span>Motivo del cambio (change_reason)</span>
            <input
              type="text"
              name="changeReason"
              required
              minLength={5}
              placeholder="Definición inicial v1 para evaluación DOC-06."
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-2">
            <p className="text-[11px] text-slate-400">
              Proveedores de voz configurados en servidor:{" "}
              {voiceProviders.length > 0
                ? voiceProviders.map((p) => `${p.displayName} (${p.integrationStage})`).join(", ")
                : "Ninguno activo (contrato determinista sin costo externo)."}
            </p>
            <button
              type="submit"
              disabled={versionPending || visualAssets.length === 0}
              className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {versionPending ? "Creando versión…" : "Crear versión inmutable"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
