import Link from "next/link";
import { ADMIN_HOME_PATH } from "@/lib/auth/routes";

const areas = [
  ["01", "Mesa editorial", "Noticias, verificación, selección y escaleta."],
  ["02", "Personajes y activos", "Ocho identidades oficiales, voces y referencias maestras."],
  ["03", "Producción audiovisual", "Guiones, cápsulas, animación, edición y control de calidad."],
  ["04", "Aprobación y publicación", "Revisión humana obligatoria y distribución multiplataforma."],
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-6 py-12 md:px-10">
      <header className="mb-16 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.28em] text-amber-300">Michinoticiero</p>
          <p className="mt-1 text-sm text-slate-400">Estudio audiovisual · Plataforma interna</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-full border border-amber-300/30 px-3 py-1 text-xs text-amber-200">
            Fundación técnica
          </span>
          <Link
            href={ADMIN_HOME_PATH}
            className="rounded-full bg-amber-300 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-200"
          >
            Acceso administrativo
          </Link>
        </div>
      </header>

      <section className="max-w-3xl">
        <p className="mb-4 text-sm font-semibold uppercase tracking-[0.22em] text-sky-300">Centro de operaciones</p>
        <h1 className="text-4xl font-semibold leading-tight tracking-tight md:text-6xl">
          La redacción y el estudio, <span className="text-amber-300">en un mismo lugar.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-300">
          Base de la plataforma para investigar, producir, revisar y preparar la distribución
          de El Michinoticiero con inteligencia artificial y control editorial humano.
        </p>
      </section>

      <section className="mt-14 grid gap-4 sm:grid-cols-2">
        {areas.map(([number, title, description]) => (
          <article key={number} className="rounded-2xl border border-white/10 bg-white/[0.04] p-6">
            <p className="text-sm text-amber-300">{number}</p>
            <h2 className="mt-4 text-xl font-semibold">{title}</h2>
            <p className="mt-2 leading-7 text-slate-400">{description}</p>
          </article>
        ))}
      </section>

      <aside className="mt-10 rounded-2xl border border-sky-300/20 bg-sky-300/[0.06] p-5">
        <p className="font-medium text-sky-100">Regla editorial innegociable</p>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          Ningún contenido se publica sin la aprobación expresa del administrador sobre la versión final.
          La ausencia de aprobación mantiene el material en espera.
        </p>
      </aside>

      <footer className="mt-auto pt-16 text-xs text-slate-500">
        Fundación técnica · No conectado todavía a servicios productivos.
      </footer>
    </main>
  );
}
