import "server-only";
import { GoogleGenAI, Type, Schema } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

// Esquema JSON estricto para que Gemini nunca rompa la estructura de la BD
const evaluatedNewsSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    assigned_character_code: {
      type: Type.STRING,
      description: "Código del personaje asignado: CAT-01 a CAT-08. Si is_tragic es true, DEBE ser CAT-01.",
    },
    editorial_score: {
      type: Type.NUMBER,
      description: "Puntaje de 0.00 a 10.00 según impacto social, urgencia, actualidad e interés público.",
    },
    score_rationale: {
      type: Type.STRING,
      description: "Explicación breve y objetiva del porqué de la calificación y prioridad.",
    },
    is_tragic: {
      type: Type.BOOLEAN,
      description: "True si la nota involucra muertes, tragedias, desastres graves o delitos violentos.",
    },
    verified_claims: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          statement: { type: Type.STRING },
          claim_type: {
            type: Type.STRING,
            description: "Clasificación estricta: 'hecho' | 'declaracion' | 'version' | 'opinion'",
          },
          source_outlet: { type: Type.STRING },
        },
        required: ["statement", "claim_type", "source_outlet"],
      },
    },
  },
  required: [
    "assigned_character_code",
    "editorial_score",
    "score_rationale",
    "is_tragic",
    "verified_claims",
  ],
};

export async function evaluateNewsWithGemini(rawArticle: {
  headline: string;
  content: string;
  region: string;
  sourceUrl: string;
  outlet: string;
}) {
  const prompt = `
Eres el Editor Jefe de "El Michinoticiero". Analiza la siguiente noticia con rigor periodístico.
REGLAS INQUEBRANTABLES:
1. NO inventes datos, cifras ni fuentes.
2. Distingue estrictamente entre hechos comprobados ('hecho'), dichos de funcionarios/testigos ('declaracion'), reportes preliminares ('version') y análisis ('opinion').
3. Asigna el personaje ideal según sección y región:
   - CAT-01 (Gatalina Ríos): Conducción central, noticias nacionales/CDMX de alto impacto y TODA nota trágica/grave.
   - CAT-02 (Michi Reportero): Calle, transporte y vida urbana (Edomex / Valle de México / Querétaro).
   - CAT-03 (Lic. Garras): Política, congreso e instituciones (Edomex / Nacional).
   - CAT-04 (Michelle Michi): Espectáculos, cultura pop y tendencias (CDMX).
   - CAT-05 (Don Ronroneo): Costumbres, tradiciones y vida local (Querétaro).
   - CAT-06 (La Checadora): Verificación de rumores o noticias virales "¿Neta o fake?" (CDMX / Nacional).
   - CAT-07 (Madame Miaurora): Clima, contingencias ambientales y horóscopo (Edomex / Valle de México).
   - CAT-08 (Mimoso): Deportes (Valle de México / Nacional).
4. Si la noticia es trágica o luctuosa (is_tragic = true), asigna OBLIGATORIAMENTE a CAT-01.

Noticia a evaluar:
- Región: ${rawArticle.region}
- Medio: ${rawArticle.outlet}
- Titular: ${rawArticle.headline}
- Texto: ${rawArticle.content}
`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: evaluatedNewsSchema,
      temperature: 0.1, // Temperatura baja para máxima objetividad editorial
    },
  });

  const result = JSON.parse(response.text!);
  const tokensUsed = response.usageMetadata?.totalTokenCount ?? 0;

  return { evaluation: result, tokensUsed };
}
