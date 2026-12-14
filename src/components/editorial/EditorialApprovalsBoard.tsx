"use client";

import { useActionState, useMemo, useState } from "react";
import { DeliverableDecisionCard } from "@/components/editorial/DeliverableDecisionCard";
import type {
  ApprovalDashboardSnapshot,
  ApprovalPackageReviewItem,
} from "@/lib/editorial/types";
import {
  INITIAL_EDITORIAL_ACTION_STATE,
  type EditorialActionState,
} from "@/lib/editorial/validation";

type DecisionActionFn = (
  previousState: EditorialActionState,
  formData: FormData,
) => Promise<EditorialActionState>;

interface EditorialApprovalsBoardProps {
  snapshot: ApprovalDashboardSnapshot;
  timezone: string;
  onRecordDecision: DecisionActionFn;
  onRevokeApproval: DecisionActionFn;
}

type ActiveTab = "pending" | "approved" | "all" | "packages" | "audit";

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

function ApprovalPackageCard({
  pkg,
  timezone,
  onRecordDecision,
  onRevokeApproval,
}: {
  pkg: ApprovalPackageReviewItem;
  timezone: string;
  onRecordDecision: DecisionActionFn;
  onRevokeApproval: DecisionActionFn;
}) {
  const [approveState, approveAction, isApproving] = useActionState(
    onRecordDecision,
    INITIAL_EDITORIAL_ACTION_STATE,
  );
  const [revokeState, revokeAction, isRevoking] = useActionState(
    onRevokeApproval,
    INITIAL_EDITORIAL_ACTION_STATE,
  );

  const feedback =
    revokeState.status !== "idle"
      ? revokeState
      : approveState.status !== "idle"
        ? approveState
        : null;

  return (
    <article className="rounded-2xl border border-white/10 bg-[#111c2e]/90 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs text-amber-200">
              {pkg.editionCode}
            </span>
            <span className="text-xs text-slate-400">
              Paquete sellado · {pkg.items.length} elemento{pkg.items.length === 1 ? "" : "s"}
            </span>
          </div>
          <h3 className="mt-1.5 text-base font-semibold text-slate-100">{pkg.editionTitle}</h3>
          <p className="mt-1 font-mono text-[11px] text-slate-400">ID: {pkg.id}</p>
        </div>

        <span
          className={
            pkg.approvalGate === "approved" && pkg.activeApproval
              ? "rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-200"
              : "rounded-full border border-amber-300/35 bg-amber-300/10 px-3 py-1 text-xs font-semibold text-amber-200"
          }
        >
          {pkg.approvalGate === "approved" && pkg.activeApproval
            ? "Paquete aprobado"
            : pkg.approvalGate === "rejected"
              ? "Paquete rechazado"
              : "Pendiente de aprobación"}
        </span>
      </div>

      {pkg.packageSha256 ? (
        <div className="mt-3 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
          <p className="text-[11px] uppercase tracking-wider text-slate-400">
            Hash SHA-256 del paquete sellado
          </p>
          <p className="mt-1 break-all font-mono text-[11px] text-amber-200">
            {pkg.packageSha256}
          </p>
        </div>
      ) : null}

      {feedback?.message ? (
        <p
          role={feedback.status === "success" ? "status" : "alert"}
          className={
            feedback.status === "success"
              ? "mt-3 text-xs text-emerald-300"
              : "mt-3 text-xs text-rose-300"
          }
        >
          {feedback.message}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {pkg.approvalGate === "awaiting_approval" && pkg.sealedAt && pkg.packageSha256 ? (
          <form action={approveAction}>
            <input type="hidden" name="approvalScope" value="approval_package" />
            <input type="hidden" name="targetId" value={pkg.id} />
            <input type="hidden" name="targetSha256" value={pkg.packageSha256} />
            <input type="hidden" name="decision" value="approved" />
            <input
              type="hidden"
              name="rationale"
              value={`Aprobación de paquete sellado ${pkg.editionCode}.`}
            />
            <button
              type="submit"
              disabled={isApproving}
              className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-50"
            >
              {isApproving ? "Aprobando paquete…" : "Aprobar paquete sellado"}
            </button>
          </form>
        ) : null}

        {pkg.activeApproval ? (
          <form action={revokeAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="approvalId" value={pkg.activeApproval.id} />
            <input
              type="text"
              name="rationale"
              required
              minLength={3}
              placeholder="Motivo de revocación del paquete"
              className="rounded-xl border border-white/15 bg-[#0b1220] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={isRevoking}
              className="rounded-xl border border-orange-400/40 bg-orange-500/10 px-3 py-1.5 text-xs font-semibold text-orange-200 transition hover:bg-orange-500/20 disabled:opacity-50"
            >
              {isRevoking ? "Revocando…" : "Revocar paquete"}
            </button>
          </form>
        ) : null}

        {pkg.sealedAt ? (
          <span className="ml-auto text-[11px] text-slate-400">
            Sellado: {formatTimestamp(pkg.sealedAt, timezone)}
          </span>
        ) : null}
      </div>
    </article>
  );
}

export function EditorialApprovalsBoard({
  snapshot,
  timezone,
  onRecordDecision,
  onRevokeApproval,
}: EditorialApprovalsBoardProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("pending");

  const pendingDeliverables = useMemo(
    () =>
      snapshot.deliverables.filter(
        (item) =>
          !item.isSuperseded &&
          (item.effectiveReviewStatus === "pending" ||
            item.effectiveReviewStatus === "revoked"),
      ),
    [snapshot.deliverables],
  );

  const approvedDeliverables = useMemo(
    () =>
      snapshot.deliverables.filter(
        (item) => item.effectiveReviewStatus === "approved_active",
      ),
    [snapshot.deliverables],
  );

  const tabs: Array<{ id: ActiveTab; label: string; count: number }> = [
    { id: "pending", label: "Pendientes de revisión", count: pendingDeliverables.length },
    { id: "approved", label: "Aprobados vigentes", count: approvedDeliverables.length },
    { id: "all", label: "Todas las versiones", count: snapshot.deliverables.length },
    { id: "packages", label: "Paquetes sellados", count: snapshot.packages.length },
    { id: "audit", label: "Libro mayor y auditoría", count: snapshot.ledger.length },
  ];

  return (
    <div className="space-y-8">
      {/* Regla de negocio innegociable */}
      <aside className="rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] p-5">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300">
          Regla de negocio innegociable · Bloqueo de versiones
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-200">
          Si el administrador no está disponible, la producción audiovisual puede continuar
          generando versiones en espera, pero <strong>ningún contenido se publica sin aprobación final expresa</strong>{" "}
          vinculada a la entidad, identificador de versión, número de versión y hash SHA-256 exactos.
          Toda nueva versión invalida automáticamente la aprobación anterior y exige una nueva autorización humana.
        </p>
      </aside>

      {snapshot.status === "error" ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-5 text-sm text-rose-100"
        >
          <p className="font-semibold">Error al consultar entregables</p>
          <p className="mt-1 text-xs opacity-90">{snapshot.errorMessage}</p>
        </div>
      ) : null}

      {/* Tarjetas resumen */}
      <section aria-label="Resumen de aprobaciones editoriales" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-amber-300/25 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">Pendientes</p>
          <p className="mt-2 text-3xl font-semibold text-amber-300">
            {snapshot.counts.pendingDeliverables}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Versiones en espera de decisión humana
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-400/25 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Habilitados para publicar
          </p>
          <p className="mt-2 text-3xl font-semibold text-emerald-300">
            {snapshot.counts.approvedReadyToPublish}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Versión vigente con aprobación activa y SHA-256 verificado
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Versiones superadas
          </p>
          <p className="mt-2 text-3xl font-semibold text-slate-200">
            {snapshot.counts.supersededVersions}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Invalidadas por existir una versión posterior
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-slate-400">
            Decisiones auditadas
          </p>
          <p className="mt-2 text-3xl font-semibold text-sky-300">
            {snapshot.counts.totalDecisions}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Registros inmutables en editorial_approvals
          </p>
        </div>
      </section>

      {/* Selector de vista */}
      <div
        role="tablist"
        aria-label="Vistas de revisión editorial"
        className="flex flex-wrap gap-2 border-b border-white/10 pb-3"
      >
        {tabs.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveTab(tab.id)}
              className={
                isSelected
                  ? "inline-flex items-center gap-2 rounded-xl bg-amber-300 px-3.5 py-2 text-xs font-semibold text-slate-950"
                  : "inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/[0.08]"
              }
            >
              <span>{tab.label}</span>
              <span
                className={
                  isSelected
                    ? "rounded-full bg-slate-950/15 px-2 py-0.5 text-[11px]"
                    : "rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-slate-300"
                }
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Contenido por pestaña */}
      {activeTab === "pending" ? (
        <section aria-label="Entregables pendientes de aprobación" className="space-y-4">
          {pendingDeliverables.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
              <p className="text-base font-semibold text-slate-100">
                No hay entregables pendientes de aprobación en este momento.
              </p>
              <p className="mt-2 text-xs text-slate-400">
                Cuando el pipeline de producción genere una nueva versión de noticiero o adaptación
                de canal, aparecerá automáticamente aquí con su hash SHA-256 bloqueado hasta tu autorización.
              </p>
            </div>
          ) : (
            pendingDeliverables.map((item) => (
              <DeliverableDecisionCard
                key={item.id}
                item={item}
                timezone={timezone}
                onRecordDecision={onRecordDecision}
                onRevokeApproval={onRevokeApproval}
              />
            ))
          )}
        </section>
      ) : null}

      {activeTab === "approved" ? (
        <section aria-label="Entregables aprobados vigentes" className="space-y-4">
          {approvedDeliverables.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
              <p className="text-base font-semibold text-slate-100">
                Aún no existen entregables con aprobación vigente.
              </p>
              <p className="mt-2 text-xs text-slate-400">
                Ningún entregable puede despacharse a publicación hasta aprobar explícitamente su versión actual.
              </p>
            </div>
          ) : (
            approvedDeliverables.map((item) => (
              <DeliverableDecisionCard
                key={item.id}
                item={item}
                timezone={timezone}
                onRecordDecision={onRecordDecision}
                onRevokeApproval={onRevokeApproval}
              />
            ))
          )}
        </section>
      ) : null}

      {activeTab === "all" ? (
        <section aria-label="Historial de versiones de entregables" className="space-y-4">
          {snapshot.deliverables.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
              <p className="text-sm text-slate-300">
                Todavía no hay versiones registradas en <code className="text-amber-200">deliverable_versions</code>.
              </p>
            </div>
          ) : (
            snapshot.deliverables.map((item) => (
              <DeliverableDecisionCard
                key={item.id}
                item={item}
                timezone={timezone}
                onRecordDecision={onRecordDecision}
                onRevokeApproval={onRevokeApproval}
              />
            ))
          )}
        </section>
      ) : null}

      {activeTab === "packages" ? (
        <section aria-label="Paquetes sellados de aprobación" className="space-y-4">
          {snapshot.packages.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
              <p className="text-sm text-slate-300">
                No hay paquetes sellados en <code className="text-amber-200">approval_packages</code>.
              </p>
            </div>
          ) : (
            snapshot.packages.map((pkg) => (
              <ApprovalPackageCard
                key={pkg.id}
                pkg={pkg}
                timezone={timezone}
                onRecordDecision={onRecordDecision}
                onRevokeApproval={onRevokeApproval}
              />
            ))
          )}
        </section>
      ) : null}

      {activeTab === "audit" ? (
        <section aria-label="Libro mayor de aprobaciones y auditoría" className="space-y-6">
          <div className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-5">
            <h2 className="text-base font-semibold text-slate-100">
              Libro mayor inmutable (editorial_approvals)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Cada decisión queda vinculada permanentemente a entidad, versión, hash SHA-256, administrador y fecha/hora.
            </p>

            {snapshot.ledger.length === 0 ? (
              <p className="mt-4 text-xs text-slate-400">Sin decisiones registradas aún.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="py-2 pr-3">Fecha y hora</th>
                      <th className="py-2 pr-3">Ámbito / Entidad</th>
                      <th className="py-2 pr-3">Versión / SHA-256</th>
                      <th className="py-2 pr-3">Decisión</th>
                      <th className="py-2 pr-3">Administrador</th>
                      <th className="py-2">Motivo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {snapshot.ledger.map((entry) => (
                      <tr key={entry.id} className="align-top text-slate-200">
                        <td className="py-2.5 pr-3 whitespace-nowrap text-slate-400">
                          {formatTimestamp(entry.decidedAt, timezone)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-mono text-[11px] text-amber-200">
                            {entry.approvalScope}
                          </p>
                          <p className="font-mono text-[10px] text-slate-400">
                            {entry.targetEntityId}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold">
                            {entry.targetVersionNumber !== null
                              ? `v${entry.targetVersionNumber}`
                              : "—"}
                          </p>
                          <p className="font-mono text-[10px] text-slate-400">
                            {entry.targetSha256
                              ? `${entry.targetSha256.slice(0, 16)}…`
                              : "Sin hash"}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[11px]">
                            {entry.decision}
                          </span>
                          {entry.revokedByApprovalId ? (
                            <p className="mt-1 text-[10px] text-orange-300">Revocada</p>
                          ) : entry.isActive ? (
                            <p className="mt-1 text-[10px] text-emerald-300">Vigente</p>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3">{entry.decidedByName}</td>
                        <td className="py-2.5 text-slate-300">{entry.rationale ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#111c2e]/80 p-5">
            <h2 className="text-base font-semibold text-slate-100">
              Bitácora de auditoría (audit_events)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Registro append-only de aprobaciones, rechazos, revocaciones e intentos de publicación bloqueados.
            </p>

            {snapshot.auditEvents.length === 0 ? (
              <p className="mt-4 text-xs text-slate-400">Sin eventos de auditoría registrados.</p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {snapshot.auditEvents.map((evt) => (
                  <li
                    key={evt.id}
                    className="rounded-xl border border-white/10 bg-[#0b1220]/80 px-4 py-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-sky-300">{evt.action}</span>
                      <span className="text-slate-400">
                        {formatTimestamp(evt.occurredAt, timezone)}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-300">
                      Actor: <strong>{evt.actorName}</strong> ({evt.actorType}) · Entidad:{" "}
                      <code className="text-slate-200">{evt.entityType}</code> ({evt.entityId.slice(0, 8)}…)
                    </p>
                    {evt.versionRef ? (
                      <p className="mt-0.5 break-all font-mono text-[11px] text-amber-200/90">
                        Ref/SHA-256: {evt.versionRef}
                      </p>
                    ) : null}
                    {evt.reason ? (
                      <p className="mt-1 text-slate-400">{evt.reason}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
