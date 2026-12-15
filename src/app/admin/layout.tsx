import type { Metadata } from "next";
import Link from "next/link";
import { logoutAction } from "@/app/actions/auth";
import { LogoutButton } from "@/components/auth/LogoutButton";
import {
  ADMIN_APPROVALS_PATH,
  ADMIN_ASSETS_PATH,
  ADMIN_CHARACTERS_PATH,
  ADMIN_DOSSIERS_PATH,
  ADMIN_HOME_PATH,
  ADMIN_NEWS_PATH,
  ADMIN_RUNDOWN_PATH,
  ADMIN_SCENERY_PATH,
  ADMIN_SCRIPTS_PATH,
} from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Panel administrativo · Estudio Audiovisual Michinoticiero",
  description:
    "Panel interno protegido para la operación editorial del Estudio Audiovisual Michinoticiero.",
};

export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await requireAdminSession({ nextPath: ADMIN_HOME_PATH });

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-8 md:px-10">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div className="flex flex-wrap items-center gap-6">
          <Link href={ADMIN_HOME_PATH} className="group">
            <p className="text-xs font-semibold uppercase tracking-[0.28em] text-amber-300 group-hover:text-amber-200">
              Michinoticiero
            </p>
            <p className="mt-1 text-sm text-slate-400">
              Estudio audiovisual · Panel administrativo
            </p>
          </Link>

          <nav aria-label="Navegación administrativa" className="flex flex-wrap items-center gap-2">
            <Link
              href={ADMIN_HOME_PATH}
              className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/20 hover:bg-white/[0.08]"
            >
              Resumen
            </Link>
            <Link
              href={ADMIN_NEWS_PATH}
              className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:border-emerald-400/50 hover:bg-emerald-400/15"
            >
              Centro de noticias
            </Link>
            <Link
              href={ADMIN_DOSSIERS_PATH}
              className="rounded-xl border border-sky-300/30 bg-sky-300/10 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:border-sky-300/50 hover:bg-sky-300/15"
            >
              Expedientes editoriales
            </Link>
            <Link
              href={ADMIN_RUNDOWN_PATH}
              className="rounded-xl border border-indigo-300/30 bg-indigo-300/10 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:border-indigo-300/50 hover:bg-indigo-300/15"
            >
              Escaleta (sin relleno)
            </Link>
            <Link
              href={ADMIN_SCRIPTS_PATH}
              className="rounded-xl border border-violet-300/30 bg-violet-300/10 px-3 py-1.5 text-xs font-semibold text-violet-200 transition hover:border-violet-300/50 hover:bg-violet-300/15"
            >
              Guiones y rundown
            </Link>
            <Link
              href={ADMIN_CHARACTERS_PATH}
              className="rounded-xl border border-emerald-300/30 bg-emerald-300/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:border-emerald-300/50 hover:bg-emerald-300/15"
            >
              Personajes (DOC-06)
            </Link>
            <Link
              href={ADMIN_SCENERY_PATH}
              className="rounded-xl border border-teal-300/30 bg-teal-300/10 px-3 py-1.5 text-xs font-semibold text-teal-200 transition hover:border-teal-300/50 hover:bg-teal-300/15"
            >
              Escenarios y utilería
            </Link>
            <Link
              href={ADMIN_ASSETS_PATH}
              className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/20 hover:bg-white/[0.08]"
            >
              Activos
            </Link>
            <Link
              href={ADMIN_APPROVALS_PATH}
              className="rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:border-amber-300/50 hover:bg-amber-300/15"
            >
              Aprobaciones editoriales
            </Link>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs text-emerald-200">
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 rounded-full bg-emerald-400"
            />
            <span>Sesión activa</span>
          </div>

          <div className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-right">
            <p className="text-xs font-medium text-slate-100">
              {session.profile.displayName}
            </p>
            <p className="text-[11px] text-slate-400">
              Administrador{session.email ? ` · ${session.email}` : ""}
            </p>
          </div>

          <LogoutButton action={logoutAction} />
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-8 text-xs text-slate-500">
        <span>Estudio Audiovisual Michinoticiero · Acceso restringido al administrador</span>
        <span>Zona horaria operativa: {session.profile.timezone}</span>
      </footer>
    </div>
  );
}
