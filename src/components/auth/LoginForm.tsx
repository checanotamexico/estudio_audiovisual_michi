"use client";

import { useActionState, useState, type FormEvent } from "react";
import {
  INITIAL_LOGIN_ACTION_STATE,
  type LoginActionState,
  type LoginFieldErrors,
  parseLoginFormData,
} from "@/lib/auth/validation";

interface LoginFormProps {
  nextPath: string;
  action: (
    previousState: LoginActionState,
    formData: FormData,
  ) => Promise<LoginActionState>;
}

export function LoginForm({ nextPath, action }: LoginFormProps) {
  const [state, formAction, isPending] = useActionState(
    action,
    INITIAL_LOGIN_ACTION_STATE,
  );
  const [clientFieldErrors, setClientFieldErrors] = useState<LoginFieldErrors>({});
  const [clientMessage, setClientMessage] = useState<string | null>(null);

  const fieldErrors: LoginFieldErrors = {
    email: clientFieldErrors.email ?? state.fieldErrors.email,
    password: clientFieldErrors.password ?? state.fieldErrors.password,
  };

  const bannerMessage = clientMessage ?? state.message;
  const isConnectionError = !clientMessage && state.status === "connection_error";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (isPending) {
      event.preventDefault();
      return;
    }

    const formData = new FormData(event.currentTarget);
    const validation = parseLoginFormData({
      email: formData.get("email"),
      password: formData.get("password"),
      next: formData.get("next"),
    });

    if (!validation.success) {
      event.preventDefault();
      setClientFieldErrors(validation.fieldErrors);
      setClientMessage(validation.message);
      return;
    }

    setClientFieldErrors({});
    setClientMessage(null);
  }

  return (
    <form
      action={formAction}
      onSubmit={handleSubmit}
      noValidate
      aria-busy={isPending}
      className="space-y-5"
    >
      <input type="hidden" name="next" value={nextPath} />

      {bannerMessage ? (
        <div
          role="alert"
          aria-live="assertive"
          className={
            isConnectionError
              ? "rounded-xl border border-amber-300/35 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"
              : "rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100"
          }
        >
          <p className="font-medium">
            {isConnectionError ? "Error de conexión" : "No se pudo iniciar sesión"}
          </p>
          <p className="mt-1 text-xs leading-5 opacity-90">{bannerMessage}</p>
        </div>
      ) : null}

      <div>
        <label
          htmlFor="email"
          className="block text-sm font-medium text-slate-200"
        >
          Correo electrónico
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          disabled={isPending}
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={fieldErrors.email ? "email-error" : undefined}
          onChange={() => {
            if (clientFieldErrors.email || clientMessage) {
              setClientFieldErrors((prev) => ({ ...prev, email: undefined }));
              setClientMessage(null);
            }
          }}
          placeholder="admin@ejemplo.com"
          className="mt-2 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-300/70 focus:outline-none focus:ring-2 focus:ring-amber-300/30 disabled:cursor-not-allowed disabled:opacity-60"
        />
        {fieldErrors.email ? (
          <p id="email-error" role="alert" className="mt-1.5 text-xs text-rose-300">
            {fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor="password"
          className="block text-sm font-medium text-slate-200"
        >
          Contraseña
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          disabled={isPending}
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={fieldErrors.password ? "password-error" : undefined}
          onChange={() => {
            if (clientFieldErrors.password || clientMessage) {
              setClientFieldErrors((prev) => ({ ...prev, password: undefined }));
              setClientMessage(null);
            }
          }}
          placeholder="••••••••••••"
          className="mt-2 block w-full rounded-xl border border-white/15 bg-[#0b1220] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-amber-300/70 focus:outline-none focus:ring-2 focus:ring-amber-300/30 disabled:cursor-not-allowed disabled:opacity-60"
        />
        {fieldErrors.password ? (
          <p id="password-error" role="alert" className="mt-1.5 text-xs text-rose-300">
            {fieldErrors.password}
          </p>
        ) : null}
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-300 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-300/60 focus:ring-offset-2 focus:ring-offset-[#111c2e] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isPending ? (
          <>
            <span
              aria-hidden="true"
              className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-900/30 border-t-slate-950"
            />
            <span>Autenticando…</span>
          </>
        ) : (
          <span>Iniciar sesión</span>
        )}
      </button>

      <p aria-live="polite" className="sr-only">
        {isPending ? "Validando credenciales administrativas." : ""}
      </p>
    </form>
  );
}
