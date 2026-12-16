"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function approveFinalEpisode(episodeId: string) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado");

  // Validar que sea administrador activo (Propietario o Tisbe Ximena Lomelín)
  const { data: admin } = await supabase
    .from("administrators")
    .select("id, full_name, is_active")
    .eq("id", user.id)
    .eq("is_active", true)
    .single();

  if (!admin) throw new Error("Solo administradores activos pueden autorizar la publicación.");

  // Obtener episodio y cápsulas para calcular hash de versión aprobada
  const { data: episode, error: epError } = await supabase
    .from("episodes")
    .select("id, air_date, final_video_r2_key, actual_duration_sec, capsules(id, script_version, video_r2_key)")
    .eq("id", episodeId)
    .single();

  if (epError || !episode?.final_video_r2_key) {
    throw new Error("El episodio aún no tiene un video final ensamblado en R2.");
  }

  const versionPayload = JSON.stringify({
    episodeId: episode.id,
    videoKey: episode.final_video_r2_key,
    capsules: episode.capsules,
  });
  const approvedVersionHash = crypto.createHash("sha256").update(versionPayload).digest("hex");

  // Actualizar episodio a 'aprobado' (esto desbloquea el trigger SQL de publicaciones)
  const { error: updateError } = await supabase
    .from("episodes")
    .update({
      status: "aprobado",
      final_approved_by: admin.id,
      final_approved_at: new Date().toISOString(),
      approved_version_hash: approvedVersionHash,
      updated_at: new Date().toISOString(),
    })
    .eq("id", episodeId);

  if (updateError) throw new Error(updateError.message);

  // Marcar paquetes de publicación como 'autorizada'
  await supabase
    .from("publications")
    .update({ status: "autorizada" })
    .eq("episode_id", episodeId)
    .eq("status", "pendiente_aprobacion");

  revalidatePath("/aprobacion");
  revalidatePath("/distribucion");
}
