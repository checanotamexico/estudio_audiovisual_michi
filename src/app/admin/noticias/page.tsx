import type { Metadata } from "next";
import {
  createNewsSourceAction,
  evaluateNewsItemsAction,
  runNewsResearchAction,
  saveEvaluationWeightsAction,
  toggleNewsSourceAction,
} from "@/app/admin/noticias/actions";
import { NewsCenterWorkspace } from "@/components/news/NewsCenterWorkspace";
import { ADMIN_NEWS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  getNewsCenterSnapshot,
  type NewsSupabaseClient,
} from "@/lib/news/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Centro de noticias · Estudio Audiovisual Michinoticiero",
  description:
    "Investigación y recopilación semiautomatizada de noticias por cobertura, tema, medio y fecha.",
};

export default async function AdminNewsCenterPage() {
  const session = await requireAdminSession({ nextPath: ADMIN_NEWS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as NewsSupabaseClient;
  const snapshot = await getNewsCenterSnapshot(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="max-w-3xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-emerald-300">
          US-010 · US-011 · Centro de noticias, investigación y evaluación editorial
        </p>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
          Centro de noticias
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Panorama diario recopilado y priorizado en 7 dimensiones editoriales con pesos
          configurables versionados, distinción explícita entre hechos, declaraciones, versiones y
          opiniones, y control humano obligatorio.
        </p>
      </section>

      <NewsCenterWorkspace
        snapshot={snapshot}
        timezone={session.profile.timezone}
        onCreateSource={createNewsSourceAction}
        onToggleSource={toggleNewsSourceAction}
        onRunResearch={runNewsResearchAction}
        onEvaluateNews={evaluateNewsItemsAction}
        onSaveEvaluationWeights={saveEvaluationWeightsAction}
      />
    </main>
  );
}
