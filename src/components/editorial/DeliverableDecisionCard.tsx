"use client";

import { useActionState, useState } from "react";
import type {
  DeliverableReviewItem,
  EffectiveReviewStatus,
  QaStatus,
} from "@/lib/editorial/types";
import {
  INITIAL_EDITORIAL_ACTION_STATE,
  type EditorialActionState,
} from "@/lib/editorial/validation";

type DecisionActionFn = (
  previousState: EditorialActionState,
  formData: FormData,
) => Promise<EditorialActionState>;

interface DeliverableDecisionCardProps {
  item: DeliverableReviewItem;
  timezone: string;
  onRecordDecision: DecisionActionFn;
  onRevokeApproval: DecisionActionFn;
}

const STATUS_META: Record<
  EffectiveReviewStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: "Pendiente de aprobación",
    badgeClass: "border-amber-300/35 bg-amber-300/10 text-amber-200",
  },
  approved_active: {
    label: "Aprobada y vigente",
    badgeClass: "border-emerald-400/35 bg-emerald-400/10 text-emerald-200",
  },
  rejected: {
    label: "Rechazada (inmutable)",
    badgeClass: "border-rose-400/35 bg-rose-500/10 text-rose-200",
  },
  revoked: {
    label: "Aprobación revocada",
    badgeClass: "border-orange-400/35 bg-orange-500/10 text-orange-200",
  },
  superseded: {
    label: "Invalidada por nueva versión",
    badgeClass: "border-slate-400/30 bg-slate-400/10 text-slate-300",
  },
};

const QA_LABELS: Record<QaStatus, { label: string; className: string }> = {
  pending: {
    label: "QA pendiente",
    className: "text-amber-300",
  },
  passed: {
    label: "QA aprobado",
    className: "text-emerald-300",
  },
  passed_with_warnings: {
    label: "QA aprobado con advertencias",
    className: "text-sky-300",
  },
  failed_blocking: {
    label: "QA bloqueante fallido",
    className: "text-rose-300",
  },
  exception_approved: {
    label: "QA con excepción aprobada",
    className: "text-amber-200",
  },
};

const EDITION_TYPE_LABELS: Record<DeliverableReviewItem["editionType"], string> = {
  daily_regular: "Emisión diaria regular",
  festive_special: "Edición especial festiva",
  extraordinary_special: "Edición extraordinaria",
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

export function DeliverableDecisionCard({
  item,
  timezone,
  onRecordDecision,
  onRevokeApproval,
}: DeliverableDecisionCardProps) {
  const [approveState, approveFormAction, isApproving] = useActionState(
    onRecordDecision,
    INITIAL_EDITORIAL_ACTION_STATE,
  );
  const [rejectState, rejectFormAction, isRejecting] = useActionState(
    onRecordDecision,
    INITIAL_EDITORIAL_ACTION_STATE,
  );
  const [revokeState, revokeFormAction, isRevoking] = useActionState(
    onRevokeApproval,
    INITIAL_EDITORIAL_ACTION_STATE,
  );

  const [activePanel, setActivePanel] = useState<"none" | "reject" | "revoke">("none");

  const statusMeta = STATUS_META[item.effectiveReviewStatus];
  const qaMeta = QA_LABELS[item.qaStatus];
  const isBusy = isApproving || isRejecting || isRevoking;

  const latestFeedback =
    revokeState.status !== "idle"
      ? revokeState
      : rejectState.status !== "idle"
        ? rejectState
        : approveState.status !== "idle"
          ? approveState
          : null;

  return (
    <article
      aria-label={`Entregable ${item.editionCode} versión ${item.versionNumber}`}
      className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-6 shadow-lg shadow-black/20"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs font-semibold text-amber-200">
              {item.editionCode}
            </span>
            <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-xs text-slate-300">
              {item.deliverableKind === "assembled_newscast"
                ? "Noticiero ensamblado"
                : `Adaptación · ${item.platformChannel ?? "canal"}`}
            </span>
            <span className="rounded-md border border-sky-300/25 bg-sky-400/10 px-2 py-0.5 font-mono text-xs font-semibold text-sky-200">
              v{item.versionNumber}
            </span>
            {item.isSuperseded ? (
              <span className="rounded-md border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-xs font-medium text-amber-200">
                Superada por v{item.supersededByVersionNumber}
              </span>
            ) : (
              <span className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-slate-400">
                Última versión del flujo
              </span>
            )}
          </div>

          <h3 className="text-lg font-semibold text-slate-100">{item.editionTitle}</h3>
          <p className="text-xs text-slate-400">
            {EDITION_TYPE_LABELS[item.editionType]} · Emisión {item.broadcastDate} · Formato{" "}
            <code className="text-slate-200">{item.formatContract}</code>
          </p>
        </div>

        <div className="flex flex-col items-end gap-2">
          <span
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusMeta.badgeClass}`}
          >
            {statusMeta.label}
          </span>
          <span
            className={
              item.publicationGate.allowed
                ? "rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300"
                : "rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-rose-200"
            }
          >
            {item.publicationGate.allowed
              ? "Publicación habilitada"
              : "Publicación bloqueada"}
          </span>
        </div>
      </div>

      {/* Trazabilidad criptográfica y vínculo exacto de versión */}
      <dl className="mt-4 grid gap-3 rounded-xl border border-white/10 bg-[#0b1220]/80 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            Entidad y versión
          </dt>
          <dd className="mt-1 font-mono text-slate-200 break-all">
            deliverable_versions · {item.id}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            Número de versión
          </dt>
          <dd className="mt-1 font-semibold text-slate-100">
            v{item.versionNumber}
            {item.parentVersionId ? (
              <span className="ml-2 font-mono text-[11px] font-normal text-slate-400">
                (padre: {item.parentVersionId.slice(0, 8)}…)
              </span>
            ) : null}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            Control de calidad (QA)
          </dt>
          <dd className={`mt-1 font-semibold ${qaMeta.className}`}>
            {qaMeta.label}
            {item.unresolvedBlockingQaCount > 0
              ? ` (${item.unresolvedBlockingQaCount} bloqueante${item.unresolvedBlockingQaCount > 1 ? "s" : ""})`
              : ""}
          </dd>
        </div>

        <div className="sm:col-span-2 lg:col-span-3">
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">
            Hash SHA-256 exacto del contenido
          </dt>
          <dd className="mt-1 break-all rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-amber-200">
            {item.contentSha256}
          </dd>
        </div>
      </dl>

      {/* Estado de compuerta de publicación */}
      {!item.publicationGate.allowed ? (
        <div className="mt-4 rounded-xl border border-rose-400/25 bg-rose-500/[0.07] px-4 py-3 text-xs text-rose-100">
          <p className="font-semibold text-rose-200">
            Bloqueo de publicación ({item.publicationGate.code})
          </p>
          <p className="mt-1 leading-5 text-rose-100/90">{item.publicationGate.reason}</p>
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.07] px-4 py-3 text-xs text-emerald-100">
          <p className="font-semibold text-emerald-200">
            Aprobación final vigente verificada para publicación
          </p>
          <p className="mt-1 leading-5 text-emerald-100/90">
            Vinculada al ID de aprobación{" "}
            <code className="font-mono text-emerald-200">{item.publicationGate.approvalId}</code>{" "}
            sobre versión v{item.publicationGate.versionNumber} y hash SHA-256 exacto.
          </p>
        </div>
      )}

      {/* Trazabilidad de la última decisión / aprobación */}
      {item.latestDecision ? (
        <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-slate-200">
              Última decisión registrada:{" "}
              <span className="uppercase text-amber-300">{item.latestDecision.decision}</span>
            </p>
            <span className="text-slate-400">
              {formatTimestamp(item.latestDecision.decidedAt, timezone)}
            </span>
          </div>
          <p className="mt-1 text-slate-300">
            Administrador: <strong className="text-slate-100">{item.latestDecision.decidedByName}</strong>{" "}
            <span className="font-mono text-[11px] text-slate-400">
              ({item.latestDecision.decidedBy})
            </span>
          </p>
          {item.latestDecision.rationale ? (
            <p className="mt-1 text-slate-400">
              Motivo: <span className="text-slate-200">{item.latestDecision.rationale}</span>
            </p>
          ) : null}
          {item.latestDecision.revokedByApprovalId ? (
            <p className="mt-1 text-orange-200">
              Revocada el{" "}
              {item.latestDecision.revokedAt
                ? formatTimestamp(item.latestDecision.revokedAt, timezone)
                : "—"}{" "}
              · Motivo: {item.latestDecision.revocationRationale ?? "Sin detalle"}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Feedback de acción */}
      {latestFeedback && latestFeedback.message ? (
        <div
          role={latestFeedback.status === "success" ? "status" : "alert"}
          aria-live="polite"
          className={
            latestFeedback.status === "success"
              ? "mt-4 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100"
              : "mt-4 rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100"
          }
        >
          <p className="font-medium">{latestFeedback.message}</p>
          {latestFeedback.approvalId ? (
            <p className="mt-1 font-mono text-[11px] opacity-90">
              Registro inmutable: {latestFeedback.approvalId}
            </p>
          ) : null}
          {latestFeedback.enqueuedJobId ? (
            <p className="mt-1 font-mono text-[11px] opacity-90">
              Job encolado ({latestFeedback.enqueuedJobType}): {latestFeedback.enqueuedJobId}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Controles de decisión editorial autorizados */}
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
        {item.actions.canApprove ? (
          <form action={approveFormAction} className="inline-flex">
            <input type="hidden" name="approvalScope" value="deliverable_final" />
            <input type="hidden" name="targetId" value={item.id} />
            <input type="hidden" name="targetVersionNumber" value={item.versionNumber} />
            <input type="hidden" name="targetSha256" value={item.contentSha256} />
            <input type="hidden" name="decision" value="approved" />
            <input
              type="hidden"
              name="rationale"
              value={`Aprobación final expresa de ${item.editionCode} v${item.versionNumber}.`}
            />
            <button
              type="submit"
              disabled={isBusy}
              className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isApproving ? "Registrando aprobación…" : `Aprobar versión v${item.versionNumber}`}
            </button>
          </form>
        ) : item.actions.approveBlockedReason && !item.actions.canRevoke ? (
          <span className="text-xs text-slate-400">{item.actions.approveBlockedReason}</span>
        ) : null}

        {item.actions.canReject ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              setActivePanel((current) => (current === "reject" ? "none" : "reject"))
            }
            className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {activePanel === "reject" ? "Cancelar corrección" : "Rechazar / Solicitar corrección"}
          </button>
        ) : null}

        {item.actions.canRevoke && item.activeApproval ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              setActivePanel((current) => (current === "revoke" ? "none" : "revoke"))
            }
            className="rounded-xl border border-orange-400/40 bg-orange-500/10 px-4 py-2 text-xs font-semibold text-orange-200 transition hover:bg-orange-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {activePanel === "revoke" ? "Cancelar revocación" : "Revocar aprobación"}
          </button>
        ) : null}
      </div>

      {/* Formulario de rechazo con motivo obligatorio */}
      {activePanel === "reject" && item.actions.canReject ? (
        <form
          action={rejectFormAction}
          className="mt-4 space-y-3 rounded-xl border border-rose-400/30 bg-[#0b1220] p-4"
        >
          <input type="hidden" name="approvalScope" value="deliverable_final" />
          <input type="hidden" name="targetId" value={item.id} />
          <input type="hidden" name="targetVersionNumber" value={item.versionNumber} />
          <input type="hidden" name="targetSha256" value={item.contentSha256} />
          <input type="hidden" name="decision" value="rejected" />

          <div>
            <span className="block text-xs font-semibold text-rose-200">
              Tipo de regeneración automática en cola (`production_jobs`)
            </span>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-white/10 bg-[#111c2e] p-3 text-xs text-slate-200">
                <input
                  type="radio"
                  name="regenerationMode"
                  value="targeted"
                  defaultChecked={item.deliverableKind !== "assembled_newscast"}
                  disabled={isRejecting}
                  className="mt-0.5 accent-rose-400"
                />
                <span>
                  <strong className="block text-rose-200">Corrección puntual (cápsula)</strong>
                  <span className="text-[11px] text-slate-400">
                    Encola job <code className="text-slate-300">capsule_render</code> para corregir un segmento o adaptación.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-white/10 bg-[#111c2e] p-3 text-xs text-slate-200">
                <input
                  type="radio"
                  name="regenerationMode"
                  value="full"
                  defaultChecked={item.deliverableKind === "assembled_newscast"}
                  disabled={isRejecting}
                  className="mt-0.5 accent-rose-400"
                />
                <span>
                  <strong className="block text-rose-200">Regeneración completa</strong>
                  <span className="text-[11px] text-slate-400">
                    Encola job <code className="text-slate-300">newscast_assemble</code> para reensamblar la edición.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div>
            <label
              htmlFor={`reject-segment-${item.id}`}
              className="block text-[11px] font-medium text-slate-300"
            >
              Clave de segmento / cápsula a corregir (opcional para corrección puntual)
            </label>
            <input
              id={`reject-segment-${item.id}`}
              type="text"
              name="correctionSegmentKey"
              maxLength={80}
              disabled={isRejecting}
              placeholder="Ej. seg_economia_02 o capsule_03"
              className="mt-1 block w-full rounded-xl border border-white/15 bg-[#111c2e] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-rose-300/70 focus:outline-none focus:ring-2 focus:ring-rose-300/25"
            />
          </div>

          <div>
            <label
              htmlFor={`reject-rationale-${item.id}`}
              className="block text-xs font-semibold text-rose-200"
            >
              Motivo editorial del rechazo (obligatorio)
            </label>
            <textarea
              id={`reject-rationale-${item.id}`}
              name="rationale"
              rows={2}
              required
              minLength={3}
              disabled={isRejecting}
              placeholder="Ej. Corregir subtítulo del segmento económico y regenerar nueva versión v2."
              className="mt-2 block w-full rounded-xl border border-white/15 bg-[#111c2e] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-rose-300/70 focus:outline-none focus:ring-2 focus:ring-rose-300/25"
            />
          </div>

          <p className="text-[11px] text-slate-400">
            Una versión rechazada es inmutable y nunca podrá reactivarse; al confirmar, se encolará automáticamente el job de regeneración para generar la siguiente versión.
          </p>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={isRejecting}
              className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRejecting ? "Registrando y encolando…" : "Confirmar rechazo y encolar"}
            </button>
          </div>
        </form>
      ) : null}

      {/* Formulario de revocación con motivo obligatorio */}
      {activePanel === "revoke" && item.actions.canRevoke && item.activeApproval ? (
        <form
          action={revokeFormAction}
          className="mt-4 space-y-3 rounded-xl border border-orange-400/30 bg-[#0b1220] p-4"
        >
          <input type="hidden" name="approvalId" value={item.activeApproval.id} />

          <div>
            <label
              htmlFor={`revoke-rationale-${item.id}`}
              className="block text-xs font-semibold text-orange-200"
            >
              Motivo de la revocación (obligatorio)
            </label>
            <textarea
              id={`revoke-rationale-${item.id}`}
              name="rationale"
              rows={2}
              required
              minLength={3}
              disabled={isRevoking}
              placeholder="Ej. Actualización informativa de último minuto; detener publicación y esperar nueva versión."
              className="mt-2 block w-full rounded-xl border border-white/15 bg-[#111c2e] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-orange-300/70 focus:outline-none focus:ring-2 focus:ring-orange-300/25"
            />
          </div>

          <p className="text-[11px] text-slate-400">
            Al revocar la aprobación {item.activeApproval.id.slice(0, 8)}…, cualquier publicación previa al despacho quedará cancelada y ninguna nueva publicación será autorizada.
          </p>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={isRevoking}
              className="rounded-xl bg-orange-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-orange-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRevoking ? "Revocando aprobación…" : "Confirmar revocación"}
            </button>
          </div>
        </form>
      ) : null}
    </article>
  );
}
