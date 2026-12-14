"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
import {
  DOSSIER_EDITORIAL_STATUSES,
  REGION_SCOPES,
  type DossierListSnapshot,
} from "@/lib/dossier/types";
import {
  INITIAL_DOSSIER_ACTION_STATE,
  type DossierActionState,
} from "@/lib/dossier/validation";

type ActionFn = (
  prev: DossierActionState,
  formData: FormData,
) => Promise<DossierActionState>;

interface EditorialDossiersIndexProps {
  snapshot: DossierListSnapshot;
  timezone: string;
  onCreateDossier: ActionFn;
}

const STATUS_LABELS: Record<string, string> = {
  open: "Abierto",
  in_verification: "En verificación",
  verified_for_desk: "Verificado para mesa",
  in_production: "En producción",
  corrected: "Corregido",
  archived: "Archivado",
};

const REGION_LABELS: Record<string, string> = {
  mexico: "México",
  queretaro: "Querétaro",
  cdmx: "CDMX",
  edomex: "Estado de México",
  internacional: "Internacional",
};

function formatDate(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("es-MX", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function EditorialDossiersIndex({
  snapshot,
  timezone,
  onCreateDossier,
}: EditorialDossiersIndexProps) {
  const [createState, createFormAction, isCreating] = useActionState(
    onCreateDossier,
    INITIAL_DOSSIER_ACTION_STATE,
  );
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [filterMode, setFilterMode] = useState<"all" | "pending" | "contradictions" | "production">("all");
  const [selectedNewsId, setSelectedNewsId] = useState("");

  const selectedNews = useMemo(
    () => snapshot.unassignedNews.find((n) => n.id === selectedNewsId) ?? null,
    [snapshot.unassignedNews, selectedNewsId],
  );

  const filteredDossiers = useMemo(() => {
    switch (filterMode) {
      case "pending":
        return snapshot.dossiers.filter((d) => d.hasPendingVerifications);
      case "contradictions":
        return snapshot.dossiers.filter((d) => d.hasContradictions);
      case "production":
        return snapshot.dossiers.filter((d) => d.counts.linkedEditions > 0);
      default:
        return snapshot.dossiers;
    }
  }, [snapshot.dossiers, filterMode]);

  return (
    <div className="space-y-8">
      <aside className="rounded-2xl border border-sky-300/25 bg-sky-300/[0.06] p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">
          Gobierno editorial y trazabilidad · US-007
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-200">
          Cada noticia debe contar con un expediente único que concentre fuentes con URL y fecha
          de consulta inmutables, evidencias, clasificación de afirmaciones, verificaciones,
          historial de versiones y correcciones. <strong>El expediente no autoriza publicaciones</strong>:
          esa decisión pertenece exclusivamente al flujo de aprobación humana (US-008).
        </p>
      </aside>

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          <p className="font-semibold">Error al consultar expedientes</p>
          <p className="mt-1 text-xs opacity-90">{snapshot.errorMessage}</p>
        </div>
      ) : null}

      {/* KPIs */}
      <section aria-label="Resumen de expedientes editoriales" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">Expedientes</p>
          <p className="mt-2 text-3xl font-semibold text-slate-100">
            {snapshot.totals.totalDossiers}
          </p>
          <p className="mt-1 text-xs text-slate-400">Trazabilidad 1:1 por noticia</p>
        </div>

        <div className="rounded-2xl border border-amber-300/25 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Verificación pendiente
          </p>
          <p className="mt-2 text-3xl font-semibold text-amber-300">
            {snapshot.totals.withPendingVerifications}
          </p>
          <p className="mt-1 text-xs text-slate-400">Requieren contraste o respaldo humano</p>
        </div>

        <div className="rounded-2xl border border-rose-400/25 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">Contradicciones</p>
          <p className="mt-2 text-3xl font-semibold text-rose-300">
            {snapshot.totals.withContradictions}
          </p>
          <p className="mt-1 text-xs text-slate-400">Fuentes con discrepancias documentadas</p>
        </div>

        <div className="rounded-2xl border border-emerald-400/25 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">En producción</p>
          <p className="mt-2 text-3xl font-semibold text-emerald-300">
            {snapshot.totals.linkedToProduction}
          </p>
          <p className="mt-1 text-xs text-slate-400">Relacionados con emisiones o cápsulas</p>
        </div>
      </section>

      {/* Barra de filtros y botón crear */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["all", `Todos (${snapshot.dossiers.length})`],
              ["pending", `Pendientes (${snapshot.totals.withPendingVerifications})`],
              ["contradictions", `Contradicciones (${snapshot.totals.withContradictions})`],
              ["production", `Con producción (${snapshot.totals.linkedToProduction})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterMode(id)}
              className={
                filterMode === id
                  ? "rounded-xl bg-sky-300 px-3.5 py-2 text-xs font-semibold text-slate-950"
                  : "rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.08]"
              }
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200"
        >
          {showCreateForm ? "Cerrar formulario" : "+ Nuevo expediente editorial"}
        </button>
      </div>

      {/* Formulario de creación */}
      {showCreateForm ? (
        <form
          action={createFormAction}
          className="space-y-4 rounded-2xl border border-amber-300/30 bg-[#111c2e] p-6"
        >
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Crear expediente editorial (v1)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Asocia el expediente a una noticia existente o registra una noticia nueva. Se evita
              duplicar expedientes para la misma noticia y se genera la versión inicial v1 en auditoría.
            </p>
          </div>

          {createState.message ? (
            <div
              role={createState.status === "success" ? "status" : "alert"}
              className={
                createState.status === "success"
                  ? "rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100"
                  : "rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100"
              }
            >
              {createState.message}
              {createState.recordId ? (
                <Link
                  href={`${ADMIN_DOSSIERS_PATH}/${createState.recordId}`}
                  className="ml-2 underline font-semibold"
                >
                  Abrir expediente →
                </Link>
              ) : null}
            </div>
          ) : null}

          {snapshot.unassignedNews.length > 0 ? (
            <div>
              <label htmlFor="newsItemId" className="block text-xs font-medium text-slate-200">
                Noticia existente sin expediente (opcional)
              </label>
              <select
                id="newsItemId"
                name="newsItemId"
                value={selectedNewsId}
                onChange={(e) => setSelectedNewsId(e.target.value)}
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Crear nueva noticia y expediente simultáneamente</option>
                {snapshot.unassignedNews.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title} ({REGION_LABELS[n.regionScope] ?? n.regionScope})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="title" className="block text-xs font-medium text-slate-200">
                Título editorial *
              </label>
              <input
                id="title"
                name="title"
                required
                minLength={4}
                defaultValue={selectedNews?.title ?? ""}
                key={`title-${selectedNewsId}`}
                placeholder="Ej. Actualización de tarifas de transporte público en Querétaro"
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="summary" className="block text-xs font-medium text-slate-200">
                Resumen documental *
              </label>
              <textarea
                id="summary"
                name="summary"
                rows={3}
                required
                minLength={10}
                defaultValue={selectedNews?.summary ?? ""}
                key={`summary-${selectedNewsId}`}
                placeholder="Síntesis verificable de los hechos principales, alcance geográfico y contexto."
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="category" className="block text-xs font-medium text-slate-200">
                Categoría / Sección *
              </label>
              <input
                id="category"
                name="category"
                required
                defaultValue={selectedNews?.suggestedSectionKey ?? "nacional"}
                key={`cat-${selectedNewsId}`}
                placeholder="economia, politica, ciencia, local..."
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="regionScope" className="block text-xs font-medium text-slate-200">
                Ámbito geográfico *
              </label>
              <select
                id="regionScope"
                name="regionScope"
                defaultValue={selectedNews?.regionScope ?? "mexico"}
                key={`reg-${selectedNewsId}`}
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                {REGION_SCOPES.map((scope) => (
                  <option key={scope} value={scope}>
                    {REGION_LABELS[scope]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="editorialStatus" className="block text-xs font-medium text-slate-200">
                Estado editorial inicial
              </label>
              <select
                id="editorialStatus"
                name="editorialStatus"
                defaultValue="open"
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                {DOSSIER_EDITORIAL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" name="isTragic" className="rounded border-white/20" />
                <span>Nota trágica (solo presentable por Gatalina Ríos CAT-01)</span>
              </label>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="contextNotes" className="block text-xs font-medium text-slate-200">
                Contexto editorial inicial (opcional)
              </label>
              <textarea
                id="contextNotes"
                name="contextNotes"
                rows={2}
                placeholder="Antecedentes relevantes, actores involucrados o puntos a vigilar."
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isCreating}
              className="rounded-xl bg-amber-300 px-5 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:opacity-60"
            >
              {isCreating ? "Creando expediente…" : "Crear expediente v1"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Lista de expedientes */}
      <section aria-label="Listado de expedientes editoriales" className="space-y-4">
        {filteredDossiers.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
            <p className="text-base font-semibold text-slate-100">
              No hay expedientes editoriales para el filtro seleccionado.
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Crea un nuevo expediente para documentar fuentes, evidencias, clasificaciones y
              verificaciones antes de avanzar a producción.
            </p>
          </div>
        ) : (
          filteredDossiers.map((item) => (
            <article
              key={item.id}
              className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5 transition hover:border-sky-300/35"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs font-semibold text-amber-200">
                      {item.dossierCode}
                    </span>
                    <span className="rounded-md border border-sky-300/25 bg-sky-400/10 px-2 py-0.5 font-mono text-xs text-sky-200">
                      v{item.currentVersionNumber}
                    </span>
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-slate-300">
                      {STATUS_LABELS[item.editorialStatus] ?? item.editorialStatus}
                    </span>
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-slate-400">
                      {item.category} · {REGION_LABELS[item.regionScope] ?? item.regionScope}
                    </span>
                  </div>

                  <h3 className="text-lg font-semibold text-slate-100">{item.title}</h3>
                  <p className="text-xs leading-5 text-slate-300">{item.summary}</p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  {item.hasContradictions ? (
                    <span className="rounded-full border border-rose-400/35 bg-rose-500/10 px-3 py-0.5 text-[11px] font-semibold text-rose-200">
                      Con contradicciones
                    </span>
                  ) : null}
                  {item.hasPendingVerifications ? (
                    <span className="rounded-full border border-amber-300/35 bg-amber-300/10 px-3 py-0.5 text-[11px] font-semibold text-amber-200">
                      Verificación pendiente
                    </span>
                  ) : (
                    <span className="rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3 py-0.5 text-[11px] font-semibold text-emerald-200">
                      Respaldo completo
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs text-slate-400">
                <div className="flex flex-wrap gap-4">
                  <span>Fuentes: <strong className="text-slate-200">{item.counts.sources}</strong></span>
                  <span>Evidencias: <strong className="text-slate-200">{item.counts.evidences}</strong></span>
                  <span>Afirmaciones: <strong className="text-slate-200">{item.counts.claims}</strong></span>
                  <span>Correcciones: <strong className="text-slate-200">{item.counts.corrections}</strong></span>
                  <span>Emisiones: <strong className="text-slate-200">{item.counts.linkedEditions}</strong></span>
                </div>

                <div className="flex items-center gap-4">
                  <span>Actualizado: {formatDate(item.updatedAt, timezone)}</span>
                  <Link
                    href={`${ADMIN_DOSSIERS_PATH}/${item.id}`}
                    className="rounded-xl border border-sky-300/35 bg-sky-300/10 px-3.5 py-1.5 font-semibold text-sky-200 transition hover:bg-sky-300/20"
                  >
                    Abrir expediente →
                  </Link>
                </div>
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  );
}
