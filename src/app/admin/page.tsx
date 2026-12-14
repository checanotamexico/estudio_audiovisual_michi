import Link from "next/link";
import {
  ADMIN_APPROVALS_PATH,
  ADMIN_ASSETS_PATH,
  ADMIN_CHARACTERS_PATH,
  ADMIN_DOSSIERS_PATH,
  ADMIN_HOME_PATH,
  ADMIN_NEWS_PATH,
  ADMIN_RUNDOWN_PATH,
  ADMIN_SCENERY_PATH,
} from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

const studioAreas = [
  [
    "01",
    "Mesa editorial",
    "Expedientes editoriales, fuentes, evidencias, verificaciones y trazabilidad.",
    "US-007 activo",
  ],
  [
    "02",
    "Personajes y activos",
    "Ocho identidades oficiales (CAT-01 a CAT-08), voces y referencias maestras.",
    "Gobernanza DOC-06",
  ],
  [
    "03",
    "Producción audiovisual",
    "Guiones, cápsulas, animación, edición y control de calidad.",
    "Pipeline protegido",
  ],
  [
    "04",
    "Aprobación y publicación",
    "Revisión humana obligatoria sobre versión final y distribución multiplataforma.",
    "Control editorial",
  ],
] as const;

export default async function AdminDashboardPage() {
  const session = await requireAdminSession({ nextPath: ADMIN_HOME_PATH });

  return (
    <main className="space-y-10 pb-10">
      <section className="max-w-3xl">
        <p className="mb-3 text-sm font-semibold uppercase tracking-[0.22em] text-sky-300">
          Centro de operaciones · Sesión verificada
        </p>
        <h1 className="text-3xl font-semibold leading-tight tracking-tight md:text-5xl">
          Bienvenido, <span className="text-amber-300">{session.profile.displayName}.</span>
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-slate-300">
          Tu identidad administrativa fue validada en el servidor contra{" "}
          <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-amber-200">
            admin_profiles
          </code>
          . Ninguna acción editorial ni publicación se ejecuta automáticamente al iniciar sesión.
        </p>
      </section>

      <section
        aria-label="Resumen de identidad administrativa"
        className="grid gap-4 sm:grid-cols-3"
      >
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-400">Rol verificado</p>
          <p className="mt-2 text-lg font-semibold text-slate-100">
            Administrador único (MVP)
          </p>
          <p className="mt-1 text-xs text-emerald-300">Perfil activo en servidor</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-400">Cuenta autenticada</p>
          <p className="mt-2 truncate text-lg font-semibold text-slate-100">
            {session.email ?? "Administrador autorizado"}
          </p>
          <p className="mt-1 text-xs text-slate-400">Sesión SSR mediante cookies seguras</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-400">Zona horaria</p>
          <p className="mt-2 text-lg font-semibold text-slate-100">
            {session.profile.timezone}
          </p>
          <p className="mt-1 text-xs text-slate-400">Configuración de perfil administrativo</p>
        </div>
      </section>

      <section aria-label="Áreas del estudio" className="grid gap-4 sm:grid-cols-2">
        {studioAreas.map(([number, title, description, badge]) => {
          const isDossierCard = number === "01";
          const isApprovalsCard = number === "04";
          const isCharactersCard = number === "02";
          return (
            <article
              key={number}
              className={
                isDossierCard
                  ? "rounded-2xl border border-sky-300/30 bg-sky-300/[0.05] p-6"
                  : isCharactersCard
                    ? "rounded-2xl border border-emerald-300/30 bg-emerald-300/[0.05] p-6"
                    : isApprovalsCard
                      ? "rounded-2xl border border-amber-300/30 bg-amber-300/[0.05] p-6"
                      : "rounded-2xl border border-white/10 bg-white/[0.04] p-6"
              }
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-amber-300">{number}</p>
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-slate-300">
                  {badge}
                </span>
              </div>
              <h2 className="mt-4 text-xl font-semibold">{title}</h2>
              <p className="mt-2 leading-7 text-slate-400">{description}</p>
              {isDossierCard ? (
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link
                    href={ADMIN_NEWS_PATH}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-300"
                  >
                    Centro de noticias (US-010)
                    <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href={ADMIN_DOSSIERS_PATH}
                    className="inline-flex items-center gap-2 rounded-xl bg-sky-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-200"
                  >
                    Expedientes editoriales
                    <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href={ADMIN_RUNDOWN_PATH}
                    className="inline-flex items-center gap-2 rounded-xl border border-indigo-300/40 bg-indigo-300/15 px-4 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-300/25"
                  >
                    Control de escaleta (US-013)
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              ) : null}
              {isCharactersCard ? (
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link
                    href={ADMIN_CHARACTERS_PATH}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-200"
                  >
                    Abrir estudio de personajes
                    <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href={ADMIN_SCENERY_PATH}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-teal-200"
                  >
                    Escenarios y utilería
                    <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href={ADMIN_ASSETS_PATH}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/15 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-white/30"
                  >
                    Biblioteca de activos
                  </Link>
                </div>
              ) : null}
              {isApprovalsCard ? (
                <div className="mt-5">
                  <Link
                    href={ADMIN_APPROVALS_PATH}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-200"
                  >
                    Abrir bandeja de aprobaciones
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              ) : null}
            </article>
          );
        })}
      </section>

      <aside className="rounded-2xl border border-sky-300/20 bg-sky-300/[0.06] p-5">
        <p className="font-medium text-sky-100">Regla editorial innegociable</p>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          Ningún contenido se publica sin la aprobación expresa del administrador sobre la versión
          final. La ausencia de aprobación mantiene el material en espera.
        </p>
      </aside>
    </main>
  );
}
