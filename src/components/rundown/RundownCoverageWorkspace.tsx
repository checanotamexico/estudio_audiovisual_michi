"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ADMIN_APPROVALS_PATH, ADMIN_DOSSIERS_PATH, ADMIN_NEWS_PATH } from "@/lib/auth/routes";
import { INITIAL_NEWS_ACTION_STATE, type NewsActionState } from "@/lib/news/schema";
import {
  ALTERNATIVE_TYPE_LABELS,
  DEFAULT_SECTION_COVERAGE_POLICY,
  type CoverageAlternativeType,
  type RundownCoverageSnapshot,
} from "@/lib/rundown/coverage";

type ActionFn = (
  prev: NewsActionState,
  formData: FormData,
) => Promise<NewsActionState>;

interface RundownCoverageWorkspaceProps {
  snapshot: RundownCoverageSnapshot;
  timezone: string;
  onRecordCoverage: ActionFn;
  onSavePolicy: ActionFn;
}

type TabId = "board" | "proposals" | "policy";

const ALT_TYPE_STYLES: Record<CoverageAlternativeType, string> = {
  contexto: "border-sky-400/40 bg-sky-400/15 text-sky-200",
  seguimiento: "border-indigo-400/40 bg-indigo-400/15 text-indigo-200",
  servicio_publico: "border-emerald-400/40 bg-emerald-400/15 text-emerald-200",
};

function formatTimestamp(iso: string, timezone: string): string {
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

export function RundownCoverageWorkspace({
  snapshot,
  timezone,
  onRecordCoverage,
  onSavePolicy,
}: RundownCoverageWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<TabId>("board");

  const [recordState, recordAction, isRecording] = useActionState(
    onRecordCoverage,
    INITIAL_NEWS_ACTION_STATE,
  );
  const [policyState, policyAction, isSavingPolicy] = useActionState(
    onSavePolicy,
    INITIAL_NEWS_ACTION_STATE,
  );

  const policy = snapshot.activePolicy ?? {
    versionNumber: 1,
    ...DEFAULT_SECTION_COVERAGE_POLICY,
  };

  const tabs: Array<{ id: TabId; label: string; count: number }> = [
    { id: "board", label: "Tablero de secciones", count: snapshot.sections.length },
    {
      id: "proposals",
      label: "Propuestas registradas en expediente",
      count: snapshot.recordedProposals.length,
    },
    {
      id: "policy",
      label: "Umbrales configurables",
      count: snapshot.policyHistory.length,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Banner de regla innegociable */}
      <aside className="rounded-2xl border border-indigo-400/30 bg-indigo-400/[0.06] p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">
          FR-10 · FR-11 · Política anti-relleno activa (v{policy.versionNumber})
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-200">
          Umbral vigente: al menos{" "}
          <strong>{policy.minQualifiedNewsPerSection} noticias calificadas</strong> por sección
          (prioridad ≥ <strong>{policy.minCompositePriority}</strong>, confiabilidad ≥{" "}
          <strong>{policy.minReliabilityScore}</strong>, excluyendo{" "}
          <code className="text-amber-200">baja_confiabilidad</code> y{" "}
          <code className="text-rose-200">verificacion_insuficiente</code>).{" "}
          <strong>
            El agente nunca inventa noticias ni afirmaciones sin fuente y nunca aprueba la escaleta.
          </strong>
        </p>
      </aside>

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          <p className="font-semibold">Error al consultar el control de escaleta</p>
          <p className="mt-1 text-xs opacity-90">{snapshot.errorMessage}</p>
        </div>
      ) : null}

      {/* Resumen numérico y acción rápida */}
      <section className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Secciones</p>
              <p className="mt-1 text-2xl font-semibold text-slate-100">
                {snapshot.totals.totalSections}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-rose-300">
                Cobertura insuficiente
              </p>
              <p className="mt-1 text-2xl font-semibold text-rose-200">
                {snapshot.totals.insufficientSections}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-emerald-300">
                Cobertura suficiente
              </p>
              <p className="mt-1 text-2xl font-semibold text-emerald-200">
                {snapshot.totals.sufficientSections}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-amber-200">
                Propuestas registradas
              </p>
              <p className="mt-1 text-2xl font-semibold text-amber-200">
                {snapshot.totals.recordedProposalsCount}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form action={recordAction}>
              <button
                type="submit"
                disabled={isRecording || snapshot.totals.insufficientSections === 0}
                className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200 disabled:opacity-50"
              >
                {isRecording
                  ? "Registrando propuestas…"
                  : "Registrar propuestas en expediente (US-013)"}
              </button>
            </form>
            <Link
              href={ADMIN_NEWS_PATH}
              className="rounded-xl border border-white/15 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.06]"
            >
              Ir a Centro de noticias
            </Link>
            <Link
              href={ADMIN_APPROVALS_PATH}
              className="rounded-xl border border-amber-300/35 bg-amber-300/10 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-300/20"
            >
              Aprobaciones (US-008) →
            </Link>
          </div>
        </div>

        {recordState.message ? (
          <p
            role={recordState.status === "success" ? "status" : "alert"}
            className={
              recordState.status === "success"
                ? "text-xs text-emerald-300"
                : "text-xs text-rose-300"
            }
          >
            {recordState.message}
          </p>
        ) : null}
      </section>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Vistas del control de escaleta"
        className="flex flex-wrap gap-2 border-b border-white/10 pb-3"
      >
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
            <span className="rounded-full bg-black/20 px-2 py-0.5 text-[11px]">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* TAB 1: TABLERO DE SECCIONES */}
      {activeTab === "board" ? (
        <section aria-label="Estado de cobertura por sección" className="space-y-5">
          {snapshot.sections.map((sec) => {
            const isInsufficient = sec.coverage_status === "cobertura_insuficiente";
            return (
              <article
                key={sec.section_key}
                className={
                  isInsufficient
                    ? "space-y-4 rounded-2xl border border-rose-400/40 bg-[#111c2e]/95 p-5"
                    : "space-y-3 rounded-2xl border border-emerald-400/25 bg-[#111c2e]/85 p-5"
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold text-slate-100">
                        {sec.section_label}
                      </h2>
                      {isInsufficient ? (
                        <span className="rounded-full border border-rose-400/50 bg-rose-500/20 px-3 py-0.5 text-xs font-semibold text-rose-200">
                          ⚠ cobertura insuficiente
                        </span>
                      ) : (
                        <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-0.5 text-xs font-semibold text-emerald-200">
                          ✓ cobertura suficiente
                        </span>
                      )}
                      <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        Calificadas: {sec.qualified_news_count} · Débiles: {sec.weak_news_count}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-slate-300">
                      {sec.coverage_reason}
                    </p>
                  </div>

                  {isInsufficient ? (
                    <form action={recordAction}>
                      <input type="hidden" name="sectionKey" value={sec.section_key} />
                      <button
                        type="submit"
                        disabled={isRecording}
                        className="rounded-xl border border-amber-300/40 bg-amber-300/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-300/25 disabled:opacity-50"
                      >
                        Registrar propuesta de esta sección
                      </button>
                    </form>
                  ) : (
                    <span className="rounded-lg border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 text-[11px] text-emerald-200">
                      Control anti-relleno inactivo (sección suficiente)
                    </span>
                  )}
                </div>

                {/* Alternativas etiquetadas cuando cobertura insuficiente */}
                {isInsufficient && sec.alternatives.length > 0 ? (
                  <div className="space-y-3">
                    <p className="text-xs font-semibold text-amber-200">
                      Alternativas propuestas sin inventar noticias ({sec.alternatives.length}):
                    </p>
                    <div className="grid gap-3 md:grid-cols-3">
                      {sec.alternatives.map((alt, idx) => (
                        <div
                          key={idx}
                          className="space-y-2 rounded-xl border border-white/10 bg-[#0b1220] p-4 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-md border px-2 py-0.5 font-semibold ${ALT_TYPE_STYLES[alt.tipo]}`}
                            >
                              {ALTERNATIVE_TYPE_LABELS[alt.tipo]}
                            </span>
                            <span className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] text-slate-300">
                              {alt.etiqueta_origen === "basada_en_fuentes"
                                ? "Basada en fuentes"
                                : "Sugerencia editorial"}
                            </span>
                          </div>
                          <h3 className="font-semibold text-slate-100">{alt.titulo}</h3>
                          <p className="leading-5 text-slate-300">{alt.justificacion}</p>
                          <p className="leading-5 text-slate-400">
                            <strong className="text-slate-200">Guía:</strong> {alt.guia_editorial}
                          </p>
                          {alt.fuentes_respaldo.length > 0 ? (
                            <div className="pt-1 text-[11px] text-sky-300 space-y-0.5">
                              {alt.fuentes_respaldo.map((f, fIdx) => (
                                <a
                                  key={fIdx}
                                  href={f.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block truncate font-mono hover:underline"
                                >
                                  ↗ {f.medio}: {f.url}
                                </a>
                              ))}
                            </div>
                          ) : (
                            <p className="text-[10px] text-amber-200/80">
                              Sin afirmaciones factuales (requiere documentación previa a guion).
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Propuesta de reducción de cápsula y redistribución de tiempo */}
                {isInsufficient && sec.duration_reduction_proposal ? (
                  <div className="rounded-xl border border-amber-300/35 bg-amber-400/[0.06] p-4 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-amber-200">
                        Propuesta de reducción de cápsula y redistribución de tiempo
                      </p>
                      <span className="rounded-full border border-amber-300/40 bg-amber-300/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-amber-100">
                        sujeta a aprobación humana ({sec.approval_gate})
                      </span>
                    </div>
                    <p className="text-slate-200">
                      Duración original:{" "}
                      <strong className="font-mono">
                        {sec.duration_reduction_proposal.duracion_original_sec}s
                      </strong>{" "}
                      → Duración resultante:{" "}
                      <strong className="font-mono text-amber-200">
                        {sec.duration_reduction_proposal.duracion_resultante_sec}s
                      </strong>{" "}
                      (liberados:{" "}
                      <strong className="font-mono text-emerald-300">
                        {sec.duration_reduction_proposal.segundos_liberados}s
                      </strong>
                      )
                    </p>
                    <ul className="space-y-1 text-slate-300">
                      {sec.duration_reduction_proposal.redistribucion_sugerida.map(
                        (target, idx) => (
                          <li key={idx}>
                            •{" "}
                            <strong className="text-emerald-200">
                              +{target.segundos_asignados}s → {target.section_label}:
                            </strong>{" "}
                            {target.motivo}
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      ) : null}

      {/* TAB 2: PROPUESTAS REGISTRADAS */}
      {activeTab === "proposals" ? (
        <section aria-label="Historial de propuestas sin relleno" className="space-y-4">
          {snapshot.recordedProposals.length === 0 ? (
            <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-xs text-slate-400">
              Aún no se han registrado propuestas de control sin relleno en la base de datos.
            </p>
          ) : (
            snapshot.recordedProposals.map((prop) => (
              <article
                key={prop.id}
                className="space-y-2 rounded-2xl border border-white/10 bg-[#111c2e]/85 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-slate-100">{prop.sectionLabel}</strong>
                    <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] text-rose-200">
                      {prop.coverageStatus}
                    </span>
                    <span className="rounded border border-amber-300/35 bg-amber-300/10 px-2 py-0.5 font-mono text-[11px] text-amber-200">
                      gate: {prop.approvalGate}
                    </span>
                    <span className="text-slate-400">Política v{prop.policyVersion}</span>
                  </div>
                  <span className="text-slate-400">
                    {prop.generatedByLabel} · {formatTimestamp(prop.createdAt, timezone)}
                  </span>
                </div>
                <p className="text-slate-300">{prop.coverageReason}</p>
                <p className="text-[11px] text-slate-400">
                  Alternativas: {prop.alternatives.map((a) => ALTERNATIVE_TYPE_LABELS[a.tipo]).join(", ")}
                  {prop.durationReductionProposal
                    ? ` · Reducción sugerida: ${prop.durationReductionProposal.duracion_original_sec}s → ${prop.durationReductionProposal.duracion_resultante_sec}s`
                    : ""}
                </p>
                {prop.dossierId ? (
                  <Link
                    href={`${ADMIN_DOSSIERS_PATH}/${prop.dossierId}`}
                    className="inline-block text-sky-300 hover:underline"
                  >
                    Ver expediente vinculado →
                  </Link>
                ) : null}
              </article>
            ))
          )}
        </section>
      ) : null}

      {/* TAB 3: UMBRALES CONFIGURABLES */}
      {activeTab === "policy" ? (
        <section aria-label="Configuración de umbrales de cobertura" className="space-y-6">
          <form
            action={policyAction}
            className="space-y-4 rounded-2xl border border-white/10 bg-[#111c2e] p-5 text-xs"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Configurar umbrales de cobertura por sección (versión activa: v{policy.versionNumber})
              </h2>
              <p className="mt-1 text-slate-400">
                Cada cambio crea una nueva versión inmutable en{" "}
                <code className="text-sky-300">editorial_section_coverage_policies</code> y queda
                registrado en auditoría.
              </p>
            </div>

            {policyState.message ? (
              <p
                role={policyState.status === "success" ? "status" : "alert"}
                className={
                  policyState.status === "success"
                    ? "text-emerald-300"
                    : "text-rose-300"
                }
              >
                {policyState.message}
              </p>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-1">
                <span className="text-slate-400">Mín. noticias calificadas / sección</span>
                <input
                  name="minQualifiedNewsPerSection"
                  type="number"
                  min={1}
                  max={20}
                  defaultValue={policy.minQualifiedNewsPerSection}
                  className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Prioridad compuesta mínima (0–100)</span>
                <input
                  name="minCompositePriority"
                  type="number"
                  min={0}
                  max={100}
                  defaultValue={policy.minCompositePriority}
                  className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Confiabilidad mínima (0–100)</span>
                <input
                  name="minReliabilityScore"
                  type="number"
                  min={0}
                  max={100}
                  defaultValue={policy.minReliabilityScore}
                  className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Duración estándar cápsula (seg)</span>
                <input
                  name="defaultSectionDurationSec"
                  type="number"
                  min={30}
                  max={900}
                  defaultValue={policy.defaultSectionDurationSec}
                  className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Duración mínima reducida (seg)</span>
                <input
                  name="minReducedDurationSec"
                  type="number"
                  min={15}
                  max={885}
                  defaultValue={policy.minReducedDurationSec}
                  className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Factor de reducción (0.15–0.90)</span>
                <input
                  name="reductionRatio"
                  type="number"
                  step="0.05"
                  min={0.15}
                  max={0.9}
                  defaultValue={policy.reductionRatio}
                  className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 font-mono text-slate-100"
                />
              </label>
            </div>

            <input
              name="changeReason"
              required
              minLength={8}
              placeholder="Motivo del cambio de umbrales (obligatorio) *"
              className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-slate-100"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSavingPolicy}
                className="rounded-xl bg-amber-300 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-50"
              >
                {isSavingPolicy ? "Guardando versión…" : "Guardar nueva versión de política"}
              </button>
            </div>
          </form>

          {snapshot.policyHistory.length > 0 ? (
            <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0b1220]">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="p-3">Versión</th>
                    <th className="p-3">Estado</th>
                    <th className="p-3">Umbrales</th>
                    <th className="p-3">Motivo</th>
                    <th className="p-3">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {snapshot.policyHistory.map((cfg) => (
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
                        mín {cfg.minQualifiedNewsPerSection} · prio ≥ {cfg.minCompositePriority} ·
                        conf ≥ {cfg.minReliabilityScore} · {cfg.defaultSectionDurationSec}s→
                        {cfg.minReducedDurationSec}s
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
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
