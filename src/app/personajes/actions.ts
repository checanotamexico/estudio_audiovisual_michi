"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function assertActiveAdmin() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw new Error("No autenticado.");

  const { data: admin, error } = await supabase
    .from("admin_profiles")
    .select("id, display_name")
    .eq("auth_user_id", user.id)
    .eq("is_active", true)
    .single();
  if (error || !admin) throw new Error("Acceso denegado: se requiere un perfil administrativo activo.");
  return { supabase, admin };
}

/** La carga vigente requiere registrar media_assets y crear una versión inmutable. */
export async function uploadCharacterAsset(): Promise<never> {
  throw new Error(
    "Carga desactivada en esta ruta legado. Usa /admin/personajes y /admin/activos para registrar activos versionados.",
  );
}

/** Registra DOC-06 por la RPC con character_version_id obligatorio. */
export async function signInitialApproval(
  characterId: string,
  characterVersionId: string,
  reviewArea: "produccion_visual" | "direccion_editorial" | "etica_diversidad" | "legal",
) {
  const { supabase, admin } = await assertActiveAdmin();
  const { data, error } = await supabase.rpc("record_character_initial_approval", {
    p_character_id: characterId,
    p_character_version_id: characterVersionId,
    p_review_area: reviewArea,
    p_decision: "approved",
    p_reviewer_name: admin.display_name,
    p_notes: null,
  });
  if (error || !data) throw new Error(error?.message ?? "No fue posible registrar la aprobación DOC-06.");
  revalidatePath("/admin/personajes");
  return data;
}

export async function testCharacterVoice(voiceId: string, sampleText: string) {
  await assertActiveAdmin();
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) throw new Error("Falta la variable obligatoria ELEVENLABS_API_KEY.");
  if (!voiceId.trim()) throw new Error("voiceId es obligatorio.");

  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: sampleText,
        model_id: "eleven_flash_v2_5",
        voice_settings: { stability: 0.65, similarity_boost: 0.8 },
      }),
    },
  );

  if (!response.ok) throw new Error("Error al generar muestra de voz en ElevenLabs.");
  const arrayBuffer = await response.arrayBuffer();
  return `data:audio/mpeg;base64,${Buffer.from(arrayBuffer).toString("base64")}`;
}
