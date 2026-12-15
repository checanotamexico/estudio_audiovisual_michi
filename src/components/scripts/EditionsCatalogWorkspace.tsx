"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ADMIN_APPROVALS_PATH, ADMIN_SCRIPTS_PATH } from "@/lib/auth/routes";
import { OFFICIAL_CHARACTER_MATRIX } from "@/lib/scripts/rules";
import type { EditionCatalogCharacter } from "@/lib/scripts/server";
import {
  EDITION_TYPES,
  OFFICIAL_CHARACTER_CODES,
  type EditionRecord,
  type OfficialCharacterCode,
  type ScriptEditionType,
} from "@/lib/scripts/types";
import {
  EDITION_TYPE_LABELS,
  formatGateLabel,
  formatSecondsAsMmSs,
  getDefaultEditionCode,
  getDefaultTargetPublishAt,
  getGateBadgeClass,
} from "@/lib/scripts/ui-helpers";

interface EditionsCatalogWorkspaceProps {
  initialEditions: EditionRecord[];
  characters: EditionCatalogCharacter[];
  loadError: string | null;
}

export function EditionsCatalogWorkspace({
  initialEditions,
  characters,
  loadError,
}: EditionsCatalogWorkspaceProps) {
  const router = useRouter();
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [showCreateForm, setShowCreateForm] = useState(
    initialEditions.length === 0,
  );
  const [code, setCode] = useState(() => getDefaultEditionCode(todayIso));
  const [title, setTitle] = useState("El Michinoticiero · Emisión diaria");
  const [editionType, setEditionType] =
    useState<ScriptEditionType>("daily_regular");
  const [broadcastDate, setBroadcastDate] = useState(todayIso);
  const [targetPublishAt, setTargetPublishAt] = useState(() =>
    getDefaultTargetPublishAt(todayIso),
  );
  const [targetDurationSec, setTargetDurationSec] = useState(900);
  const [approvedCharacterCodes, setApprovedCharacterCodes] = useState<
    OfficialCharacterCode[]
  >(["CAT-01"]);
  const [specialProposalSummary, setSpecialProposalSummary] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const filteredEditions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return initialEditions.filter((ed) => {
      if (typeFilter !== "all" && ed.editionType !== typeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        ed.code.toLowerCase().includes(q) ||
        ed.title.toLowerCase().includes(q) ||
        ed.broadcastDate.toLowerCase().includes(q)
      );
    });
  }, [initialEditions, searchTerm, typeFilter]);

  const doc06ReadyCount = useMemo(
    () =>
      characters.filter(
        (c) => c.initialGovernanceComplete && c.activeVersionId !== null,
      ).length,
    [characters],
  );

  function handleEditionTypeChange(nextType: ScriptEditionType) {
    setEditionType(nextType);
    if (nextType === "daily_regular") {
      setTargetDurationSec(900);
    }
  }

  function handleBroadcastDateChange(nextDate: string) {
    setBroadcastDate(nextDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      setTargetPublishAt(getDefaultTargetPublishAt(nextDate));
      if (code.startsWith("MN-")) {
        setCode(getDefaultEditionCode(nextDate));
      }
    }
  }

  function toggleSpecialCharacter(charCode: OfficialCharacterCode) {
    if (charCode === "CAT-01") return; // CAT-01 es obligatorio siempre
    setApprovedCharacterCodes((prev) =>
      prev.includes(charCode)
        ? prev.filter((c) => c !== charCode)
        : [...prev, charCode],
    );
  }

  async function handleCreateEdition(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      const payload: Record<string, unknown> = {
        code: code.trim(),
        title: title.trim(),
        editionType,
        broadcastDate,
        targetPublishAt: targetPublishAt.trim(),
        targetDurationSec:
          editionType === "daily_regular" ? 900 : Number(targetDurationSec),
      };

      if (editionType !== "daily_regular") {
        payload.approvedCharacterCodes = Array.from(
          new Set(["CAT-01", ...approvedCharacterCodes]),
        );
        payload.specialProposalPayload = {
          justification:
            specialProposalSummary.trim() ||
            "Propuesta de edición especial sujeta a aprobación humana US-008.",
        };
      }

      const res = await fetch("/api/admin/editions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        edition?: EditionRecord;
        error?: string;
        code?: string;
      };

      if (!res.ok || !json.edition) {
        setFormError(
          json.error ??
            `No se pudo crear la edición (${json.code ?? res.status}).`,
        );
        return;
      }

      setFormSuccess(
        `Edición ${json.edition.code} creada correctamente. Abriendo taller editorial…`,
      );
      router.push(
        `${ADMIN_SCRIPTS_PATH}/${encodeURIComponent(json.edition.code)}`,
      );
      router.refresh();
    } catch {
      setFormError("Error de red al intentar crear la edición.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-violet-300">
              US-020 · Producción editorial
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-white">
              Guiones y rundown editorial (900 s)
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-300">
              Administra ediciones diarias regulares (15:00 exactos, 8/8
              personajes DOC-06 con Gatalina Ríos en apertura y cierre) y
              ediciones especiales, arma la escaleta atómicamente, genera y
              versiona guiones{" "}
              <code className="text-violet-200">ScriptBodyV1</code> y valida el
              contrato{" "}
              <code className="text-violet-200">EditionScriptHandoffV1</code>{" "}
              bajo aprobaciones humanas exclusivas de US-008.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="rounded-xl border border-violet-400/40 bg-violet-500/20 px-4 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/30"
            >
              {showCreateForm ? "Ocultar formulario" : "+ Nueva edición"}
            </button>
            <Link
              href={ADMIN_APPROVALS_PATH}
              className="rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-300/20"
            >
              Centro de aprobaciones (US-008)
            </Link>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Ediciones registradas</p>
            <p className="mt-1 text-2xl font-semibold text-white">
              {initialEditions.length}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Duración regular obligatoria</p>
            <p className="mt-1 text-2xl font-semibold text-emerald-300">
              900 s (15:00)
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Personajes DOC-06 listos</p>
            <p className="mt-1 text-2xl font-semibold text-white">
              {doc06ReadyCount} / 8
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Borrador asistido</p>
            <p className="mt-1 text-sm font-semibold text-emerald-200">
              Determinista (`cost_usd = 0`)
            </p>
          </div>
        </div>
      </section>

      {showCreateForm && (
        <section className="rounded-2xl border border-violet-400/25 bg-violet-500/[0.04] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Registrar nueva edición
              </h2>
              <p className="mt-1 text-xs text-slate-300">
                Las ediciones regulares exigen exactamente 900 s y 8 personajes al
                aprobar la escaleta; las especiales requieren además aprobación
                de propuesta (<code className="text-violet-200">edition_proposal</code>)
                en US-008.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateEdition} className="mt-5 space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label
                  htmlFor="edition-code"
                  className="block text-xs font-medium text-slate-300"
                >
                  Código único de edición
                </label>
                <input
                  id="edition-code"
                  type="text"
                  required
                  minLength={3}
                  maxLength={64}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="MN-2026-12-16"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="edition-title"
                  className="block text-xs font-medium text-slate-300"
                >
                  Título editorial
                </label>
                <input
                  id="edition-title"
                  type="text"
                  required
                  minLength={3}
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-4">
              <div>
                <label
                  htmlFor="edition-type"
                  className="block text-xs font-medium text-slate-300"
                >
                  Tipo de emisión
                </label>
                <select
                  id="edition-type"
                  value={editionType}
                  onChange={(e) =>
                    handleEditionTypeChange(e.target.value as ScriptEditionType)
                  }
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
                >
                  {EDITION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EDITION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="edition-broadcast-date"
                  className="block text-xs font-medium text-slate-300"
                >
                  Fecha de emisión
                </label>
                <input
                  id="edition-broadcast-date"
                  type="date"
                  required
                  value={broadcastDate}
                  onChange={(e) => handleBroadcastDateChange(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm text-white focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="edition-target-publish"
                  className="block text-xs font-medium text-slate-300"
                >
                  Hora objetivo ISO (08:00 Centro MX)
                </label>
                <input
                  id="edition-target-publish"
                  type="text"
                  required
                  value={targetPublishAt}
                  onChange={(e) => setTargetPublishAt(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 font-mono text-xs text-white focus:border-violet-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="edition-duration"
                  className="block text-xs font-medium text-slate-300"
                >
                  Duración objetivo (segundos)
                </label>
                <input
                  id="edition-duration"
                  type="number"
                  required
                  min={60}
                  max={3600}
                  disabled={editionType === "daily_regular"}
                  value={editionType === "daily_regular" ? 900 : targetDurationSec}
                  onChange={(e) => setTargetDurationSec(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 font-mono text-sm text-white disabled:opacity-60 focus:border-violet-400 focus:outline-none"
                />
              </div>
            </div>

            {editionType !== "daily_regular" && (
              <div className="space-y-3 rounded-xl border border-amber-300/25 bg-amber-300/[0.04] p-4">
                <p className="text-xs font-semibold text-amber-200">
                  Subconjunto de personajes para edición especial (CAT-01
                  obligatorio en apertura y cierre)
                </p>
                <div className="flex flex-wrap gap-2">
                  {OFFICIAL_CHARACTER_CODES.map((charCode) => {
                    const selected =
                      charCode === "CAT-01" ||
                      approvedCharacterCodes.includes(charCode);
                    const meta = OFFICIAL_CHARACTER_MATRIX[charCode];
                    return (
                      <button
                        key={charCode}
                        type="button"
                        disabled={charCode === "CAT-01"}
                        onClick={() => toggleSpecialCharacter(charCode)}
                        className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                          selected
                            ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-100"
                            : "border-white/10 bg-black/20 text-slate-400 hover:border-white/25"
                        } disabled:cursor-not-allowed`}
                      >
                        {charCode} · {meta.name}
                      </button>
                    );
                  })}
                </div>
                <div>
                  <label
                    htmlFor="special-proposal-summary"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Justificación de propuesta especial
                  </label>
                  <input
                    id="special-proposal-summary"
                    type="text"
                    value={specialProposalSummary}
                    onChange={(e) => setSpecialProposalSummary(e.target.value)}
                    placeholder="Ej. Cobertura especial de jornada festiva o evento extraordinario"
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
              >
                {formError}
              </div>
            )}
            {formSuccess && (
              <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
                {formSuccess}
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-5 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-50"
              >
                {submitting ? "Registrando edición…" : "Crear edición y abrir taller"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Ediciones</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Filtrar ediciones por código o título"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar código, título o fecha…"
              className="rounded-xl border border-white/15 bg-black/30 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
            />
            <select
              aria-label="Filtrar por tipo de edición"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-xl border border-white/15 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
            >
              <option value="all">Todos los tipos</option>
              {EDITION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EDITION_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loadError ? (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200"
          >
            No fue posible consultar las ediciones: {loadError}
          </p>
        ) : filteredEditions.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">
            {initialEditions.length === 0
              ? "Aún no hay ediciones registradas. Usa el formulario superior para crear una emisión regular de 900 s o una edición especial."
              : "No hay ediciones que coincidan con el filtro actual."}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-200">
              <thead className="border-b border-white/10 text-xs uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-4">Código</th>
                  <th className="py-2 pr-4">Título</th>
                  <th className="py-2 pr-4">Fecha</th>
                  <th className="py-2 pr-4">Tipo</th>
                  <th className="py-2 pr-4">Duración</th>
                  <th className="py-2 pr-4">Propuesta</th>
                  <th className="py-2 pr-4">Escaleta</th>
                  <th className="py-2 pr-4">Estado</th>
                  <th className="py-2 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredEditions.map((ed) => (
                  <tr key={ed.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 pr-4 font-mono text-xs text-violet-200">
                      <Link
                        href={`${ADMIN_SCRIPTS_PATH}/${encodeURIComponent(ed.code)}`}
                        className="underline decoration-violet-400/40 underline-offset-4 hover:text-white"
                      >
                        {ed.code}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 font-medium text-white">
                      {ed.title}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-300">
                      {ed.broadcastDate}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-300">
                      {EDITION_TYPE_LABELS[ed.editionType]}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-200">
                      {ed.targetDurationSec} s (
                      {formatSecondsAsMmSs(ed.targetDurationSec)})
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${getGateBadgeClass(ed.proposalGate)}`}
                      >
                        {formatGateLabel(ed.proposalGate)}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${getGateBadgeClass(ed.rundownGate)}`}
                      >
                        {formatGateLabel(ed.rundownGate)}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-300">
                      {formatGateLabel(ed.status)}
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`${ADMIN_SCRIPTS_PATH}/${encodeURIComponent(ed.code)}`}
                        className="inline-flex rounded-lg border border-violet-400/35 bg-violet-500/15 px-3 py-1 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/25"
                      >
                        Abrir taller →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h2 className="text-lg font-semibold text-white">
          Matriz oficial de los ocho personajes (DOC-06)
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.values(OFFICIAL_CHARACTER_MATRIX).map((ch) => {
            const dbChar = characters.find((c) => c.code === ch.code);
            const isDoc06Ready = Boolean(
              dbChar?.initialGovernanceComplete && dbChar?.activeVersionId,
            );
            return (
              <div
                key={ch.code}
                className="rounded-xl border border-white/10 bg-black/20 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-xs text-emerald-300">
                    {ch.code}
                  </p>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      isDoc06Ready
                        ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-200"
                        : "border-amber-300/35 bg-amber-300/10 text-amber-200"
                    }`}
                  >
                    {isDoc06Ready ? "DOC-06 listo" : "DOC-06 pendiente"}
                  </span>
                </div>
                <p className="mt-1 text-sm font-semibold text-white">
                  {ch.name}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {ch.canonicalSectionKey}
                </p>
                {ch.isOpenerCloser && (
                  <p className="mt-2 text-[11px] font-medium text-amber-300">
                    Apertura, cierre y noticias trágicas
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
