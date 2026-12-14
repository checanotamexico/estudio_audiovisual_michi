import type { Metadata } from "next";
import { createDossierAction } from "@/app/admin/expedientes/actions";
import { EditorialDossiersIndex } from "@/components/dossier/EditorialDossiersIndex";
import { ADMIN_DOSSIERS_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";
import {
  listEditorialDossiers,
  type DossierSupabaseClient,
} from "@/lib/dossier/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Expedientes editoriales · Estudio Audiovisual Michinoticiero",
  description:
    "Expediente digital por noticia con trazabilidad de fuentes, evidencias, verificaciones, versiones y correcciones.",
};

export default async function AdminDossiersPage() {
  const session = await requireAdminSession({ nextPath: ADMIN_DOSSIERS_PATH });
  const supabase =
    (await createSupabaseServerClient()) as unknown as DossierSupabaseClient;
  const snapshot = await listEditorialDossiers(supabase);

  return (
    <main className="space-y-8 pb-10">
      <section className="max-w-3xl">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.22em] text-sky-300">
          US-007 · Expediente editorial y trazabilidad de fuentes
        </p>
        <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
          Expedientes editoriales
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Documenta el origen de cada noticia, conserva URL y fecha de consulta de cada fuente,
          clasifica hechos frente a declaraciones u opiniones, registra verificaciones, contradicciones,
          versiones y correcciones, y rastrea qué emisiones y cápsulas utilizan cada noticia.
        </p>
      </section>

      <EditorialDossiersIndex
        snapshot={snapshot}
        timezone={session.profile.timezone}
        onCreateDossier={createDossierAction}
      />
    </main>
  );
}
