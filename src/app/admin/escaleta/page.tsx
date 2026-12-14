import type { Metadata } from "next";
import {
  recordRundownCoverageAction,
  saveCoveragePolicyAction,
} from "@/app/admin/escaleta/actions";
import { RundownCoverageWorkspace } from "@/components/rundown/RundownCoverageWorkspace";
import { ADMIN_RUNDOWN_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import type { NewsSupabaseClient } from "@/lib/news/server";
import { getRundownCoverageSnapshot } from "@/lib/rundown/coverage-server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Escaleta y control sin relleno · Estudio Audiovisual Michinoticiero",
  description:
    "Detección de secciones con cobertura insuficiente, propuestas de contexto/seguimiento/servicio público y redistribución de tiempo sujeta a aprobación.",
};

export default async function AdminRundownCoveragePage() {
  const session = await requireAdminSession({ nextPath: ADMIN_RUNDOWN_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as NewsSupabaseClient;
  const snapshot = await getRundownCoverageSnapshot(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="max-w-3xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-indigo-300">
          US-013 · Escaleta y control editorial · Principio “no rellenar secciones”
        </p>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
          Control de contenido y ausencia de relleno
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Evalúa la suficiencia de noticias calificadas por sección. Cuando una sección presenta{" "}
          <strong className="text-amber-200">cobertura insuficiente</strong>, propone alternativas
          etiquetadas de <em>contexto</em>, <em>seguimiento</em> y <em>servicio público</em>, más
          reducción y redistribución de tiempo sujetas a aprobación humana — nunca inventa noticias.
        </p>
      </section>

      <RundownCoverageWorkspace
        snapshot={snapshot}
        timezone={session.profile.timezone}
        onRecordCoverage={recordRundownCoverageAction}
        onSavePolicy={saveCoveragePolicyAction}
      />
    </main>
  );
}
