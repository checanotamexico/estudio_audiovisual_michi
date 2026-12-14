"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ADMIN_SCENERY_PATH } from "@/lib/auth/routes";
import {
  ENVIRONMENT_CATEGORIES,
  INITIAL_SCENERY_ACTION_STATE,
  PROP_CATEGORIES,
  SCENERY_CANONICAL_SECTIONS,
  SCENERY_CATEGORY_LABELS,
  SCENERY_DISPLAY_STATUS_LABELS,
  SCENERY_ITEM_KIND_LABELS,
  type SceneryActionState,
  type SceneryCategory,
  type SceneryDisplayStatus,
  type SceneryItemKind,
  type SceneryStudioSnapshot,
} from "@/lib/scenery/types";

interface SceneryCatalogWorkspaceProps {
  snapshot: SceneryStudioSnapshot;
  onCreateItem: (
    prev: SceneryActionState,
    formData: FormData,
  ) => Promise<SceneryActionState>;
}

function statusBadgeClass(status: SceneryDisplayStatus): string {
  switch (status) {
    case "approved":
      return "border-emerald-400/35 bg-emerald-400/10 text-emerald-200";
    case "rejected":
      return "border-rose-400/35 bg-rose-500/10 text-rose-200";
    case "archived":
      return "border-slate-400/30 bg-slate-500/10 text-slate-300";
    case "pending":
      return "border-amber-300/35 bg-amber-300/10 text-amber-200";
  }
}

export function SceneryCatalogWorkspace({
  snapshot,
  onCreateItem,
}: SceneryCatalogWorkspaceProps) {
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sectionFilter, setSectionFilter] = useState<string>("all");
  const [characterFilter, setCharacterFilter] = useState<string>("all");

  const [newKind, setNewKind] = useState<SceneryItemKind>("environment");
  const [newCategory, setNewCategory] = useState<SceneryCategory>("tv_set");
  const [createState, createAction, isCreating] = useActionState(
    onCreateItem,
    INITIAL_SCENERY_ACTION_STATE,
  );

  const categoryChoices: readonly SceneryCategory[] =
    newKind === "environment" ? ENVIRONMENT_CATEGORIES : PROP_CATEGORIES;

  const filteredItems = snapshot.items.filter((item) => {
    if (kindFilter !== "all" && item.itemKind !== kindFilter) return false;
    if (statusFilter !== "all" && item.displayStatus !== statusFilter) return false;
    if (sectionFilter !== "all") {
      const hasSection =
        item.sectionKeys.includes(sectionFilter) ||
        item.links.some(
          (l) => l.linkType === "section_scenery" && l.sectionKey === sectionFilter,
        );
      if (!hasSection) return false;
    }
    if (characterFilter !== "all") {
      const hasChar = item.links.some(
        (l) => l.linkType === "character_scenery" && l.characterId === characterFilter,
      );
      if (!hasChar) return false;
    }
    return true;
  });

  return (
    <div className="space-y-8">
      {/* KPIs */}
      <section
        aria-label="Resumen de escenarios y utilería"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Catálogo registrado
          </p>
          <p className="mt-2 text-2xl font-semibold text-slate-100">
            {snapshot.summary.totalItems}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {snapshot.summary.totalEnvironments} escenarios · {snapshot.summary.totalProps} utilería
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Aprobados vigentes
          </p>
          <p className="mt-2 text-2xl font-semibold text-emerald-300">
            {snapshot.summary.approvedCount}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {snapshot.summary.pendingCount} pendientes de aprobación
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Rechazados / Archivados
          </p>
          <p className="mt-2 text-2xl font-semibold text-amber-300">
            {snapshot.summary.rejectedCount} / {snapshot.summary.archivedCount}
          </p>
          <p className="mt-1 text-xs text-slate-400">Historial inmutable preservado</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Versiones y relaciones
          </p>
          <p className="mt-2 text-2xl font-semibold text-sky-300">
            {snapshot.summary.totalVersions} v · {snapshot.summary.totalLinks} vínculos
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Personajes, secciones y utilería enlazados
          </p>
        </div>
      </section>

      {/* Formulario de registro */}
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-teal-300">
            Registrar escenario o utilería (US-018)
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-100">
            Nuevo elemento audiovisual
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Todo nuevo elemento inicia en estado <code className="text-slate-200">draft</code>.
            Después podrás subir sus referencias en <code className="text-slate-200">media_assets</code>,
            crear la versión <strong>v1</strong> y someterla a aprobación humana en{" "}
            <code className="text-slate-200">editorial_approvals</code>.
          </p>
        </div>

        {createState.message ? (
          <div
            role="alert"
            className={
              createState.status === "success"
                ? "rounded-xl border border-emerald-400/35 bg-emerald-400/10 px-4 py-3 text-xs text-emerald-100"
                : "rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100"
            }
          >
            {createState.message}
          </div>
        ) : null}

        <form action={createAction} className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1 text-xs text-slate-300">
            <span>Tipo de elemento</span>
            <select
              name="itemKind"
              value={newKind}
              onChange={(e) => {
                const nextKind = e.target.value as SceneryItemKind;
                setNewKind(nextKind);
                setNewCategory(
                  nextKind === "environment" ? "tv_set" : "prop_object",
                );
              }}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              <option value="environment">Escenario / Entorno</option>
              <option value="prop">Mobiliario / Utilería</option>
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Clasificación</span>
            <select
              name="category"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as SceneryCategory)}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            >
              {categoryChoices.map((cat) => (
                <option key={cat} value={cat}>
                  {SCENERY_CATEGORY_LABELS[cat].title}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Código único (ej. ENV-SET-01 / PROP-MIC-01)</span>
            <input
              type="text"
              name="code"
              required
              placeholder={newKind === "environment" ? "ENV-SET-01" : "PROP-MIC-01"}
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-xs uppercase text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Nombre</span>
            <input
              type="text"
              name="name"
              required
              minLength={3}
              placeholder={
                newKind === "environment"
                  ? "Set principal de El Michinoticiero"
                  : "Micrófono de escritorio canónico"
              }
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300 md:col-span-2">
            <span>Descripción editorial y visual</span>
            <textarea
              name="description"
              required
              minLength={8}
              rows={2}
              placeholder="Describe iluminación, arquitectura, uso en cámara y restricciones de continuidad…"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Regiones / contextos (separados por coma)</span>
            <input
              type="text"
              name="regionTags"
              placeholder="cdmx, valle_mexico, estudio"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <label className="space-y-1 text-xs text-slate-300">
            <span>Etiquetas manuales (separadas por coma)</span>
            <input
              type="text"
              name="manualTags"
              placeholder="nocturno, escritorio, principal"
              className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
            />
          </label>

          <fieldset className="space-y-2 rounded-xl border border-white/10 bg-[#0b1220]/70 p-3.5 text-xs text-slate-300 md:col-span-2">
            <legend className="px-1 font-medium text-slate-200">
              Secciones editoriales del noticiero (opcional, catálogo canónico)
            </legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {SCENERY_CANONICAL_SECTIONS.map((sec) => (
                <label
                  key={sec.key}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-1.5 text-[11px] text-slate-200"
                >
                  <input
                    type="checkbox"
                    name="sectionKeys"
                    value={sec.key}
                    className="h-3.5 w-3.5 rounded border-white/25 bg-[#0b1220] accent-teal-300"
                  />
                  <span>{sec.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={isCreating}
              className="rounded-xl bg-teal-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-teal-200 disabled:opacity-60"
            >
              {isCreating ? "Registrando…" : "Registrar elemento en borrador"}
            </button>
          </div>
        </form>
      </section>

      {/* Filtros y listado */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>Tipo:</span>
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="all">Todos ({snapshot.items.length})</option>
              <option value="environment">Escenarios / Entornos</option>
              <option value="prop">Mobiliario / Utilería</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>Estado:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="all">Todos</option>
              <option value="approved">Aprobado</option>
              <option value="pending">Pendiente</option>
              <option value="rejected">Rechazado</option>
              <option value="archived">Archivado</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>Sección:</span>
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="rounded-lg border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="all">Todas</option>
              {SCENERY_CANONICAL_SECTIONS.map((sec) => (
                <option key={sec.key} value={sec.key}>
                  {sec.label}
                </option>
              ))}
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

        {filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-sm text-slate-400">
            No hay escenarios ni elementos de utilería registrados para los filtros seleccionados.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {filteredItems.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.04] p-6"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg border border-teal-300/35 bg-teal-300/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-teal-200">
                        {item.code}
                      </span>
                      <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-0.5 text-[11px] text-slate-300">
                        {SCENERY_ITEM_KIND_LABELS[item.itemKind]} ·{" "}
                        {SCENERY_CATEGORY_LABELS[item.category].title}
                      </span>
                    </div>

                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(item.displayStatus)}`}
                    >
                      {SCENERY_DISPLAY_STATUS_LABELS[item.displayStatus]}
                    </span>
                  </div>

                  <h3 className="mt-3 text-xl font-semibold text-slate-100">
                    {item.name}
                  </h3>
                  <p className="mt-1.5 text-sm leading-6 text-slate-400">
                    {item.description}
                  </p>

                  <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-slate-300">
                    <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                      Versión activa:{" "}
                      {item.activeVersion ? `v${item.activeVersion.versionNumber}` : "Ninguna"}
                    </span>
                    <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                      Versiones: {item.versions.length}
                    </span>
                    <span className="rounded-lg border border-white/10 bg-[#0b1220] px-2.5 py-1">
                      Asociaciones: {item.links.length}
                    </span>
                  </div>
                </div>

                <div className="mt-5 border-t border-white/10 pt-4">
                  <Link
                    href={`${ADMIN_SCENERY_PATH}/${encodeURIComponent(item.code)}`}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-teal-200"
                  >
                    Gestionar versiones, aprobaciones y relaciones
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
