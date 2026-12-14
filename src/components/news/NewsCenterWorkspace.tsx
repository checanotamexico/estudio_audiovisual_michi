"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
import {
  CLAIM_NATURES,
  CLAIM_NATURE_LABELS,
  DEFAULT_EVALUATION_WEIGHTS,
  EVALUATION_DIMENSIONS,
  EVALUATION_DIMENSION_LABELS,
  EVALUATION_RUBRIC,
  PRIORITY_BANDS,
  PRIORITY_BAND_LABELS,
  RELIABILITY_FLAGS,
  type ClaimNature,
  type EvaluationDimensionKey,
  type PriorityBand,
  type ReliabilityFlag,
} from "@/lib/news/evaluation";
import {
  INITIAL_NEWS_ACTION_STATE,
  NEWS_REGIONS,
  NEWS_SOURCE_TYPES,
  NEWS_TOPICS,
  NOT_AVAILABLE_VALUE,
  SOURCE_RELIABILITY_TIERS,
  type NewsActionState,
  type NewsCenterSnapshot,
  type NewsRegion,
} from "@/lib/news/schema";

type ActionFn = (
  prev: NewsActionState,
  formData: FormData,
) => Promise<NewsActionState>;

interface NewsCenterWorkspaceProps {
  snapshot: NewsCenterSnapshot;
  timezone: string;
  onCreateSource: ActionFn;
  onToggleSource: ActionFn;
  onRunResearch: ActionFn;
  onEvaluateNews: ActionFn;
  onSaveEvaluationWeights: ActionFn;
}

type TabId = "items" | "evaluation" | "sources" | "runs";

const REGION_LABELS: Record<NewsRegion, string> = {
  mexico: "México",
  queretaro: "Querétaro",
  cdmx: "CDMX",
  edomex: "Estado de México",
  internacional: "Internacional",
};

const PRIORITY_BAND_STYLES: Record<PriorityBand, string> = {
  critica: "border-rose-400/45 bg-rose-500/15 text-rose-200",
  alta: "border-amber-300/45 bg-amber-300/15 text-amber-200",
  media: "border-sky-300/35 bg-sky-400/10 text-sky-200",
  baja: "border-slate-400/30 bg-slate-500/10 text-slate-300",
};

const CLAIM_NATURE_STYLES: Record<ClaimNature, string> = {
  hecho: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200",
  declaracion: "border-sky-400/40 bg-sky-400/10 text-sky-200",
  version: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  opinion: "border-fuchsia-400/40 bg-fuchsia-400/10 text-fuchsia-200",
};

function formatTimestamp(iso: string | null, timezone: string): string {
  if (!iso) return NOT_AVAILABLE_VALUE;
  try {
    return new Intl.DateTimeFormat("es-MX", {
      dateStyle: "medium",
      timeStyle: "medium",
      timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function NewsCenterWorkspace({
  snapshot,
  timezone,
  onCreateSource,
  onToggleSource,
  onRunResearch,
  onEvaluateNews,
  onSaveEvaluationWeights,
}: NewsCenterWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<TabId>("items");
  const [regionFilter, setRegionFilter] = useState<string>("");
  const [topicFilter, setTopicFilter] = useState<string>("");
  const [mediaFilter, setMediaFilter] = useState<string>("");
  const [dateFilter, setDateFilter] = useState<string>("");
  const [queryFilter, setQueryFilter] = useState<string>("");
  const [dimensionFilter, setDimensionFilter] = useState<string>("");
  const [minDimensionScore, setMinDimensionScore] = useState<number>(60);
  const [priorityBandFilter, setPriorityBandFilter] = useState<string>("");
  const [claimNatureFilter, setClaimNatureFilter] = useState<string>("");
  const [reliabilityFilter, setReliabilityFilter] = useState<string>("");
  const [sortBy, setSortBy] = useState<"priority" | "consulted_at">("priority");

  const activeWeights =
    snapshot.activeWeightConfig?.weights ?? DEFAULT_EVALUATION_WEIGHTS;
  const [draftWeightsPct, setDraftWeightsPct] = useState<
    Record<EvaluationDimensionKey, number>
  >(() =>
    Object.fromEntries(
      EVALUATION_DIMENSIONS.map((key) => [key, Math.round(activeWeights[key] * 100)]),
    ) as Record<EvaluationDimensionKey, number>,
  );

  const [runState, runAction, isRunning] = useActionState(
    onRunResearch,
    INITIAL_NEWS_ACTION_STATE,
  );
  const [sourceState, createSourceAction, isCreatingSource] = useActionState(
    onCreateSource,
    INITIAL_NEWS_ACTION_STATE,
  );
  const [toggleState, toggleSourceAction, isToggling] = useActionState(
    onToggleSource,
    INITIAL_NEWS_ACTION_STATE,
  );
  const [evalState, evaluateAction, isEvaluating] = useActionState(
    onEvaluateNews,
    INITIAL_NEWS_ACTION_STATE,
  );
  const [weightsState, saveWeightsAction, isSavingWeights] = useActionState(
    onSaveEvaluationWeights,
    INITIAL_NEWS_ACTION_STATE,
  );

  const draftWeightSumPct = EVALUATION_DIMENSIONS.reduce(
    (sum, key) => sum + (Number.isFinite(draftWeightsPct[key]) ? draftWeightsPct[key] : 0),
    0,
  );

  const filteredItems = useMemo(() => {
    const filtered = snapshot.items.filter((item) => {
      if (
        regionFilter &&
        item.regionScope !== regionFilter &&
        !item.regions.includes(regionFilter as NewsRegion)
      ) {
        return false;
      }
      if (topicFilter && item.topicKey !== topicFilter) {
        return false;
      }
      if (
        mediaFilter &&
        item.mediaOutlet.toLowerCase() !== mediaFilter.toLowerCase()
      ) {
        return false;
      }
      if (dateFilter) {
        const refDate = (item.consultedAt ?? item.createdAt).slice(0, 10);
        if (refDate !== dateFilter) return false;
      }
      if (queryFilter.trim().length > 0) {
        const q = queryFilter.trim().toLowerCase();
        const hit =
          item.title.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q) ||
          item.mediaOutlet.toLowerCase().includes(q) ||
          (item.evaluation?.rationale.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      if (dimensionFilter) {
        if (!item.evaluation) return false;
        const dimKey = dimensionFilter as EvaluationDimensionKey;
        if (item.evaluation.scores[dimKey] < minDimensionScore) return false;
      }
      if (priorityBandFilter) {
        if (!item.evaluation || item.evaluation.priorityBand !== priorityBandFilter) {
          return false;
        }
      }
      if (claimNatureFilter) {
        if (!item.evaluation || item.evaluation.claimNature !== claimNatureFilter) {
          return false;
        }
      }
      if (reliabilityFilter) {
        if (
          !item.evaluation ||
          item.evaluation.reliabilityFlag !== (reliabilityFilter as ReliabilityFlag)
        ) {
          return false;
        }
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "consulted_at") {
        return (b.consultedAt ?? b.createdAt).localeCompare(
          a.consultedAt ?? a.createdAt,
        );
      }
      const pa = a.evaluation ? a.evaluation.compositePriority : -1;
      const pb = b.evaluation ? b.evaluation.compositePriority : -1;
      if (pb !== pa) return pb - pa;
      return (b.consultedAt ?? b.createdAt).localeCompare(
        a.consultedAt ?? a.createdAt,
      );
    });
  }, [
    snapshot.items,
    regionFilter,
    topicFilter,
    mediaFilter,
    dateFilter,
    queryFilter,
    dimensionFilter,
    minDimensionScore,
    priorityBandFilter,
    claimNatureFilter,
    reliabilityFilter,
    sortBy,
  ]);

  const tabs: Array<{ id: TabId; label: string; count: number }> = [
    { id: "items", label: "Bandeja priorizada", count: filteredItems.length },
    {
      id: "evaluation",
      label: "Evaluación y pesos (US-011)",
      count: snapshot.weightConfigHistory.length,
    },
    { id: "sources", label: "Fuentes conectadas", count: snapshot.sources.length },
    { id: "runs", label: "Corridas y bitácora", count: snapshot.fetchLogs.length },
  ];

  return (
    <div className="space-y-8">
      <aside className="rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.06] p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">
          Fase 2 · Redacción digital semiautomatizada · US-010 + US-011
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-200">
          El agente recopila noticias en esquema <code className="text-emerald-200">NoticiaRaw</code>{" "}
          y evalúa cada noticia en <strong>7 dimensiones editoriales</strong> con pesos
          configurables versionados, citando la fuente y distinguiendo{" "}
          <code className="text-emerald-200">hecho / declaracion / version / opinion</code>. Si
          faltan datos verificables, marca{" "}
          <code className="text-amber-200">baja_confiabilidad</code> en lugar de rellenar.{" "}
          <strong>La evaluación nunca cambia el estado a aprobada.</strong>
        </p>
      </aside>

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          <p className="font-semibold">Error al consultar el Centro de Noticias</p>
          <p className="mt-1 text-xs opacity-90">{snapshot.errorMessage}</p>
        </div>
      ) : null}

      {/* Coberturas (5 regiones obligatorias) */}
      <section aria-label="Cobertura por región" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {NEWS_REGIONS.map((region) => (
          <button
            key={region}
            type="button"
            onClick={() => {
              setActiveTab("items");
              setRegionFilter((prev) => (prev === region ? "" : region));
            }}
            className={
              regionFilter === region
                ? "rounded-2xl border border-emerald-400/50 bg-emerald-400/15 p-4 text-left"
                : "rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition hover:border-white/25"
            }
          >
            <p className="text-[11px] uppercase tracking-wider text-slate-400">
              {REGION_LABELS[region]}
            </p>
            <p className="mt-1.5 text-2xl font-semibold text-slate-100">
              {snapshot.coverageCounts[region]}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">ítems únicos</p>
          </button>
        ))}
      </section>

      {/* Acciones rápidas: captura + evaluación editorial */}
      <section className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Captura bajo demanda y evaluación editorial
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Evaluadas: <strong className="text-emerald-300">{snapshot.totals.evaluatedItems}/{snapshot.totals.uniqueItems}</strong> ·
              Baja confiabilidad: <strong className="text-amber-300">{snapshot.totals.lowReliabilityItems}</strong> ·
              Pesos activos: <strong className="text-sky-200">v{snapshot.activeWeightConfig?.versionNumber ?? 1}</strong> ·
              Fuentes activas: <strong className="text-slate-200">{snapshot.totals.activeSources}</strong> ·
              Duplicados agrupados: <strong className="text-slate-200">{snapshot.totals.groupedDuplicates}</strong> ·
              Costo total: <strong className="text-sky-300">${(snapshot.totals.totalRunCostUsd + snapshot.totals.totalEvaluationCostUsd).toFixed(4)} USD</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form action={evaluateAction}>
              <input type="hidden" name="forceReevaluate" value="false" />
              <button
                type="submit"
                disabled={isEvaluating || snapshot.totals.uniqueItems === 0}
                className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:opacity-50"
              >
                {isEvaluating ? "Evaluando…" : "Evaluar pendientes (US-011)"}
              </button>
            </form>

            <form action={runAction} className="flex flex-wrap items-center gap-2">
              <select
                name="region"
                aria-label="Región para captura bajo demanda"
                defaultValue=""
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Las 5 coberturas</option>
                {NEWS_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    Solo {REGION_LABELS[r]}
                  </option>
                ))}
              </select>
              <input type="hidden" name="cacheTtlMinutes" value="15" />
              <button
                type="submit"
                disabled={isRunning || snapshot.totals.activeSources === 0}
                className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-50"
              >
                {isRunning ? "Ejecutando captura…" : "Ejecutar captura ahora"}
              </button>
            </form>
          </div>
        </div>

        {runState.message ? (
          <p
            role={runState.status === "success" ? "status" : "alert"}
            className={
              runState.status === "success"
                ? "text-xs text-emerald-300"
                : "text-xs text-rose-300"
            }
          >
            {runState.message}
          </p>
        ) : null}

        {evalState.message ? (
          <p
            role={evalState.status === "success" ? "status" : "alert"}
            className={
              evalState.status === "success"
                ? "text-xs text-amber-200"
                : "text-xs text-rose-300"
            }
          >
            {evalState.message}
          </p>
        ) : null}
      </section>

      {/* Tabs */}
      <div role="tablist" aria-label="Vistas del Centro de Noticias" className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={
              activeTab === tab.id
                ? "inline-flex items-center gap-2 rounded-xl bg-amber-300 px-3.5 py-2 text-xs font-semibold text-slate-950"
                : "inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.08]"
            }
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-black/20 px-2 py-0.5 text-[11px]">{tab.count}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: BANDEJA PRIORIZADA (US-010 + US-011) */}
      {activeTab === "items" ? (
        <section aria-label="Bandeja priorizada de noticias" className="space-y-5">
          {/* Filtros US-010 */}
          <div className="space-y-3 rounded-2xl border border-white/10 bg-[#111c2e]/70 p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <select
                aria-label="Filtrar por región"
                value={regionFilter}
                onChange={(e) => setRegionFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Todas las regiones</option>
                {NEWS_REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {REGION_LABELS[r]}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por tema"
                value={topicFilter}
                onChange={(e) => setTopicFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Todos los temas</option>
                {NEWS_TOPICS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por medio"
                value={mediaFilter}
                onChange={(e) => setMediaFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Todos los medios</option>
                {snapshot.availableMediaOutlets.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <input
                type="date"
                aria-label="Filtrar por fecha"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              />

              <input
                type="search"
                aria-label="Buscar por título, resumen o justificación"
                value={queryFilter}
                onChange={(e) => setQueryFilter(e.target.value)}
                placeholder="Buscar titular, resumen o justificación…"
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>

            {/* Filtros editoriales por dimensión y ordenamiento (US-011) */}
            <div className="grid gap-3 border-t border-white/10 pt-3 sm:grid-cols-2 lg:grid-cols-5">
              <select
                aria-label="Filtrar por dimensión editorial"
                value={dimensionFilter}
                onChange={(e) => setDimensionFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Todas las dimensiones</option>
                {EVALUATION_DIMENSIONS.map((dim) => (
                  <option key={dim} value={dim}>
                    {EVALUATION_DIMENSION_LABELS[dim].shortLabel} (≥ {minDimensionScore})
                  </option>
                ))}
              </select>

              <label className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-300">
                <span className="whitespace-nowrap text-[11px] text-slate-400">Mín. dim:</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={minDimensionScore}
                  onChange={(e) => setMinDimensionScore(Number(e.target.value) || 0)}
                  disabled={!dimensionFilter}
                  className="w-16 bg-transparent font-mono text-xs text-slate-100 focus:outline-none disabled:opacity-40"
                />
              </label>

              <select
                aria-label="Filtrar por banda de prioridad"
                value={priorityBandFilter}
                onChange={(e) => setPriorityBandFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Todas las prioridades</option>
                {PRIORITY_BANDS.map((band) => (
                  <option key={band} value={band}>
                    Prioridad {PRIORITY_BAND_LABELS[band]}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por naturaleza del contenido"
                value={claimNatureFilter}
                onChange={(e) => setClaimNatureFilter(e.target.value)}
                className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100"
              >
                <option value="">Hecho / Declaración / Versión / Opinión</option>
                {CLAIM_NATURES.map((nature) => (
                  <option key={nature} value={nature}>
                    {CLAIM_NATURE_LABELS[nature].label}
                  </option>
                ))}
              </select>

              <div className="flex gap-2">
                <select
                  aria-label="Filtrar por confiabilidad"
                  value={reliabilityFilter}
                  onChange={(e) => setReliabilityFilter(e.target.value)}
                  className="w-1/2 rounded-xl border border-white/15 bg-[#0b1220] px-2 py-2 text-xs text-slate-100"
                >
                  <option value="">Confiabilidad</option>
                  {RELIABILITY_FLAGS.map((flag) => (
                    <option key={flag} value={flag}>
                      {flag === "baja_confiabilidad" ? "Baja conf." : "Normal"}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Ordenar bandeja"
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value === "consulted_at" ? "consulted_at" : "priority")
                  }
                  className="w-1/2 rounded-xl border border-amber-300/35 bg-[#0b1220] px-2 py-2 text-xs text-amber-200"
                >
                  <option value="priority">Prioridad ↓</option>
                  <option value="consulted_at">Recientes ↓</option>
                </select>
              </div>
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
              <p className="text-base font-semibold text-slate-100">
                No hay noticias que coincidan con los filtros actuales.
              </p>
              <p className="mt-2 text-xs text-slate-400">
                Ajusta los filtros de región/dimensión o ejecuta una captura y evaluación editorial.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredItems.map((item) => {
                const ev = item.evaluation;
                return (
                  <article
                    key={item.id}
                    className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 flex-1 min-w-[260px]">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="rounded-md bg-emerald-400/15 px-2 py-0.5 font-semibold text-emerald-200">
                            {REGION_LABELS[item.regionScope]}
                          </span>
                          <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-sky-200">
                            {item.topicKey}
                          </span>
                          <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-slate-300">
                            {item.mediaOutlet}
                          </span>
                          {ev ? (
                            <span
                              className={`rounded-md border px-2 py-0.5 font-semibold ${CLAIM_NATURE_STYLES[ev.claimNature]}`}
                            >
                              {CLAIM_NATURE_LABELS[ev.claimNature].label}
                            </span>
                          ) : null}
                          {ev?.reliabilityFlag === "baja_confiabilidad" ? (
                            <span className="rounded-md border border-rose-400/50 bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-200">
                              ⚠ baja_confiabilidad
                            </span>
                          ) : null}
                          {ev?.isStale ? (
                            <span className="rounded-md border border-amber-300/40 bg-amber-400/10 px-2 py-0.5 text-amber-200">
                              Reevaluación sugerida
                            </span>
                          ) : null}
                          {item.duplicateCount > 0 ? (
                            <span className="rounded-md border border-amber-300/35 bg-amber-300/10 px-2 py-0.5 font-semibold text-amber-200">
                              +{item.duplicateCount} duplicado{item.duplicateCount > 1 ? "s" : ""}
                            </span>
                          ) : null}
                        </div>

                        <h3 className="text-base font-semibold text-slate-100">{item.title}</h3>
                        <p className="text-xs leading-5 text-slate-300">{item.summary}</p>
                      </div>

                      <div className="flex flex-col items-end gap-2">
                        {ev ? (
                          <div
                            className={`rounded-xl border px-3 py-1.5 text-right ${PRIORITY_BAND_STYLES[ev.priorityBand]}`}
                          >
                            <p className="text-[10px] uppercase tracking-wider opacity-85">
                              Prioridad {PRIORITY_BAND_LABELS[ev.priorityBand]}
                            </p>
                            <p className="font-mono text-lg font-bold leading-tight">
                              {ev.compositePriority.toFixed(1)}
                              <span className="text-[11px] font-normal opacity-75">/100</span>
                            </p>
                          </div>
                        ) : (
                          <span className="rounded-xl border border-slate-500/30 bg-slate-500/10 px-3 py-1.5 text-[11px] text-slate-300">
                            Sin evaluar
                          </span>
                        )}

                        <span className="rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-0.5 text-[11px] font-semibold text-amber-200">
                          gate: {item.selectionGate}
                        </span>
                      </div>
                    </div>

                    {/* Bloque de evaluación editorial en 7 dimensiones (US-011) */}
                    {ev ? (
                      <div className="mt-4 space-y-3 rounded-xl border border-white/10 bg-[#0b1220] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span>
                            Evaluación <strong className="text-slate-200">v{ev.evaluationVersion}</strong> ·
                            Pesos <strong className="text-slate-200">v{ev.weightConfigVersion}</strong> ·
                            Rúbrica <code className="text-sky-300">{ev.rubricVersion}</code>
                          </span>
                          <span className="font-mono">
                            {ev.providerCode} / {ev.modelName} · ${ev.costUsd.toFixed(4)} USD
                          </span>
                        </div>

                        {/* 7 dimensiones */}
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
                          {EVALUATION_DIMENSIONS.map((dim) => {
                            const val = ev.scores[dim];
                            const barColor =
                              val >= 75
                                ? "bg-emerald-400"
                                : val >= 50
                                  ? "bg-amber-300"
                                  : "bg-rose-400";
                            return (
                              <div
                                key={dim}
                                className="rounded-lg border border-white/10 bg-white/[0.03] p-2"
                              >
                                <p className="truncate text-[10px] text-slate-400" title={EVALUATION_DIMENSION_LABELS[dim].label}>
                                  {EVALUATION_DIMENSION_LABELS[dim].shortLabel}
                                </p>
                                <p className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                                  {val}
                                  <span className="text-[10px] font-normal text-slate-400">/100</span>
                                </p>
                                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                                  <div
                                    className={`h-full rounded-full ${barColor}`}
                                    style={{ width: `${val}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Justificación textual vinculada a evidencia */}
                        <div className="text-xs leading-5 text-slate-200">
                          <span className="font-semibold text-amber-200">Justificación: </span>
                          {ev.rationale}
                        </div>

                        {/* Alerta de baja confiabilidad */}
                        {ev.reliabilityFlag === "baja_confiabilidad" && ev.missingDataNotes.length > 0 ? (
                          <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 p-2.5 text-[11px] text-rose-100">
                            <p className="font-semibold text-rose-200">
                              Guardrail de confiabilidad — faltan datos verificables en la fuente:
                            </p>
                            <ul className="mt-1 list-disc pl-4 space-y-0.5">
                              {ev.missingDataNotes.map((note, idx) => (
                                <li key={idx}>{note}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {/* Elementos clasificados hecho/declaración/versión/opinión */}
                        {ev.classifiedElements.length > 0 ? (
                          <div className="space-y-1 text-[11px] text-slate-300">
                            <p className="font-semibold text-slate-400">
                              Elementos clasificados desde la fuente:
                            </p>
                            <ul className="space-y-1">
                              {ev.classifiedElements.map((el, idx) => (
                                <li key={idx} className="flex flex-wrap items-baseline gap-1.5">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${CLAIM_NATURE_STYLES[el.tipo]}`}
                                  >
                                    {CLAIM_NATURE_LABELS[el.tipo].label}
                                  </span>
                                  <span>“{el.fragmento}”</span>
                                  <span className="text-slate-400">— {el.atribucion}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    <dl className="mt-4 grid gap-2 rounded-xl border border-white/10 bg-[#0b1220] p-3 text-[11px] sm:grid-cols-3">
                      <div>
                        <dt className="text-slate-400">Autor</dt>
                        <dd className="font-mono text-slate-200">{item.authorName}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Fecha publicación</dt>
                        <dd className="text-slate-200">
                          {formatTimestamp(item.publishedSourceAt, timezone)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Hora de consulta</dt>
                        <dd className="text-emerald-200">
                          {formatTimestamp(item.consultedAt, timezone)}
                        </dd>
                      </div>
                    </dl>

                    {item.groupedDuplicates.length > 0 ? (
                      <div className="mt-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.04] px-3 py-2 text-[11px] text-amber-100">
                        <p className="font-semibold text-amber-200">
                          Duplicados agrupados (no presentados como propuestas separadas):
                        </p>
                        <ul className="mt-1 space-y-0.5">
                          {item.groupedDuplicates.map((dup) => (
                            <li key={dup.id}>
                              • {dup.mediaOutlet}: {dup.title} (similitud{" "}
                              {dup.similarityScore !== null
                                ? `${Math.round(dup.similarityScore * 100)}%`
                                : "URL exacta"}
                              )
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3 text-xs">
                      {item.canonicalUrl ? (
                        <a
                          href={item.canonicalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-mono text-[11px] text-sky-300 hover:underline max-w-xl"
                        >
                          {item.canonicalUrl}
                        </a>
                      ) : (
                        <span className="text-slate-500">URL no disponible</span>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <form action={evaluateAction}>
                          <input type="hidden" name="newsItemId" value={item.id} />
                          <input type="hidden" name="forceReevaluate" value="true" />
                          <button
                            type="submit"
                            disabled={isEvaluating}
                            className="rounded-xl border border-amber-300/35 bg-amber-300/10 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-300/20 disabled:opacity-50"
                          >
                            {ev ? "Reevaluar (nueva versión)" : "Evaluar noticia"}
                          </button>
                        </form>

                        <Link
                          href={ADMIN_DOSSIERS_PATH}
                          className="rounded-xl border border-sky-300/35 bg-sky-300/10 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-300/20"
                        >
                          Abrir en Expedientes (US-007) →
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 2: EVALUACIÓN, PESOS VERSIONADOS Y RÚBRICA (US-011) */}
      {activeTab === "evaluation" ? (
        <section aria-label="Configuración de pesos y rúbrica de evaluación editorial" className="space-y-6">
          <div className="rounded-2xl border border-white/10 bg-[#111c2e] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Pesos configurables de las 7 dimensiones (versión activa: v
                  {snapshot.activeWeightConfig?.versionNumber ?? 1})
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Cada ajuste crea una nueva versión inmutable en{" "}
                  <code className="text-sky-300">editorial_evaluation_weight_configs</code> y queda
                  registrado en auditoría. Los pesos deben sumar exactamente 100%.
                </p>
              </div>

              <form action={evaluateAction}>
                <input type="hidden" name="forceReevaluate" value="true" />
                <button
                  type="submit"
                  disabled={isEvaluating || snapshot.totals.uniqueItems === 0}
                  className="rounded-xl border border-amber-300/40 bg-amber-300/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-300/25 disabled:opacity-50"
                >
                  {isEvaluating ? "Reevaluando…" : "Reevaluar toda la bandeja"}
                </button>
              </form>
            </div>

            {weightsState.message ? (
              <p
                role={weightsState.status === "success" ? "status" : "alert"}
                className={
                  weightsState.status === "success"
                    ? "text-xs text-emerald-300"
                    : "text-xs text-rose-300"
                }
              >
                {weightsState.message}
              </p>
            ) : null}

            <form action={saveWeightsAction} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {EVALUATION_DIMENSIONS.map((dim) => (
                  <label
                    key={dim}
                    className="rounded-xl border border-white/10 bg-[#0b1220] p-3 text-xs space-y-1.5"
                  >
                    <span className="block font-semibold text-slate-100">
                      {EVALUATION_DIMENSION_LABELS[dim].shortLabel}
                    </span>
                    <span className="block text-[11px] text-slate-400">
                      {EVALUATION_DIMENSION_LABELS[dim].description}
                    </span>
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="number"
                        name={`weight_${dim}`}
                        min={0}
                        max={100}
                        step={1}
                        required
                        value={draftWeightsPct[dim]}
                        onChange={(e) =>
                          setDraftWeightsPct((prev) => ({
                            ...prev,
                            [dim]: Number(e.target.value),
                          }))
                        }
                        className="w-20 rounded-lg border border-white/15 bg-[#111c2e] px-2.5 py-1.5 font-mono text-sm text-amber-200"
                      />
                      <span className="text-slate-400">%</span>
                    </div>
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b1220] p-3 text-xs">
                <span>
                  Suma actual de pesos:{" "}
                  <strong
                    className={
                      Math.abs(draftWeightSumPct - 100) <= 0.5
                        ? "font-mono text-emerald-300"
                        : "font-mono text-rose-300"
                    }
                  >
                    {draftWeightSumPct}%
                  </strong>{" "}
                  (objetivo: 100%)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraftWeightsPct(
                      Object.fromEntries(
                        EVALUATION_DIMENSIONS.map((k) => [
                          k,
                          Math.round(DEFAULT_EVALUATION_WEIGHTS[k] * 100),
                        ]),
                      ) as Record<EvaluationDimensionKey, number>,
                    )
                  }
                  className="text-sky-300 hover:underline"
                >
                  Restablecer pesos base v1
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300" htmlFor="changeReason">
                  Motivo editorial del cambio (obligatorio para trazabilidad)
                </label>
                <input
                  id="changeReason"
                  name="changeReason"
                  required
                  minLength={8}
                  placeholder="Ej. Priorizar impacto social y urgencia por temporada de lluvias en Querétaro y CDMX."
                  className="w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSavingWeights || Math.abs(draftWeightSumPct - 100) > 0.5}
                  className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-50"
                >
                  {isSavingWeights
                    ? "Versionando pesos…"
                    : "Guardar nueva versión de pesos"}
                </button>
              </div>
            </form>
          </div>

          {/* Historial inmutable de versiones de pesos */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Historial versionado de pesos editoriales
            </h3>
            {snapshot.weightConfigHistory.length === 0 ? (
              <p className="text-xs text-slate-400">
                Sin configuraciones versionadas todavía.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0b1220]">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="p-3">Versión</th>
                      <th className="p-3">Estado</th>
                      <th className="p-3">Distribución (%)</th>
                      <th className="p-3">Motivo del cambio</th>
                      <th className="p-3">Fecha</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {snapshot.weightConfigHistory.map((cfg) => (
                      <tr key={cfg.id} className="text-slate-200">
                        <td className="p-3 font-mono font-semibold text-amber-200">
                          v{cfg.versionNumber}
                        </td>
                        <td className="p-3">
                          {cfg.isActive ? (
                            <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                              Activa
                            </span>
                          ) : (
                            <span className="text-slate-400">Histórica</span>
                          )}
                        </td>
                        <td className="p-3 font-mono text-[11px] text-slate-300">
                          {EVALUATION_DIMENSIONS.map(
                            (k) =>
                              `${EVALUATION_DIMENSION_LABELS[k].shortLabel.slice(0, 4)}:${Math.round(cfg.weights[k] * 100)}%`,
                          ).join(" · ")}
                        </td>
                        <td className="p-3">{cfg.changeReason}</td>
                        <td className="p-3 whitespace-nowrap text-slate-400">
                          {formatTimestamp(cfg.createdAt, timezone)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Rúbrica explícita de 7 dimensiones */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Rúbrica editorial explícita (0–100 por dimensión)
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              {EVALUATION_RUBRIC.map((dim) => (
                <article
                  key={dim.key}
                  className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-4 text-xs"
                >
                  <p className="font-semibold text-amber-200">{dim.label}</p>
                  <ul className="mt-2 space-y-1 text-slate-300">
                    {dim.bands.map((band) => (
                      <li key={band.range}>
                        <strong className="font-mono text-slate-100">{band.range}:</strong>{" "}
                        {band.criteria}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* TAB 3: FUENTES CONECTADAS */}
      {activeTab === "sources" ? (
        <section aria-label="Fuentes de noticias conectadas" className="space-y-6">
          <form
            action={createSourceAction}
            className="space-y-4 rounded-2xl border border-white/10 bg-[#111c2e] p-5"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Conectar fuente de información configurable
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Registra feeds RSS, APIs JSON de noticias o sitios web permitidos con cobertura,
                temáticas, calendario cron y límite horario de consultas.
              </p>
            </div>

            {sourceState.message ? (
              <p
                role="status"
                className={
                  sourceState.status === "success"
                    ? "text-xs text-emerald-300"
                    : "text-xs text-rose-300"
                }
              >
                {sourceState.message}
              </p>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input name="name" required placeholder="Nombre del medio / fuente *" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="slug" required placeholder="slug-unico (ej. rss-queretaro-movilidad) *" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="baseUrl" type="url" required placeholder="https://medio.mx/rss.xml *" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <select name="sourceType" defaultValue="rss" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {NEWS_SOURCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select name="regionScope" defaultValue="mexico" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {NEWS_REGIONS.map((r) => <option key={r} value={r}>{REGION_LABELS[r]}</option>)}
              </select>
              <select name="reliabilityTier" defaultValue="standard" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {SOURCE_RELIABILITY_TIERS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <input name="scheduleCron" defaultValue="0 */2 * * *" placeholder="Calendario cron (ej. 0 */2 * * *)" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="rateLimitPerHour" type="number" min={1} max={1000} defaultValue={60} placeholder="Límite por hora" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <select name="topics" defaultValue="general" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {NEWS_TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isCreatingSource}
                className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-60"
              >
                {isCreatingSource ? "Guardando fuente…" : "Conectar fuente"}
              </button>
            </div>
          </form>

          {toggleState.message ? (
            <p role="status" className="text-xs text-sky-300">
              {toggleState.message}
            </p>
          ) : null}

          <div className="space-y-3">
            {snapshot.sources.map((src) => (
              <article
                key={src.id}
                className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm text-slate-100">{src.name}</strong>
                      <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-amber-200">
                        {src.sourceType}
                      </span>
                      <span className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-emerald-200">
                        {REGION_LABELS[src.regionScope]}
                      </span>
                      <span className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-slate-400">
                        Cron: {src.scheduleCron ?? "manual"} · Rate: {src.rateLimitPerHour}/h
                      </span>
                    </div>
                    {src.baseUrl ? (
                      <p className="mt-1 font-mono text-[11px] text-sky-300 break-all">
                        {src.baseUrl}
                      </p>
                    ) : null}
                    <p className="mt-1 text-slate-400">
                      Última consulta: {formatTimestamp(src.lastConsultedAt, timezone)} · Estado:{" "}
                      <strong className="text-slate-200">{src.lastFetchStatus ?? "sin corridas"}</strong>
                    </p>
                    {src.lastError ? (
                      <p className="mt-1 text-rose-300">Último error: {src.lastError}</p>
                    ) : null}
                  </div>

                  <form action={toggleSourceAction}>
                    <input type="hidden" name="sourceId" value={src.id} />
                    <input type="hidden" name="isActive" value={src.isActive ? "false" : "true"} />
                    <button
                      type="submit"
                      disabled={isToggling}
                      className={
                        src.isActive
                          ? "rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
                          : "rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
                      }
                    >
                      {src.isActive ? "Pausar fuente" : "Activar fuente"}
                    </button>
                  </form>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {/* TAB 4: CORRIDAS Y BITÁCORA */}
      {activeTab === "runs" ? (
        <section aria-label="Corridas y bitácora de captura" className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-slate-100">
              Jobs de captura (production_jobs · news_research)
            </h2>
            {snapshot.recentJobs.length === 0 ? (
              <p className="text-xs text-slate-400">Sin corridas registradas aún.</p>
            ) : (
              snapshot.recentJobs.map((job) => (
                <article
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111c2e]/80 p-4 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-amber-200">
                      {job.status.toUpperCase()} · intento {job.attemptCount}/{job.maxAttempts} · {job.id.slice(0, 8)}…
                    </p>
                    <p className="mt-1 text-slate-300">
                      Inicio: {formatTimestamp(job.startedAt ?? job.createdAt, timezone)}
                    </p>
                    {job.errorMessage ? (
                      <p className="mt-1 text-rose-300">{job.errorMessage}</p>
                    ) : null}
                  </div>

                  {job.isResumable ? (
                    <form action={runAction}>
                      <input type="hidden" name="resumeJobId" value={job.id} />
                      <input type="hidden" name="cacheTtlMinutes" value="0" />
                      <button
                        type="submit"
                        disabled={isRunning}
                        className="rounded-xl bg-amber-300 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-50"
                      >
                        Reanudar fuentes fallidas
                      </button>
                    </form>
                  ) : null}
                </article>
              ))
            )}
          </div>

          <div className="space-y-3">
            <h2 className="text-base font-semibold text-slate-100">
              Bitácora inmutable por fuente (news_source_fetch_logs)
            </h2>
            {snapshot.fetchLogs.length === 0 ? (
              <p className="text-xs text-slate-400">Sin registros de captura todavía.</p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0b1220]">
                <table className="w-full min-w-[740px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="p-3">Hora consulta</th>
                      <th className="p-3">Fuente</th>
                      <th className="p-3">Estado</th>
                      <th className="p-3">Ítems (leídos/nuevos/dup.)</th>
                      <th className="p-3">Costo</th>
                      <th className="p-3">Detalle / Causa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {snapshot.fetchLogs.map((log) => (
                      <tr key={log.id} className="text-slate-200">
                        <td className="p-3 whitespace-nowrap text-slate-400">
                          {formatTimestamp(log.consultedAt, timezone)}
                        </td>
                        <td className="p-3 font-medium">{log.sourceName}</td>
                        <td className="p-3 font-mono">
                          {log.status}
                          {log.cacheHit ? " (cache)" : ""}
                        </td>
                        <td className="p-3">
                          {log.itemsFetched} / {log.itemsCreated} / {log.itemsDeduplicated}
                        </td>
                        <td className="p-3 font-mono">${log.costUsd.toFixed(4)}</td>
                        <td className="p-3 text-rose-200">
                          {log.errorMessage ?? (log.httpStatus ? `HTTP ${log.httpStatus}` : "OK")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
