"use client";

import { useFormStatus } from "react-dom";

interface LogoutButtonProps {
  action: () => Promise<never>;
  variant?: "subtle" | "prominent";
  label?: string;
}

function LogoutSubmitButton({
  variant,
  label,
}: {
  variant: "subtle" | "prominent";
  label: string;
}) {
  const { pending } = useFormStatus();

  const className =
    variant === "prominent"
      ? "inline-flex items-center justify-center rounded-xl bg-amber-300 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-300/60 disabled:cursor-not-allowed disabled:opacity-60"
      : "inline-flex items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-4 py-1.5 text-xs font-medium text-slate-200 transition hover:border-amber-300/40 hover:text-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-300/40 disabled:cursor-not-allowed disabled:opacity-60";

  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={className}>
      {pending ? "Cerrando sesión…" : label}
    </button>
  );
}

export function LogoutButton({
  action,
  variant = "subtle",
  label = "Cerrar sesión",
}: LogoutButtonProps) {
  return (
    <form action={action}>
      <LogoutSubmitButton variant={variant} label={label} />
    </form>
  );
}
