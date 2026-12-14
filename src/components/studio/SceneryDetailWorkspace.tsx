"use client";

import { useActionState, useState } from "react";
import {
  ENVIRONMENT_CATEGORIES,
  INITIAL_SCENERY_ACTION_STATE,
  PROP_CATEGORIES,
  SCENERY_CANONICAL_SECTIONS,
  SCENERY_CATEGORY_LABELS,
  SCENERY_DISPLAY_STATUS_LABELS,
  SCENERY_ITEM_KIND_LABELS,
  type SceneryActionState,
  type SceneryItemRecord,
  type SceneryStudioSnapshot,
} from "@/lib/scenery/types";

interface SceneryDetailWorkspaceProps {
  item: SceneryItemRecord;
  snapshot: SceneryStudioSnapshot;
  onUpdateMetadata: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onRegisterMedia: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onCreateVersion: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onRecordDecision: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onRevokeApproval: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onActivateVersion: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onCreateLink: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
  onDeleteLink: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
}

function ActionFeedback({ state }: { state: SceneryActionState }) {
  if (!state.message) return null;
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

export function SceneryDetailWorkspace({
  item,
  snapshot,
  onUpdateMetadata,
  onRegisterMedia,
  onCreateVersion,
  onRecordDecision,
  onRevokeApproval,
  onActivateVersion,
  onCreateLink,
  onDeleteLink,
}: SceneryDetailWorkspaceProps) {
  const [selectedVersionId, setSelectedVersionId] = useState<string>(
    item.activeVersion?.id ?? item.latestVersion?.id ?? "",
  );
  const [metaState, metaAction, metaPending] = useActionState(
    onUpdateMetadata,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [mediaState, mediaAction, mediaPending] = useActionState(
    onRegisterMedia,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [verState, verAction, verPending] = useActionState(
    onCreateVersion,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [decisionState, decisionAction, decisionPending] = useActionState(
    onRecordDecision,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [revokeState, revokeAction, revokePending] = useActionState(
    onRevokeApproval,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [activateState, activateAction, activatePending] = useActionState(
    onActivateVersion,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [linkState, linkAction, linkPending] = useActionState(
    onCreateLink,
    INITIAL_SCENERY_ACTION_STATE,
  );
  const [delLinkState, delLinkAction, delLinkPending] = useActionState(
    onDeleteLink,
    INITIAL_SCENERY_ACTION_STATE,
  );

  const selectedVersion =
    item.versions.find((v) => v.id === selectedVersionId) ??
    item.latestVersion ??
    null;

  const allowedCategories =
    item.itemKind === "environment" ? ENVIRONMENT_CATEGORIES : PROP_CATEGORIES;

  const visualAssets = snapshot.availableMediaAssets.filter(
    (a) =>
      (a.assetClass === "scene_background" || a.assetClass === "original_source") &&
      a.mimeType.startsWith("image/"),
  );
  const model3dAssets = snapshot.availableMediaAssets.filter(
    (a) =>
      a.mimeType.startsWith("model/") || a.mimeType === "application/octet-stream",
  );
  const availableProps = snapshot.items.filter(
    (candidate) => candidate.itemKind === "prop" && candidate.id !== item.id,
  );

  return (
    <div className="space-y-8">
      {/* 1. Cabecera */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-teal-300/35 bg-teal-300/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-teal-200">
                {item.code}
              </span>
              <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-0.5 text-xs text-slate-300">
                {SCENERY_ITEM_KIND_LABELS[item.itemKind]} ·{" "}
                {SCENERY_CATEGORY_LABELS[item.category].title}
              </span>
              <span
                className={
                  item.displayStatus === "approved"
                    ? "rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-0.5 text-xs font-medium text-emerald-200"
                    : item.displayStatus === "rejected"
                      ? "rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-0.5 text-xs font-medium text-rose-200"
                      : item.displayStatus === "archived"
                        ? "rounded-lg border border-slate-400/30 bg-slate-500/10 px-2.5 py-0.5 text-xs font-medium text-slate-300"
                        : "rounded-lg border border-amber-300/35 bg-amber-300/10 px-2.5 py-0.5 text-xs font-medium text-amber-200"
                }
              >
                {SCENERY_DISPLAY_STATUS_LABELS[item.displayStatus]}
              </span>
            </div>

            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-50">
              {item.name}
            </h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">
              {item.description}
            </p>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0b1220] px-4 py-3 text-right">
            <p className="text-[11px] uppercase tracking-[0.16em] text-slate-400">
              Versión activa
            </p>
            <p className="mt-1 text-base font-semibold text-teal-300">
              {item.activeVersion ? `v${item.activeVersion.versionNumber}` : "Sin versión activa"}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {item.versions.length} versión(es) inmutables
            </p>
          </div>
        </div>
      </section>

      {/* 2. Gobierno editorial, aprobación y activación */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
              Gobierno editorial · editorial_approvals (ámbito scenery_version)
            </p>
            <h2 className="mt-1 text-xl font-semibold text-slate-100">
              Versiones inmutables y aprobación humana
            </h2>
          </div>

          {item.versions.length > 0 ? (
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <span>Versión inspeccionada:</span>
              <select
                value={selectedVersion?.id ?? ""}
                onChange={(e) => setSelectedVersionId(e.target.value)}
                className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
              >
                {item.versions.map((ver) => (
                  <option key={ver.id} value={ver.id}>
                    v{ver.versionNumber} ({ver.approvalGate})
                    {item.activeVersionId === ver.id ? " · ACTIVA" : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <ActionFeedback state={decisionState} />
        <ActionFeedback state={revokeState} />
        <ActionFeedback state={activateState} />

        {!selectedVersion ? (
          <div className="rounded-xl border border-dashed border-white/15 p-5 text-sm text-slate-400">
            Aún no hay versiones registradas para {item.code}. Registra una referencia visual en{" "}
            <code className="text-slate-200">media_assets</code> y crea la versión <strong>v1</strong>{" "}
            abajo.
          </div>
        ) : (
          <div className="space-y-4 rounded-xl border border-white/10 bg-[#0b1220] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <p className="text-slate-100">
                  Versión <strong>v{selectedVersion.versionNumber}</strong> · Estado editorial:{" "}
                  <strong className="text-amber-300">{selectedVersion.approvalGate}</strong>
                </p>
                <p className="font-mono text-[11px] text-slate-400">
                  spec_sha256: {selectedVersion.specSha256}
                </p>
                <p className="text-slate-400">
                  Motivo: {selectedVersion.changeReason}
                </p>
              </div>

              {selectedVersion.isEligibleForActivation &&
              item.activeVersionId !== selectedVersion.id ? (
                <form action={activateAction}>
                  <input type="hidden" name="sceneryItemId" value={item.id} />
                  <input type="hidden" name="sceneryCode" value={item.code} />
                  <input
                    type="hidden"
                    name="sceneryVersionId"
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

            {selectedVersion.activeApproval ? (
              <form
                action={revokeAction}
                className="space-y-2 border-t border-white/10 pt-3"
              >
                <input type="hidden" name="sceneryItemId" value={item.id} />
                <input type="hidden" name="sceneryCode" value={item.code} />
                <input
                  type="hidden"
                  name="approvalId"
                  value={selectedVersion.activeApproval.id}
                />
                <p className="text-xs text-emerald-200">
                  Aprobación vigente registrada por {selectedVersion.activeApproval.decidedByName} (
                  {selectedVersion.activeApproval.decidedAt.slice(0, 19).replace("T", " ")} UTC).
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    name="rationale"
                    required
                    minLength={5}
                    placeholder="Motivo obligatorio para revocar esta aprobación…"
                    className="min-w-[260px] flex-1 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={revokePending}
                    className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-500/25 disabled:opacity-60"
                  >
                    {revokePending ? "Revocando…" : "Revocar aprobación"}
                  </button>
                </div>
              </form>
            ) : selectedVersion.approvalGate === "awaiting_approval" ? (
              <form
                action={decisionAction}
                className="space-y-2 border-t border-white/10 pt-3"
              >
                <input type="hidden" name="sceneryItemId" value={item.id} />
                <input type="hidden" name="sceneryCode" value={item.code} />
                <input
                  type="hidden"
                  name="sceneryVersionId"
                  value={selectedVersion.id}
                />
                <input
                  type="hidden"
                  name="expectedVersionNumber"
                  value={String(selectedVersion.versionNumber)}
                />
                <input
                  type="hidden"
                  name="expectedSpecSha256"
                  value={selectedVersion.specSha256}
                />
                <input
                  type="text"
                  name="rationale"
                  placeholder="Observaciones editoriales (obligatorio al rechazar)…"
                  className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    name="decision"
                    value="approved"
                    disabled={decisionPending}
                    className="rounded-lg bg-amber-300 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:opacity-60"
                  >
                    Aprobar versión exacta
                  </button>
                  <button
                    type="submit"
                    name="decision"
                    value="rejected"
                    disabled={decisionPending}
                    className="rounded-lg border border-rose-400/35 px-3.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/15 disabled:opacity-60"
                  >
                    Rechazar
                  </button>
                </div>
              </form>
            ) : (
              <p className="border-t border-white/10 pt-3 text-xs text-rose-200">
                Esta versión fue rechazada y es inmutable. Crea una nueva versión abajo para
                corregirla.
              </p>
            )}

            {selectedVersion.approvalHistory.length > 0 ? (
              <div className="border-t border-white/10 pt-3">
                <p className="text-xs font-semibold text-slate-200">
                  Historial append-only de aprobaciones (v{selectedVersion.versionNumber})
                </p>
                <ul className="mt-2 space-y-1 text-xs text-slate-400">
                  {selectedVersion.approvalHistory.map((h) => (
                    <li key={h.id} className="flex flex-wrap justify-between gap-2">
                      <span>
                        <strong className="text-slate-200">{h.decision}</strong> ·{" "}
                        {h.decidedByName}
                        {h.rationale ? ` — "${h.rationale}"` : ""}
                      </span>
                      <span className="font-mono text-[11px]">
                        {h.decidedAt.slice(0, 19).replace("T", " ")} UTC
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 3. Subir referencia visual o modelo 3D (MediaStorageAdapter Opción B) */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">
            Almacenamiento desacoplado · {snapshot.storageStatus.activeProvider}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Registrar referencia visual o modelo 3D en media_assets
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Los metadatos y el hash SHA-256 se guardan en PostgreSQL; el archivo binario en{" "}
            <code className="text-slate-200">local_deterministic</code> es efímero (solo
            desarrollo/pruebas, máximo 8 MB) y no constituye almacenamiento durable productivo.
          </p>
        </div>

        <ActionFeedback state={mediaState} />

        <form action={mediaAction} className="grid gap-4 md:grid-cols-2">
          <input type="hidden" name="sceneryItemId" value={item.id} />
          <input type="hidden" name="sceneryCode" value={item.code} />
          <input type="hidden" name="itemKind" value={item.itemKind} />

          <label className="space-y-1 text-xs text-slate-300">
            <span>Clase en media_assets</span>
            <select
              name="assetClass"
              defaultValue="scene_background"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="scene_background">
                Referencia visual de escenario/entorno (scene_background)
              </option>
              <option value="original_source">
                Original visual o modelo 3D GLB/GLTF (original_source)
              </option>
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Archivo local (PNG/JPEG/WEBP/GLB/GLTF, máx. 8 MB)</span>
            <input
              type="file"
              name="file"
              required
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-200"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300 md:col-span-2">
            <span>Etiquetas separadas por coma</span>
            <input
              type="text"
              name="manualTags"
              placeholder="set-principal, angulo-frontal, nocturno"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={mediaPending}
              className="rounded-xl bg-sky-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-200 disabled:opacity-60"
            >
              {mediaPending ? "Calculando SHA-256…" : "Registrar referencia (modo local Opción B)"}
            </button>
          </div>
        </form>
      </section>

      {/* 4. Crear nueva versión inmutable */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
            Versionado inmutable · Cero herencia de aprobaciones
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Crear versión v{(item.latestVersion?.versionNumber ?? 0) + 1}
          </h2>
        </div>

        <ActionFeedback state={verState} />

        <form action={verAction} className="grid gap-4 md:grid-cols-2">
          <input type="hidden" name="sceneryItemId" value={item.id} />
          <input type="hidden" name="sceneryCode" value={item.code} />
          <input
            type="hidden"
            name="parentVersionId"
            value={item.latestVersion?.id ?? ""}
          />

          <label className="space-y-1 text-xs text-slate-300">
            <span>Referencia visual maestra (obligatoria)</span>
            <select
              name="visualRefAssetId"
              required
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Selecciona una imagen en media_assets…</option>
              {visualAssets.map((a) => (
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
              {model3dAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.storageKey} ({a.sha256.slice(0, 10)}…)
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Iluminación y atmósfera</span>
            <input
              type="text"
              name="lighting"
              placeholder="Estudio nocturno, clave cálida 3200K, fondo azul profundo"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Encuadre / escala / materiales</span>
            <input
              type="text"
              name="cameraFraming"
              placeholder="Plano medio 16:9, escritorio madera mate y cristal"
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
              placeholder="Versión inicial del set principal para revisión editorial."
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={verPending || visualAssets.length === 0}
              className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {verPending ? "Creando versión…" : "Crear versión inmutable"}
            </button>
          </div>
        </form>
      </section>

      {/* 5. Asociaciones gobernadas (escenarios ↔ utilería ↔ personajes ↔ secciones) */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-teal-300">
            Relaciones gobernadas
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Asociar con personajes, secciones y utilería
          </h2>
        </div>

        <ActionFeedback state={linkState} />
        <ActionFeedback state={delLinkState} />

        <div className="grid gap-4 md:grid-cols-3">
          {/* Vincular personaje */}
          <form
            action={linkAction}
            className="space-y-2 rounded-xl border border-white/10 bg-[#0b1220] p-4"
          >
            <input type="hidden" name="sceneryItemId" value={item.id} />
            <input type="hidden" name="sceneryCode" value={item.code} />
            <input type="hidden" name="linkType" value="character_scenery" />
            <p className="text-xs font-semibold text-slate-200">Personaje oficial</p>
            <select
              name="characterId"
              required
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="">Selecciona personaje…</option>
              {snapshot.characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              name="placementNotes"
              placeholder="Notas de uso / posición (opcional)"
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs text-slate-100"
            />
            <button
              type="submit"
              disabled={linkPending}
              className="w-full rounded-lg bg-teal-300 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-teal-200 disabled:opacity-60"
            >
              Asociar personaje
            </button>
          </form>

          {/* Vincular sección */}
          <form
            action={linkAction}
            className="space-y-2 rounded-xl border border-white/10 bg-[#0b1220] p-4"
          >
            <input type="hidden" name="sceneryItemId" value={item.id} />
            <input type="hidden" name="sceneryCode" value={item.code} />
            <input type="hidden" name="linkType" value="section_scenery" />
            <p className="text-xs font-semibold text-slate-200">Sección del noticiero</p>
            <select
              name="sectionKey"
              required
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="">Selecciona sección…</option>
              {SCENERY_CANONICAL_SECTIONS.map((sec) => (
                <option key={sec.key} value={sec.key}>
                  {sec.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              name="placementNotes"
              placeholder="Notas de uso en sección (opcional)"
              className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs text-slate-100"
            />
            <button
              type="submit"
              disabled={linkPending}
              className="w-full rounded-lg bg-teal-300 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-teal-200 disabled:opacity-60"
            >
              Asociar sección
            </button>
          </form>

          {/* Vincular utilería (solo si este elemento es environment) */}
          {item.itemKind === "environment" ? (
            <form
              action={linkAction}
              className="space-y-2 rounded-xl border border-white/10 bg-[#0b1220] p-4"
            >
              <input type="hidden" name="sceneryItemId" value={item.id} />
              <input type="hidden" name="sceneryCode" value={item.code} />
              <input type="hidden" name="linkType" value="environment_prop" />
              <p className="text-xs font-semibold text-slate-200">
                Objeto / Utilería del set
              </p>
              <select
                name="relatedSceneryItemId"
                required
                className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs text-slate-100"
              >
                <option value="">Selecciona utilería…</option>
                {availableProps.map((prop) => (
                  <option key={prop.id} value={prop.id}>
                    {prop.code} · {prop.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                name="placementNotes"
                placeholder="Posición en el escenario (ej. mesa centro)"
                className="w-full rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <button
                type="submit"
                disabled={linkPending || availableProps.length === 0}
                className="w-full rounded-lg bg-teal-300 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-teal-200 disabled:opacity-50"
              >
                Asociar utilería
              </button>
            </form>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4 text-xs text-slate-400">
              <p className="font-semibold text-slate-200">Escenarios que usan esta utilería</p>
              <ul className="mt-2 space-y-1">
                {item.linkedEnvironments.map((env) => (
                  <li key={env.linkId}>
                    <strong className="text-slate-200">{env.code}</strong> · {env.name}
                  </li>
                ))}
                {item.linkedEnvironments.length === 0 ? (
                  <li>Aún no enlazada desde ningún escenario.</li>
                ) : null}
              </ul>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0b1220] p-4">
          <p className="text-xs font-semibold text-slate-200">
            Asociaciones registradas ({item.links.length})
          </p>
          {item.links.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">Sin asociaciones registradas aún.</p>
          ) : (
            <ul className="mt-2 space-y-2 text-xs text-slate-300">
              {item.links.map((link) => (
                <li
                  key={link.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-2 last:border-b-0"
                >
                  <span>
                    <strong className="text-teal-200">{link.linkType}</strong>:{" "}
                    {link.linkType === "character_scenery"
                      ? `${link.characterCode ?? ""} ${link.characterName ?? ""}`
                      : link.linkType === "environment_prop"
                        ? `${link.relatedItemCode ?? ""} ${link.relatedItemName ?? ""}`
                        : link.sectionKey}
                    {link.placementNotes ? ` — ${link.placementNotes}` : ""}
                  </span>
                  <form action={delLinkAction}>
                    <input type="hidden" name="sceneryItemId" value={item.id} />
                    <input type="hidden" name="sceneryCode" value={item.code} />
                    <input type="hidden" name="linkId" value={link.id} />
                    <button
                      type="submit"
                      disabled={delLinkPending}
                      className="rounded-lg border border-rose-400/30 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/15"
                    >
                      Quitar
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* 6. Edición de metadatos / archivado */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
            Metadatos y ciclo de vida
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Editar metadatos o archivar elemento
          </h2>
        </div>

        <ActionFeedback state={metaState} />

        <form action={metaAction} className="grid gap-4 md:grid-cols-2">
          <input type="hidden" name="sceneryItemId" value={item.id} />
          <input type="hidden" name="sceneryCode" value={item.code} />

          <label className="space-y-1 text-xs text-slate-300">
            <span>Nombre</span>
            <input
              type="text"
              name="name"
              defaultValue={item.name}
              required
              minLength={3}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Clasificación</span>
            <select
              name="category"
              defaultValue={item.category}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              {allowedCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {SCENERY_CATEGORY_LABELS[cat].title}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300 md:col-span-2">
            <span>Descripción</span>
            <textarea
              name="description"
              defaultValue={item.description}
              required
              minLength={8}
              rows={2}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Regiones (separadas por coma)</span>
            <input
              type="text"
              name="regionTags"
              defaultValue={item.regionTags.join(", ")}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Etiquetas manuales</span>
            <input
              type="text"
              name="manualTags"
              defaultValue={item.manualTags.join(", ")}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Cambio de estado administrativo</span>
            <select
              name="lifecycleStatus"
              defaultValue=""
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="">Conservar estado actual ({item.lifecycleStatus})</option>
              <option value="draft">Pasar a borrador (desactivar versión)</option>
              <option value="archived">Archivar elemento (preservar historial)</option>
            </select>
          </label>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={metaPending}
              className="rounded-xl border border-amber-300/35 bg-amber-300/10 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-300/20 disabled:opacity-60"
            >
              {metaPending ? "Guardando…" : "Guardar metadatos"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
