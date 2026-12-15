import Link from "next/link";
import { ADMIN_APPROVALS_PATH, ADMIN_SCRIPTS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import { OFFICIAL_CHARACTER_MATRIX } from "@/lib/scripts/rules";
import { listEditions, type ScriptsSupabaseClient } from "@/lib/scripts/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminScriptsPage() {
  await requireAdminSession({ nextPath: ADMIN_SCRIPTS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as ScriptsSupabaseClient;
  const editionsResult = await listEditions(supabase);
  const editions = editionsResult.ok ? editionsResult.data : [];

  return (
    <main className="space-y-8">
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
              Gestión de ediciones regulares (15 minutos exactos, 8/8 personajes
              DOC-06 con Gatalina Ríos en apertura y cierre), guiones
              estructurados <code className="text-violet-200">ScriptBodyV1</code>{" "}
              y contrato determinista{" "}
              <code className="text-violet-200">EditionScriptHandoffV1</code>{" "}
              bajo aprobaciones humanas exclusivas de US-008.
            </p>
          </div>
          <Link
            href={ADMIN_APPROVALS_PATH}
            className="rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-300/20"
          >
            Ir a aprobaciones (US-008)
          </Link>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Ediciones registradas</p>
            <p className="mt-1 text-2xl font-semibold text-white">
              {editions.length}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Duración regular obligatoria</p>
            <p className="mt-1 text-2xl font-semibold text-emerald-300">
              900 s (15:00)
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/20 p-4">
            <p className="text-xs text-slate-400">Almacenamiento productivo</p>
            <p className="mt-1 text-sm font-semibold text-amber-200">
              Pendiente ADR (`storageIsProductive = false`)
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h2 className="text-lg font-semibold text-white">Ediciones</h2>
        {!editionsResult.ok ? (
          <p className="mt-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">
            No fue posible consultar las ediciones: {editionsResult.message}
          </p>
        ) : editions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            Aún no hay ediciones creadas. Utiliza{" "}
            <code className="text-slate-200">POST /api/admin/editions</code>{" "}
            para registrar una emisión regular de 900 s o una edición especial.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-200">
              <thead className="border-b border-white/10 text-xs uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-4">Código</th>
                  <th className="py-2 pr-4">Título</th>
                  <th className="py-2 pr-4">Tipo</th>
                  <th className="py-2 pr-4">Duración</th>
                  <th className="py-2 pr-4">Escaleta</th>
                  <th className="py-2">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {editions.map((ed) => (
                  <tr key={ed.id}>
                    <td className="py-2.5 pr-4 font-mono text-xs text-violet-200">
                      {ed.code}
                    </td>
                    <td className="py-2.5 pr-4">{ed.title}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-300">
                      {ed.editionType}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {ed.targetDurationSec} s
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      {ed.rundownGate}
                    </td>
                    <td className="py-2.5 text-xs text-slate-300">
                      {ed.status}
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
          {Object.values(OFFICIAL_CHARACTER_MATRIX).map((ch) => (
            <div
              key={ch.code}
              className="rounded-xl border border-white/10 bg-black/20 p-3.5"
            >
              <p className="font-mono text-xs text-emerald-300">{ch.code}</p>
              <p className="mt-0.5 text-sm font-semibold text-white">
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
          ))}
        </div>
      </section>
    </main>
  );
}
