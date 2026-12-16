export const dynamic = "force-dynamic";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSignedR2Url } from "@/lib/r2";
import { approveFinalEpisode } from "./actions";

export default async function CentroAprobacionPage() {
  const supabase = await createSupabaseServerClient();

  const { data: episodes } = await supabase
    .from("episodes")
    .select(`
      *,
      administrators:final_approved_by (full_name),
      capsules (id, character_code, segment_order, duration_sec, capsule_status)
    `)
    .in("status", ["pendiente_aprobacion_final", "aprobado", "qa"])
    .order("air_date", { ascending: false })
    .limit(5);

  const episodesWithVideo = await Promise.all(
    (episodes ?? []).map(async (ep) => ({
      ...ep,
      signedVideoUrl: ep.final_video_r2_key
        ? await getSignedR2Url(ep.final_video_r2_key, 7200)
        : null,
    }))
  );

  return (
    <main className="p-6 max-w-5xl mx-auto space-y-8">
      <header className="border-b pb-4">
        <h1 className="text-2xl font-bold">Centro de Aprobación Final</h1>
        <p className="text-sm text-muted-foreground">
          Ningún programa se publica sin autorización expresa del Propietario o de Tisbe Ximena Lomelín.
        </p>
      </header>

      {episodesWithVideo.map((ep) => (
        <section key={ep.id} className="border rounded-xl p-6 space-y-4 bg-card shadow-sm">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-xl font-semibold">{ep.title} ({ep.air_date})</h2>
              <p className="text-xs text-muted-foreground">
                Duración real: {Math.floor((ep.actual_duration_sec ?? 0) / 60)}m {(ep.actual_duration_sec ?? 0) % 60}s · Estado: <strong>{ep.status}</strong>
              </p>
            </div>

            {ep.status === "aprobado" ? (
              <span className="px-3 py-1.5 rounded-md bg-emerald-100 text-emerald-900 text-xs font-semibold">
                Autorizado por {ep.administrators?.full_name}
              </span>
            ) : (
              <form action={approveFinalEpisode.bind(null, ep.id)}>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:opacity-90"
                >
                  Aprobar Emisión Final
                </button>
              </form>
            )}
          </div>

          {ep.signedVideoUrl && (
            <video
              src={ep.signedVideoUrl}
              controls
              className="w-full rounded-lg border bg-black max-h-[480px]"
            />
          )}
        </section>
      ))}
    </main>
  );
}
