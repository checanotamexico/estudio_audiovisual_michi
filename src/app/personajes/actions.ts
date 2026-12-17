"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uploadToR2 } from "@/lib/r2";

async function assertActiveAdmin() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado");

  const { data: admin } = await supabase
    .from("administrators")
    .select("id, full_name, is_active")
    .eq("id", user.id)
    .eq("is_active", true)
    .single();

  if (!admin) throw new Error("Acceso denegado: solo administradores activos.");
  return { supabase, admin };
}

// 1. Subir imagen maestra canónica o loop base 3D a Cloudflare R2
export async function uploadCharacterAsset(formData: FormData) {
  const { supabase } = await assertActiveAdmin();
  const characterId = formData.get("characterId") as string;
  const code = formData.get("code") as string;
  const assetType = formData.get("assetType") as "master_image" | "base_loop";
  const file = formData.get("file") as File;

  if (!file || file.size === 0) throw new Error("Archivo vacío");

  const ext = file.name.split(".").pop() || "png";
  const r2Key = `maestros/${code.toLowerCase()}-${assetType}-v${Date.now()}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  await uploadToR2(r2Key, buffer, file.type);

  const updateField = assetType === "master_image" 
    ? { master_image_r2_key: r2Key } 
    : { base_loop_r2_key: r2Key };

  const { error } = await supabase
    .from("characters")
    .update({ ...updateField, updated_at: new Date().toISOString() })
    .eq("id", characterId);

  if (error) throw new Error(error.message);
  revalidatePath("/personajes");
}

// 2. Firmar aprobación DOC-06 (visual, editorial, ethics, legal)
export async function signInitialApproval(
  characterId: string,
  approvalArea: "visual" | "editorial" | "ethics" | "legal"
) {
  const { supabase, admin } = await assertActiveAdmin();

  // Inserta o actualiza la firma en tu tabla character_initial_approvals
  const { error: approvalError } = await supabase
    .from("character_initial_approvals")
    .upsert(
      {
        character_id: characterId,
        area: approvalArea, // Ajusta el nombre de columna si tu tabla usa 'approval_type' o 'domain'
        approved_by: admin.id,
        approved_at: new Date().toISOString(),
      },
      { onConflict: "character_id,area" }
    );

  if (approvalError) throw new Error(approvalError.message);

  // Verifica si ya están las 4 áreas firmadas para desbloquear el personaje
  const { count } = await supabase
    .from("character_initial_approvals")
    .select("*", { count: "exact", head: true })
    .eq("character_id", characterId);

  if ((count ?? 0) >= 4) {
    await supabase
      .from("characters")
      .update({ initial_governance_complete: true })
      .eq("id", characterId);
  }

  revalidatePath("/personajes");
}

// 3. Probar voz fija en ElevenLabs sin guardar aún en R2 (devuelve audio base64)
export async function testCharacterVoice(voiceId: string, sampleText: string) {
  await assertActiveAdmin();
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) throw new Error("Falta la variable obligatoria ELEVENLABS_API_KEY.");
  if (!voiceId.trim()) throw new Error("voiceId es obligatorio.");

  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: sampleText,
      model_id: "eleven_flash_v2_5", // Modelo rápido y económico
      voice_settings: { stability: 0.65, similarity_boost: 0.80 },
    }),
  });

  if (!response.ok) throw new Error("Error al generar muestra de voz en ElevenLabs");

  const arrayBuffer = await response.arrayBuffer();
  const base64Audio = Buffer.from(arrayBuffer).toString("base64");
  return `data:audio/mpeg;base64,${base64Audio}`;
}

