export const ELEVENLABS_MODEL_ID = "eleven_flash_v2_5";

export const OFFICIAL_CHARACTER_CODES = Object.freeze([
  "CAT-01",
  "CAT-02",
  "CAT-03",
  "CAT-04",
  "CAT-05",
  "CAT-06",
  "CAT-07",
  "CAT-08",
]);

/**
 * Resuelve el voice_id fijo de ElevenLabs para un personaje oficial (CAT-01 a CAT-08).
 * Prioriza `voice_profile_spec.providerVoiceRef` en Supabase y permite respaldo
 * por variable de entorno `ELEVENLABS_VOICE_ID_CAT_01..08`.
 */
export function resolveCharacterVoiceId(characterCode, voiceProfileSpec) {
  if (!OFFICIAL_CHARACTER_CODES.includes(characterCode)) {
    throw new Error(
      `Código de personaje no oficial: "${characterCode}". Se esperaba CAT-01..CAT-08.`,
    );
  }

  const specVoiceId =
    typeof voiceProfileSpec?.providerVoiceRef === "string"
      ? voiceProfileSpec.providerVoiceRef.trim()
      : "";
  if (specVoiceId) {
    return specVoiceId;
  }

  const envKey = `ELEVENLABS_VOICE_ID_${characterCode.replace("-", "_")}`;
  const envVoiceId = process.env[envKey]?.trim() || "";
  if (envVoiceId) {
    return envVoiceId;
  }

  throw new Error(
    `Falta voice_id fijo de ElevenLabs para ${characterCode}. Configura voice_profile_spec.providerVoiceRef o ${envKey}.`,
  );
}

/**
 * Sintetiza el texto de un segmento usando ElevenLabs `eleven_flash_v2_5`.
 */
export async function synthesizeSpeechWithElevenLabs({
  apiKey,
  voiceId,
  text,
  voiceSettings = { stability: 0.65, similarity_boost: 0.8 },
  fetchImpl = fetch,
}) {
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    throw new Error("El texto a sintetizar con ElevenLabs no puede estar vacío.");
  }
  if (!apiKey || !String(apiKey).trim()) {
    throw new Error("Falta ELEVENLABS_API_KEY para síntesis vocal.");
  }
  if (!voiceId || !String(voiceId).trim()) {
    throw new Error("voiceId es obligatorio para síntesis vocal en ElevenLabs.");
  }

  const response = await fetchImpl(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: cleanText,
        model_id: ELEVENLABS_MODEL_ID,
        voice_settings: voiceSettings,
      }),
    },
  );

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(
      `ElevenLabs TTS falló (${response.status}): ${errorBody.slice(0, 300)}`,
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = Buffer.from(arrayBuffer);
  if (audioBuffer.byteLength === 0) {
    throw new Error("ElevenLabs devolvió un archivo de audio vacío.");
  }

  return {
    audioBuffer,
    characterCount: cleanText.length,
    modelId: ELEVENLABS_MODEL_ID,
    mimeType: "audio/mpeg",
  };
}
