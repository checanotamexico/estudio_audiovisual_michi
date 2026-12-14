"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { ADMIN_APPROVALS_PATH, ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
import {
  CLAIM_CLASSIFICATIONS,
  CLAIM_VERIFICATION_STATUSES,
  DOSSIER_EDITORIAL_STATUSES,
  DOSSIER_SOURCE_TYPES,
  EVIDENCE_REVIEW_STATUSES,
  EVIDENCE_TYPES,
  SOURCE_AVAILABILITY_STATUSES,
  SOURCE_RELIABILITY_TIERS,
  VERIFICATION_RESULTS,
  type ClaimClassification,
  type DossierDetailSnapshot,
} from "@/lib/dossier/types";
import {
  INITIAL_DOSSIER_ACTION_STATE,
  type DossierActionState,
} from "@/lib/dossier/validation";

type ActionFn = (
  prev: DossierActionState,
  formData: FormData,
) => Promise<DossierActionState>;

interface DossierDetailWorkspaceProps {
  snapshot: DossierDetailSnapshot;
  timezone: string;
  onAddSource: ActionFn;
  onAddClaim: ActionFn;
  onAddEvidence: ActionFn;
  onAddVerification: ActionFn;
  onCreateVersion: ActionFn;
  onCreateCorrection: ActionFn;
}

type TabId = "sources" | "claims" | "verifications" | "history" | "production";

const CLASSIFICATION_LABELS: Record<ClaimClassification, { label: string; style: string }> = {
  fact: { label: "Hecho comprobado", style: "border-emerald-400/35 bg-emerald-500/10 text-emerald-200" },
  statement: { label: "Declaración atribuida", style: "border-sky-400/35 bg-sky-500/10 text-sky-200" },
  version: { label: "Versión de una fuente", style: "border-indigo-400/35 bg-indigo-500/10 text-indigo-200" },
  opinion: { label: "Opinión / interpretación", style: "border-purple-400/35 bg-purple-500/10 text-purple-200" },
  pending_verification: { label: "Pendiente de verificación", style: "border-amber-300/35 bg-amber-300/10 text-amber-200" },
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

export function DossierDetailWorkspace({
  snapshot,
  timezone,
  onAddSource,
  onAddClaim,
  onAddEvidence,
  onAddVerification,
  onCreateVersion,
  onCreateCorrection,
}: DossierDetailWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<TabId>("sources");

  const [sourceState, sourceAction, isAddingSource] = useActionState(
    onAddSource,
    INITIAL_DOSSIER_ACTION_STATE,
  );
  const [claimState, claimAction, isAddingClaim] = useActionState(
    onAddClaim,
    INITIAL_DOSSIER_ACTION_STATE,
  );
  const [evidenceState, evidenceAction, isAddingEvidence] = useActionState(
    onAddEvidence,
    INITIAL_DOSSIER_ACTION_STATE,
  );
  const [verificationState, verificationAction, isAddingVerification] = useActionState(
    onAddVerification,
    INITIAL_DOSSIER_ACTION_STATE,
  );
  const [versionState, versionAction, isCreatingVersion] = useActionState(
    onCreateVersion,
    INITIAL_DOSSIER_ACTION_STATE,
  );
  const [correctionState, correctionAction, isCreatingCorrection] = useActionState(
    onCreateCorrection,
    INITIAL_DOSSIER_ACTION_STATE,
  );

  if (!snapshot.dossier || !snapshot.integrity) {
    return (
      <div className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-6 text-sm text-rose-100">
        {snapshot.errorMessage ?? "No fue posible cargar este expediente editorial."}
      </div>
    );
  }

  const { dossier, integrity } = snapshot;

  const tabs: Array<{ id: TabId; label: string; count: number }> = [
    { id: "sources", label: "Fuentes", count: snapshot.sources.length },
    { id: "claims", label: "Afirmaciones y Evidencias", count: snapshot.claims.length + snapshot.evidences.length },
    { id: "verifications", label: "Verificaciones y Contrastes", count: snapshot.verifications.length },
    { id: "history", label: "Versiones y Correcciones", count: snapshot.versions.length + snapshot.corrections.length },
    { id: "production", label: "Producción y Auditoría", count: snapshot.productionEditions.length },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={ADMIN_DOSSIERS_PATH}
          className="text-xs font-medium text-sky-300 hover:text-sky-200"
        >
          ← Volver a expedientes editoriales
        </Link>
        <Link
          href={ADMIN_APPROVALS_PATH}
          className="rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-[11px] font-medium text-amber-200 transition hover:bg-amber-300/20"
        >
          Publicación deshabilitada aquí · Ir a aprobaciones (US-008) →
        </Link>
      </div>

      {/* Encabezado documental */}
      <section className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-white/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-amber-200">
                {dossier.dossierCode}
              </span>
              <span className="rounded-md border border-sky-300/30 bg-sky-400/10 px-2 py-0.5 font-mono text-xs font-semibold text-sky-200">
                Versión vigente v{dossier.currentVersionNumber}
              </span>
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-slate-300">
                Estado: {dossier.editorialStatus}
              </span>
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-slate-400">
                Selección mesa: {dossier.newsSelectionGate}
              </span>
            </div>

            <h1 className="text-2xl font-semibold text-slate-100 md:text-3xl">
              {dossier.title}
            </h1>
            <p className="max-w-3xl text-sm leading-6 text-slate-300">{dossier.summary}</p>
            {dossier.contextNotes ? (
              <p className="max-w-3xl text-xs leading-5 text-slate-400">
                <strong className="text-slate-200">Contexto:</strong> {dossier.contextNotes}
              </p>
            ) : null}
          </div>

          <dl className="min-w-[240px] space-y-1.5 rounded-xl border border-white/10 bg-[#0b1220] p-4 text-xs">
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-slate-400">Responsable</dt>
              <dd className="font-medium text-slate-100">{dossier.ownerAdminName}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-slate-400">Categoría / Región</dt>
              <dd className="text-slate-200">{dossier.category} · {dossier.regionScope}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-slate-400">Creado / Actualizado</dt>
              <dd className="text-slate-300">
                {formatTimestamp(dossier.createdAt, timezone)}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-slate-400">SHA-256 versión vigente</dt>
              <dd className="break-all font-mono text-[10px] text-amber-200">
                {dossier.currentVersionSha256}
              </dd>
            </div>
          </dl>
        </div>

        {/* Alertas de integridad y pendientes */}
        {integrity.warnings.length > 0 ? (
          <div className="mt-5 rounded-xl border border-amber-300/30 bg-amber-400/[0.07] p-4 text-xs text-amber-100">
            <p className="font-semibold text-amber-200">
              Elementos pendientes de revisión o contraste editorial
            </p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              {integrity.warnings.map((warning, idx) => (
                <li key={idx}>{warning}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mt-5 rounded-xl border border-emerald-400/30 bg-emerald-500/[0.07] p-4 text-xs text-emerald-100">
            Todas las afirmaciones del expediente cuentan con respaldo verificado sin contradicciones abiertas.
          </div>
        )}
      </section>

      {/* Pestañas */}
      <div role="tablist" aria-label="Secciones del expediente editorial" className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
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

      {/* TAB 1: FUENTES */}
      {activeTab === "sources" ? (
        <section aria-label="Fuentes consultadas" className="space-y-6">
          <form action={sourceAction} className="space-y-4 rounded-2xl border border-white/10 bg-[#111c2e] p-5">
            <input type="hidden" name="dossierId" value={dossier.id} />
            <h2 className="text-base font-semibold text-slate-100">Registrar fuente consultada</h2>
            <p className="text-xs text-slate-400">
              La URL original y la fecha de consulta se conservan de forma inmutable aunque la página cambie después.
            </p>
            {sourceState.message ? (
              <p role="status" className={sourceState.status === "success" ? "text-xs text-emerald-300" : "text-xs text-rose-300"}>
                {sourceState.message}
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input name="sourceName" required placeholder="Nombre de la fuente o medio *" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="sourceUrl" type="url" placeholder="https://url-original.ejemplo/nota" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <select name="sourceType" defaultValue="official" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {DOSSIER_SOURCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input name="authorOrEntity" placeholder="Autor o entidad responsable" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <select name="reliabilityTier" defaultValue="standard" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {SOURCE_RELIABILITY_TIERS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              <select name="availabilityStatus" defaultValue="available" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {SOURCE_AVAILABILITY_STATUSES.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <textarea name="excerpt" required rows={2} placeholder="Extracto o descripción de la información relevante *" className="sm:col-span-2 lg:col-span-3 rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="editorNotes" placeholder="Observaciones del editor (opcional)" className="sm:col-span-2 lg:col-span-3 rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={isAddingSource} className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-60">
                {isAddingSource ? "Guardando fuente…" : "Registrar fuente"}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {snapshot.sources.length === 0 ? (
              <p className="text-xs text-slate-400">Aún no hay fuentes registradas en este expediente.</p>
            ) : (
              snapshot.sources.map((src) => (
                <article key={src.id} className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm text-slate-100">{src.sourceName}</strong>
                      <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-amber-200">{src.sourceType}</span>
                      <span className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-slate-300">Confiabilidad: {src.reliabilityTier}</span>
                      <span className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-slate-400">Disponibilidad: {src.availabilityStatus}</span>
                    </div>
                    <span className="text-slate-400">Consultada: {formatTimestamp(src.consultedAt, timezone)}</span>
                  </div>
                  {src.sourceUrl ? (
                    <p className="mt-1.5 break-all font-mono text-[11px] text-sky-300">{src.sourceUrl}</p>
                  ) : null}
                  {src.authorOrEntity ? (
                    <p className="mt-1 text-slate-400">Autor/Entidad: <span className="text-slate-200">{src.authorOrEntity}</span></p>
                  ) : null}
                  <p className="mt-2 leading-5 text-slate-200">{src.excerpt}</p>
                  {src.editorNotes ? (
                    <p className="mt-1.5 text-slate-400">Obs.: {src.editorNotes}</p>
                  ) : null}
                </article>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 2: AFIRMACIONES Y EVIDENCIAS */}
      {activeTab === "claims" ? (
        <section aria-label="Afirmaciones clasificadas y evidencias" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Form Afirmación */}
            <form action={claimAction} className="space-y-3 rounded-2xl border border-white/10 bg-[#111c2e] p-5">
              <input type="hidden" name="dossierId" value={dossier.id} />
              <h2 className="text-base font-semibold text-slate-100">Clasificar elemento informativo</h2>
              {claimState.message ? (
                <p role="status" className={claimState.status === "success" ? "text-xs text-emerald-300" : "text-xs text-rose-300"}>
                  {claimState.message}
                </p>
              ) : null}
              <textarea name="claimText" required rows={2} placeholder="Afirmación, dato o declaración a clasificar *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <div className="grid gap-3 sm:grid-cols-2">
                <select name="classification" defaultValue="pending_verification" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                  {CLAIM_CLASSIFICATIONS.map((c) => <option key={c} value={c}>{CLASSIFICATION_LABELS[c].label}</option>)}
                </select>
                <select name="verificationStatus" defaultValue="pending" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                  {CLAIM_VERIFICATION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <input name="attribution" placeholder="Atribución (obligatoria para declaración, versión u opinión)" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <button type="submit" disabled={isAddingClaim} className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-60">
                {isAddingClaim ? "Guardando…" : "Registrar afirmación"}
              </button>
            </form>

            {/* Form Evidencia */}
            <form action={evidenceAction} className="space-y-3 rounded-2xl border border-white/10 bg-[#111c2e] p-5">
              <input type="hidden" name="dossierId" value={dossier.id} />
              <h2 className="text-base font-semibold text-slate-100">Registrar evidencia documental</h2>
              {evidenceState.message ? (
                <p role="status" className={evidenceState.status === "success" ? "text-xs text-emerald-300" : "text-xs text-rose-300"}>
                  {evidenceState.message}
                </p>
              ) : null}
              <select name="sourceId" required className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                <option value="">Selecciona la fuente de respaldo *</option>
                {snapshot.sources.map((s) => <option key={s.id} value={s.id}>{s.sourceName}</option>)}
              </select>
              <select name="claimId" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                <option value="">Afirmación asociada (opcional)</option>
                {snapshot.claims.map((c) => <option key={c.id} value={c.id}>{c.claimText.slice(0, 80)}</option>)}
              </select>
              <div className="grid gap-3 sm:grid-cols-2">
                <select name="evidenceType" defaultValue="document" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                  {EVIDENCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <select name="reviewStatus" defaultValue="pending_review" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                  {EVIDENCE_REVIEW_STATUSES.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
              <textarea name="excerptOrData" required rows={2} placeholder="Fragmento exacto, cita o dato de evidencia *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="observations" placeholder="Observaciones de revisión (opcional)" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <button type="submit" disabled={isAddingEvidence || snapshot.sources.length === 0} className="rounded-xl bg-sky-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-200 disabled:opacity-50">
                {isAddingEvidence ? "Guardando…" : "Registrar evidencia"}
              </button>
            </form>
          </div>

          {/* Listado de afirmaciones */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-200">Elementos informativos clasificados</h3>
            {snapshot.claims.length === 0 ? (
              <p className="text-xs text-slate-400">Sin afirmaciones clasificadas todavía.</p>
            ) : (
              snapshot.claims.map((claim) => {
                const meta = CLASSIFICATION_LABELS[claim.classification];
                return (
                  <article key={claim.id} className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.style}`}>
                        {meta.label}
                      </span>
                      <span className={claim.hasVerifiedSupport ? "text-emerald-300 font-semibold" : "text-amber-300 font-semibold"}>
                        {claim.hasVerifiedSupport
                          ? `Respaldo humano verificado (${claim.supportingEvidenceCount})`
                          : "Pendiente de respaldo verificado"}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-slate-100">{claim.claimText}</p>
                    {claim.attribution ? (
                      <p className="mt-1 text-slate-300">Atribución: <strong>{claim.attribution}</strong></p>
                    ) : null}
                  </article>
                );
              })
            )}
          </div>

          {/* Listado de evidencias */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-200">Evidencias documentales</h3>
            {snapshot.evidences.length === 0 ? (
              <p className="text-xs text-slate-400">Sin evidencias registradas.</p>
            ) : (
              snapshot.evidences.map((ev) => (
                <article key={ev.id} className="rounded-2xl border border-white/10 bg-[#0b1220]/90 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sky-200">{ev.sourceName} · {ev.evidenceType}</span>
                    <span className="rounded border border-white/10 px-2 py-0.5 font-mono text-[11px] text-slate-200">
                      {ev.reviewStatus}
                    </span>
                  </div>
                  <p className="mt-2 text-slate-200">{ev.excerptOrData}</p>
                  {ev.observations ? <p className="mt-1 text-slate-400">Obs.: {ev.observations}</p> : null}
                </article>
              ))
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 3: VERIFICACIONES */}
      {activeTab === "verifications" ? (
        <section aria-label="Verificaciones y contraste de fuentes" className="space-y-6">
          <form action={verificationAction} className="space-y-3 rounded-2xl border border-white/10 bg-[#111c2e] p-5">
            <input type="hidden" name="dossierId" value={dossier.id} />
            <h2 className="text-base font-semibold text-slate-100">Registrar verificación y contraste</h2>
            {verificationState.message ? (
              <p role="status" className={verificationState.status === "success" ? "text-xs text-emerald-300" : "text-xs text-rose-300"}>
                {verificationState.message}
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-3">
              <input name="sourceUrl" type="url" required placeholder="URL consultada en el contraste *" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <select name="claimType" defaultValue="pending_verification" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {CLAIM_CLASSIFICATIONS.map((c) => <option key={c} value={c}>{CLASSIFICATION_LABELS[c].label}</option>)}
              </select>
              <select name="verificationResult" defaultValue="unconfirmed" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {VERIFICATION_RESULTS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <textarea name="excerptSummary" required rows={2} placeholder="Resumen del contraste realizado *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
            <div className="grid gap-3 sm:grid-cols-2">
              <input name="agreementsSummary" placeholder="Coincidencias entre fuentes" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="contradictionsSummary" placeholder="Contradicciones detectadas" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="editorialCriteria" placeholder="Criterio editorial aplicado" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="pendingItems" placeholder="Elementos aún pendientes de confirmar" className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
            </div>
            <button type="submit" disabled={isAddingVerification} className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-60">
              {isAddingVerification ? "Registrando verificación…" : "Registrar verificación"}
            </button>
          </form>

          <div className="space-y-3">
            {snapshot.verifications.map((ver) => (
              <article key={ver.id} className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold uppercase text-amber-200">
                    {ver.verificationResult} · {ver.claimType}
                  </span>
                  <span className="text-slate-400">
                    {ver.reviewerLabel} · {formatTimestamp(ver.consultedAt, timezone)}
                  </span>
                </div>
                <p className="mt-2 text-slate-200">{ver.excerptSummary}</p>
                {ver.agreementsSummary ? <p className="mt-1 text-emerald-200">Coincidencias: {ver.agreementsSummary}</p> : null}
                {ver.contradictionsSummary ? <p className="mt-1 text-rose-200">Contradicciones: {ver.contradictionsSummary}</p> : null}
                {ver.editorialCriteria ? <p className="mt-1 text-slate-300">Criterio: {ver.editorialCriteria}</p> : null}
                {ver.pendingItems ? <p className="mt-1 text-amber-200">Pendiente: {ver.pendingItems}</p> : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {/* TAB 4: VERSIONES Y CORRECCIONES */}
      {activeTab === "history" ? (
        <section aria-label="Historial de versiones y correcciones" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Nueva versión */}
            <form action={versionAction} className="space-y-3 rounded-2xl border border-white/10 bg-[#111c2e] p-5">
              <input type="hidden" name="dossierId" value={dossier.id} />
              <h2 className="text-base font-semibold text-slate-100">Guardar nueva versión del expediente</h2>
              {versionState.message ? (
                <p role="status" className={versionState.status === "success" ? "text-xs text-emerald-300" : "text-xs text-rose-300"}>
                  {versionState.message}
                </p>
              ) : null}
              <input name="title" required defaultValue={dossier.title} className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <textarea name="summary" required rows={2} defaultValue={dossier.summary} className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <select name="editorialStatus" defaultValue={dossier.editorialStatus} className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100">
                {DOSSIER_EDITORIAL_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
              <input name="changeReason" required placeholder="Motivo del cambio (obligatorio) *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <button type="submit" disabled={isCreatingVersion} className="rounded-xl bg-sky-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-200 disabled:opacity-60">
                {isCreatingVersion ? "Versionando…" : `Crear versión v${dossier.currentVersionNumber + 1}`}
              </button>
            </form>

            {/* Registrar corrección */}
            <form action={correctionAction} className="space-y-3 rounded-2xl border border-white/10 bg-[#111c2e] p-5">
              <input type="hidden" name="dossierId" value={dossier.id} />
              <h2 className="text-base font-semibold text-slate-100">Registrar corrección editorial</h2>
              <p className="text-xs text-slate-400">
                Conserva la versión anterior y evidencias originales intactas; la aprobación de la corrección queda en US-008.
              </p>
              {correctionState.message ? (
                <p role="status" className={correctionState.status === "success" ? "text-xs text-emerald-300" : "text-xs text-rose-300"}>
                  {correctionState.message}
                </p>
              ) : null}
              <input name="correctedField" required placeholder="Dato o campo corregido (ej. cifra, fecha, atribución) *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <textarea name="detectedUpdateSummary" required rows={2} placeholder="Qué información se corrigió *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="proposedAction" required placeholder="Acción editorial propuesta/aplicada *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <input name="correctionReason" required placeholder="Motivo y justificación de la corrección *" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <textarea name="newSummary" rows={2} placeholder="Resumen actualizado (opcional)" className="block w-full rounded-xl border border-white/15 bg-[#0b1220] px-3 py-2 text-xs text-slate-100" />
              <button type="submit" disabled={isCreatingCorrection} className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-200 disabled:opacity-60">
                {isCreatingCorrection ? "Registrando corrección…" : "Registrar corrección trazable"}
              </button>
            </form>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-200">Historial inmutable de versiones</h3>
              {snapshot.versions.map((ver) => (
                <article key={ver.id} className="rounded-2xl border border-white/10 bg-[#0b1220] p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-sky-300">
                      v{ver.versionNumber} {ver.isCurrent ? "· VIGENTE" : ""}
                    </span>
                    <span className="text-slate-400">{formatTimestamp(ver.createdAt, timezone)}</span>
                  </div>
                  <p className="mt-1 font-medium text-slate-100">{ver.title}</p>
                  <p className="mt-1 text-slate-300">Motivo: {ver.changeReason}</p>
                  <p className="mt-1 break-all font-mono text-[10px] text-amber-200/80">SHA-256: {ver.contentSha256}</p>
                </article>
              ))}
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-200">Correcciones editoriales</h3>
              {snapshot.corrections.length === 0 ? (
                <p className="text-xs text-slate-400">Sin correcciones registradas.</p>
              ) : (
                snapshot.corrections.map((corr) => (
                  <article key={corr.id} className="rounded-2xl border border-amber-300/25 bg-[#0b1220] p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-amber-200">
                        {corr.correctedField ?? "Corrección editorial"}{" "}
                        {corr.previousVersionNumber && corr.correctedVersionNumber
                          ? `(v${corr.previousVersionNumber} → v${corr.correctedVersionNumber})`
                          : ""}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        gate: {corr.approvalGate}
                      </span>
                    </div>
                    <p className="mt-1.5 text-slate-200">{corr.detectedUpdateSummary}</p>
                    {corr.correctionReason ? <p className="mt-1 text-slate-400">Motivo: {corr.correctionReason}</p> : null}
                    <p className="mt-1 text-slate-400">Por: {corr.recordedByName} · {formatTimestamp(corr.createdAt, timezone)}</p>
                  </article>
                ))
              )}
            </div>
          </div>
        </section>
      ) : null}

      {/* TAB 5: PRODUCCIÓN Y AUDITORÍA */}
      {activeTab === "production" ? (
        <section aria-label="Relación con producción audiovisual y auditoría" className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-slate-100">
              Emisiones, guiones, cápsulas, personajes y publicaciones derivadas
            </h2>
            {snapshot.productionEditions.length === 0 ? (
              <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-xs text-slate-400">
                Esta noticia todavía no ha sido asignada a una escaleta o emisión en producción.
              </p>
            ) : (
              snapshot.productionEditions.map((ed) => (
                <article key={ed.editionId} className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5 text-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-amber-200">{ed.editionCode}</span>
                      <span className="ml-2 text-sm font-semibold text-slate-100">{ed.editionTitle}</span>
                    </div>
                    <span className="text-slate-400">{ed.broadcastDate} · {ed.editionStatus}</span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-white/10 bg-[#0b1220] p-3">
                      <p className="font-semibold text-sky-300">Secciones y Personajes ({ed.segments.length})</p>
                      <ul className="mt-1.5 space-y-1 text-slate-300">
                        {ed.segments.map((s) => (
                          <li key={s.segmentId}>#{s.position} {s.sectionKey} · {s.characterCode} ({s.characterName})</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-[#0b1220] p-3">
                      <p className="font-semibold text-sky-300">Guiones ({ed.scripts.length})</p>
                      <ul className="mt-1.5 space-y-1 text-slate-300">
                        {ed.scripts.map((sc) => (
                          <li key={sc.scriptVersionId}>v{sc.versionNumber} · {sc.lifecycleStatus} ({sc.approvalGate})</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-[#0b1220] p-3">
                      <p className="font-semibold text-sky-300">Cápsulas ({ed.capsules.length})</p>
                      <ul className="mt-1.5 space-y-1 text-slate-300">
                        {ed.capsules.map((cap) => (
                          <li key={cap.capsuleId}>
                            {cap.status} ({cap.versions.length} ver.)
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-[#0b1220] p-3">
                      <p className="font-semibold text-sky-300">Entregables y Publicaciones</p>
                      <ul className="mt-1.5 space-y-1 text-slate-300">
                        {ed.deliverables.map((dv) => (
                          <li key={dv.deliverableVersionId}>
                            {dv.deliverableKind} v{dv.versionNumber} ({dv.approvalGate})
                          </li>
                        ))}
                        {ed.publications.map((pub) => (
                          <li key={pub.publicationId} className="text-emerald-300">
                            {pub.channelCode}: {pub.status}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>

          <div className="space-y-2.5">
            <h2 className="text-base font-semibold text-slate-100">Bitácora de auditoría del expediente</h2>
            {snapshot.auditEvents.length === 0 ? (
              <p className="text-xs text-slate-400">Sin eventos de auditoría asociados aún.</p>
            ) : (
              snapshot.auditEvents.map((evt) => (
                <div key={evt.id} className="rounded-xl border border-white/10 bg-[#0b1220] px-4 py-3 text-xs">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-mono font-semibold text-sky-300">{evt.action}</span>
                    <span className="text-slate-400">{formatTimestamp(evt.occurredAt, timezone)}</span>
                  </div>
                  <p className="mt-1 text-slate-300">
                    {evt.actorName} ({evt.actorType}) · {evt.reason ?? "Sin detalle"}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
