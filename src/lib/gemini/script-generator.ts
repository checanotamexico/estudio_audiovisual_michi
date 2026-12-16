import "server-only";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

export async function generateCapsuleScript(params: {
  characterCode: string;
  characterName: string;
  editorialFunction: string;
  catchphrase: string | null;
  targetDurationSec: number;
  isTragic: boolean;
  headline: string;
  verifiedClaims: Array<{ statement: string; claim_type: string; source_outlet: string }>;
}) {
  // ~140 palabras por minuto en español hablado natural (2.3 palabras/seg)
  const targetWords = Math.round(params.targetDurationSec * 2.3);

  const toneRule = params.isTragic
    ? "TONO ESTRICTAMENTE SOBRIO, RESPETUOSO Y SERIO. PROHIBIDO usar humor, juegos de palabras felinos o muletillas."
    : `Humor ligero propio de su personalidad felina (${params.editorialFunction}), pero NUNCA distorsionando los datos. Puedes usar su muletilla ("${params.catchphrase ?? ""}") MÁXIMO UNA VEZ si encaja natural.`;

  const prompt = `
Escribe el guion hablado para una cápsula de "El Michinoticiero".
- Personaje: ${params.characterName} (${params.characterCode})
- Duración objetivo: ${params.targetDurationSec} segundos (aproximadamente ${targetWords} palabras).
- Regla de tono: ${toneRule}
- Titular: ${params.headline}
- Información verificada (usa SOLO estos datos y cita la fuente de forma natural en el texto):
${JSON.stringify(params.verifiedClaims, null, 2)}

IMPORTANTE: Devuelve ÚNICAMENTE el texto que leerá el personaje en voz alta para ElevenLabs (sin acotaciones entre corchetes, sin nombres de personaje al inicio y sin markdown).
`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      temperature: params.isTragic ? 0.2 : 0.6,
    },
  });

  const tokensUsed = response.usageMetadata?.totalTokenCount ?? 0;
  return {
    scriptText: response.text!.trim(),
    tokensUsed,
  };
}
