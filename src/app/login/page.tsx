import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { loginAction } from "@/app/login/actions";
import {
  type LoginReason,
  parseLoginReason,
  sanitizeRedirectPath,
} from "@/lib/auth/redirects";
import { ACCESS_DENIED_PATH, ADMIN_HOME_PATH } from "@/lib/auth/routes";
import { getAdminAuthContext } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Acceso administrativo · Estudio Audiovisual Michinoticiero",
  description:
    "Inicio de sesión restringido para el administrador del Estudio Audiovisual Michinoticiero.",
};

interface LoginPageProps {
  searchParams: Promise<{
    next?: string | string[];
    reason?: string | string[];
  }>;
}

function getReasonBanner(reason: LoginReason | null): {
  title: string;
  body: string;
  tone: "info" | "warning" | "success";
} | null {
  switch (reason) {
    case "session_expired":
      return {
        title: "Sesión expirada",
        body: "Tu sesión dejó de ser válida. Inicia sesión nuevamente para continuar.",
        tone: "warning",
      };
    case "signed_out":
      return {
        title: "Sesión cerrada",
        body: "Tu sesión administrativa se cerró correctamente.",
        tone: "success",
      };
    case "auth_required":
      return {
        title: "Acceso protegido",
        body: "Inicia sesión con tu cuenta administrativa autorizada para ingresar al panel.",
        tone: "info",
      };
    case "connection_error":
    case "service_unavailable":
      return {
        title: "Servicio de autenticación no disponible",
        body: "No fue posible validar la sesión por un error de conexión o configuración. Inténtalo de nuevo.",
        tone: "warning",
      };
    default:
      return null;
  }
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeRedirectPath(params.next, ADMIN_HOME_PATH);
  const reason = parseLoginReason(params.reason);

  const authResolution = await getAdminAuthContext();
  if (authResolution.status === "authorized") {
    redirect(nextPath);
  }
  if (authResolution.status === "forbidden") {
    redirect(ACCESS_DENIED_PATH);
  }

  const effectiveReason: LoginReason | null =
    reason ??
    (authResolution.status === "unauthenticated" &&
    authResolution.reason === "session_expired"
      ? "session_expired"
      : authResolution.status === "error"
        ? authResolution.reason === "misconfigured"
          ? "service_unavailable"
          : "connection_error"
        : null);

  const notice = getReasonBanner(effectiveReason);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-10 md:px-10">
      <header className="flex items-center justify-between border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-amber-300">
            Michinoticiero
          </p>
          <p className="mt-1 text-sm text-slate-400">
            Estudio audiovisual · Acceso administrativo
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
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111c2e]/90 p-7 shadow-2xl shadow-black/30 sm:p-8">
          <div className="mb-6">
            <span className="inline-flex items-center rounded-full border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-xs font-medium text-amber-200">
              Acceso individual · Sin registro público
            </span>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-50">
              Iniciar sesión en el estudio
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              Ingresa con las credenciales del administrador autorizado para operar el panel de
              El Michinoticiero.
            </p>
          </div>

          {notice ? (
            <div
              role={notice.tone === "warning" ? "alert" : "status"}
              className={
                notice.tone === "warning"
                  ? "mb-5 rounded-xl border border-amber-300/35 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"
                  : notice.tone === "success"
                    ? "mb-5 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100"
                    : "mb-5 rounded-xl border border-sky-300/30 bg-sky-400/10 px-4 py-3 text-sm text-sky-100"
              }
            >
              <p className="font-medium">{notice.title}</p>
              <p className="mt-1 text-xs leading-5 opacity-90">{notice.body}</p>
            </div>
          ) : null}

          <LoginForm nextPath={nextPath} action={loginAction} />

          <p className="mt-6 border-t border-white/10 pt-4 text-xs leading-5 text-slate-400">
            El acceso al panel requiere sesión verificada y perfil administrativo activo. No se
            habilita el autorregistro de cuentas.
          </p>
        </div>
      </section>
    </main>
  );
}
