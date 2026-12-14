"use client";

import Link from "next/link";
import { useActionState, useMemo, useState } from "react";
import { ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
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
}

type TabId = "items" | "sources" | "runs";

const REGION_LABELS: Record<NewsRegion, string> = {
  mexico: "México",
  queretaro: "Querétaro",
  cdmx: "CDMX",
  edomex: "Estado de México",
  internacional: "Internacional",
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
}: NewsCenterWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<TabId>("items");
  const [regionFilter, setRegionFilter] = useState<string>("");
  const [topicFilter, setTopicFilter] = useState<string>("");
  const [mediaFilter, setMediaFilter] = useState<string>("");
  const [dateFilter, setDateFilter] = useState<string>("");
  const [queryFilter, setQueryFilter] = useState<string>("");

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

  const filteredItems = useMemo(() => {
    return snapshot.items.filter((item) => {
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
          item.mediaOutlet.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [
    snapshot.items,
    regionFilter,
    topicFilter,
    mediaFilter,
    dateFilter,
    queryFilter,
  ]);

  const tabs: Array<{ id: TabId; label: string; count: number }> = [
    { id: "items", label: "Noticias recopiladas", count: filteredItems.length },
    { id: "sources", label: "Fuentes conectadas", count: snapshot.sources.length },
    { id: "runs", label: "Corridas y bitácora", count: snapshot.fetchLogs.length },
  ];

  return (
    <div className="space-y-8">
      <aside className="rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.06] p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300">
          Fase 2 · Redacción digital semiautomatizada · US-010
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-200">
          El agente recopila y normaliza noticias en esquema <code className="text-emerald-200">NoticiaRaw</code>{" "}
          desde fuentes conectadas para las cinco coberturas, agrupa duplicados y registra{" "}
          <code className="text-emerald-200">hora_consulta</code> y errores por fuente. Si un dato no
          existe en la fuente se marca como <code className="text-amber-200">no_disponible</code>.{" "}
          <strong>Ningún ítem se aprueba ni se publica automáticamente.</strong>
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

      {/* Acciones rápidas de captura bajo demanda */}
      <section className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Captura bajo demanda y control de corridas
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Fuentes activas: <strong className="text-slate-200">{snapshot.totals.activeSources}</strong> ·
              Duplicados agrupados: <strong className="text-slate-200">{snapshot.totals.groupedDuplicates}</strong> ·
              Fallos (24h): <strong className="text-rose-300">{snapshot.totals.failedFetchesLast24h}</strong> ·
              Jobs reanudables: <strong className="text-amber-200">{snapshot.totals.resumableJobs}</strong> ·
              Costo acumulado: <strong className="text-sky-300">${snapshot.totals.totalRunCostUsd.toFixed(4)} USD</strong>
            </p>
          </div>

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

        {runState.message ? (
          <p
            role={runState.status === "success" ? "status" : "alert"}
            className={
              runState.status === "success"
                ? "mt-3 text-xs text-emerald-300"
                : "mt-3 text-xs text-rose-300"
            }
          >
            {runState.message}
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

      {/* TAB 1: NOTICIAS RECOPILADAS */}
      {activeTab === "items" ? (
        <section aria-label="Noticias recopiladas y filtrables" className="space-y-5">
          {/* Filtros */}
          <div className="grid gap-3 rounded-2xl border border-white/10 bg-[#111c2e]/70 p-4 sm:grid-cols-2 lg:grid-cols-5">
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
              aria-label="Buscar por título o resumen"
              value={queryFilter}
              onChange={(e) => setQueryFilter(e.target.value)}
              placeholder="Buscar titular o resumen…"
              className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
              <p className="text-base font-semibold text-slate-100">
                No hay noticias recopiladas que coincidan con los filtros actuales.
              </p>
              <p className="mt-2 text-xs text-slate-400">
                Conecta fuentes activas por cobertura y ejecuta una captura bajo demanda o programada.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredItems.map((item) => (
                <article
                  key={item.id}
                  className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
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
                        <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-slate-400">
                          Idioma: {item.languageCode}
                        </span>
                        {item.duplicateCount > 0 ? (
                          <span className="rounded-md border border-amber-300/35 bg-amber-300/10 px-2 py-0.5 font-semibold text-amber-200">
                            +{item.duplicateCount} duplicado{item.duplicateCount > 1 ? "s" : ""} agrupado{item.duplicateCount > 1 ? "s" : ""}
                          </span>
                        ) : null}
                      </div>

                      <h3 className="text-base font-semibold text-slate-100">{item.title}</h3>
                      <p className="text-xs leading-5 text-slate-300">{item.summary}</p>
                    </div>

                    <span className="rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-[11px] font-semibold text-amber-200">
                      gate: {item.selectionGate}
                    </span>
                  </div>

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

                    <Link
                      href={ADMIN_DOSSIERS_PATH}
                      className="rounded-xl border border-sky-300/35 bg-sky-300/10 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-300/20"
                    >
                      Abrir en Expedientes (US-007) →
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 2: FUENTES CONECTADAS */}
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

      {/* TAB 3: CORRIDAS Y BITÁCORA */}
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
