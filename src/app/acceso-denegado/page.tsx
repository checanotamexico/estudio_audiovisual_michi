import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/actions/auth";
import { LogoutButton } from "@/components/auth/LogoutButton";
import { buildLoginRedirectUrl } from "@/lib/auth/redirects";
import { ADMIN_HOME_PATH } from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Acceso denegado · Estudio Audiovisual Michinoticiero",
  description:
    "La cuenta autenticada no cuenta con autorización administrativa activa.",
};

export default async function AccessDeniedPage() {
  const resolution = await getAdminAuthContext();

  if (resolution.status === "authorized") {
    redirect(ADMIN_HOME_PATH);
  }

  if (resolution.status === "unauthenticated") {
    redirect(buildLoginRedirectUrl(undefined, resolution.reason));
  }

  if (resolution.status === "error") {
    redirect(
      buildLoginRedirectUrl(
        undefined,
        resolution.reason === "misconfigured"
          ? "service_unavailable"
          : "connection_error",
      ),
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-10 md:px-10">
      <header className="flex items-center justify-between border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-amber-300">
            Michinoticiero
          </p>
          <p className="mt-1 text-sm text-slate-400">
            Estudio audiovisual · Verificación administrativa
          </p>
        </div>
        <Link
          href="/"
          className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-slate-300 transition hover:border-amber-300/40 hover:text-amber-200"
        >
          Volver al inicio
        </Link>
      </header>

      <section className="my-auto flex flex-1 items-center justify-center py-12">
        <div
          role="alert"
          className="w-full max-w-lg rounded-2xl border border-rose-400/30 bg-[#111c2e]/90 p-7 shadow-2xl shadow-black/30 sm:p-8"
        >
          <span className="inline-flex items-center rounded-full border border-rose-400/35 bg-rose-500/15 px-3 py-1 text-xs font-medium text-rose-200">
            Acceso denegado
          </span>

          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-50">
            Esta cuenta no tiene autorización administrativa activa
          </h1>

          <p className="mt-3 text-sm leading-6 text-slate-300">
            Aunque tu sesión está autenticada
            {resolution.email ? ` (${resolution.email})` : ""}, el acceso al Estudio Audiovisual
            Michinoticiero está restringido exclusivamente al administrador autorizado con perfil
            activo.
          </p>

          <p className="mt-3 text-xs leading-5 text-slate-400">
            Si consideras que se trata de un error, cierra sesión e ingresa con la cuenta
            administrativa autorizada o solicita la verificación del perfil en el servidor.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <LogoutButton action={logoutAction} variant="prominent" label="Cerrar sesión" />
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-xl border border-white/15 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-white/30"
            >
              Ir al inicio
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
