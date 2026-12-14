import { z } from "zod";
import {
  CLAIM_NATURES,
  EVALUATION_DIMENSIONS,
  NOT_AVAILABLE_VALUE,
  PRIORITY_BANDS,
  RELIABILITY_FLAGS,
  type ClaimNature,
  type EvaluationDimensionKey,
  type NewsRegion,
  type NewsTopic,
  type PriorityBand,
  type ReliabilityFlag,
  type SourceReliabilityTier,
} from "@/lib/news/schema";

export {
  CLAIM_NATURES,
  EVALUATION_DIMENSIONS,
  PRIORITY_BANDS,
  RELIABILITY_FLAGS,
  type ClaimNature,
  type EvaluationDimensionKey,
  type PriorityBand,
  type ReliabilityFlag,
};

export const EVALUATION_PROMPT_VERSION = "us011-eval-v1.0.0" as const;
export const EVALUATION_RUBRIC_VERSION = "rubric-7d-v1.0.0" as const;

export const EVALUATION_DIMENSION_LABELS: Record<
  EvaluationDimensionKey,
  { label: string; shortLabel: string; description: string }
> = {
  impacto_social: {
    label: "Impacto social",
    shortLabel: "Impacto social",
    description:
      "Alcance en la vida cotidiana, servicios básicos, salud, seguridad, movilidad o bienestar ciudadano.",
  },
  relevancia_institucional: {
    label: "Relevancia política / económica / institucional",
    shortLabel: "Relev. institucional",
    description:
      "Peso en decisiones de gobierno, finanzas públicas, economía, marco legal o instituciones.",
  },
  urgencia: {
    label: "Urgencia",
    shortLabel: "Urgencia",
    description:
      "Necesidad de atención inmediata por contingencia, fecha límite, alerta activa o afectación en curso.",
  },
  actualidad: {
    label: "Actualidad",
    shortLabel: "Actualidad",
    description:
      "Frescura temporal de la noticia respecto al momento de consulta y vigencia informativa.",
  },
  consecuencias_mexico: {
    label: "Consecuencias para México",
    shortLabel: "Efecto México",
    description:
      "Repercusión directa o indirecta sobre México, Querétaro, CDMX o Estado de México.",
  },
  interes_publico: {
    label: "Interés público",
    shortLabel: "Interés público",
    description:
      "Valor cívico, rendición de cuentas, derechos ciudadanos y utilidad para la audiencia.",
  },
  confiabilidad: {
    label: "Confiabilidad",
    shortLabel: "Confiabilidad",
    description:
      "Solidez documental de la fuente, trazabilidad de metadatos, URL verificable y distinción de hechos.",
  },
};

export const CLAIM_NATURE_LABELS: Record<
  ClaimNature,
  { label: string; description: string }
> = {
  hecho: {
    label: "Hecho",
    description: "Evento, dato oficial o medida observable respaldada en la fuente.",
  },
  declaracion: {
    label: "Declaración",
    description: "Afirmación, postura o promesa atribuida explícitamente a una persona o institución.",
  },
  version: {
    label: "Versión",
    description: "Información atribuida a trascendidos, fuentes anónimas o reportes aún sin confirmación.",
  },
  opinion: {
    label: "Opinión",
    description: "Análisis, columna, valoración editorial o interpretación subjetiva.",
  },
};

export const PRIORITY_BAND_LABELS: Record<PriorityBand, string> = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

export interface RubricBandDefinition {
  range: string;
  criteria: string;
}

export interface DimensionRubricDefinition {
  key: EvaluationDimensionKey;
  label: string;
  bands: [RubricBandDefinition, RubricBandDefinition, RubricBandDefinition, RubricBandDefinition];
}

export const EVALUATION_RUBRIC: readonly DimensionRubricDefinition[] = [
  {
    key: "impacto_social",
    label: EVALUATION_DIMENSION_LABELS.impacto_social.label,
    bands: [
      { range: "0–25", criteria: "Afectación mínima o de nicho (espectáculos, anécdota, evento local menor)." },
      { range: "26–50", criteria: "Impacto acotado a un sector o grupo específico sin alterar servicios básicos." },
      { range: "51–75", criteria: "Afecta a una comunidad amplia, transporte, empleo, precios o servicios urbanos." },
      { range: "76–100", criteria: "Impacto masivo en salud pública, agua, energía, seguridad, canasta básica o derechos." },
    ],
  },
  {
    key: "relevancia_institucional",
    label: EVALUATION_DIMENSION_LABELS.relevancia_institucional.label,
    bands: [
      { range: "0–25", criteria: "Sin implicación política, económica ni institucional relevante." },
      { range: "26–50", criteria: "Seguimiento rutinario de agenda pública o actividad empresarial ordinaria." },
      { range: "51–75", criteria: "Decisiones de gobiernos estatales/municipales, cámaras legislativas o indicadores económicos." },
      { range: "76–100", criteria: "Reformas estructurales, política monetaria, tratados, presupuesto o crisis institucional." },
    ],
  },
  {
    key: "urgencia",
    label: EVALUATION_DIMENSION_LABELS.urgencia.label,
    bands: [
      { range: "0–25", criteria: "Tema atemporal o de seguimiento largo sin ventana inmediata." },
      { range: "26–50", criteria: "Relevante en la semana en curso, sin alerta ni vencimiento inmediato." },
      { range: "51–75", criteria: "Requiere cobertura el mismo día por cambios en curso, cierre vial o plazo próximo." },
      { range: "76–100", criteria: "Emergencia activa, contingencia ambiental/sanitaria, desastre o alerta oficial urgente." },
    ],
  },
  {
    key: "actualidad",
    label: EVALUATION_DIMENSION_LABELS.actualidad.label,
    bands: [
      { range: "0–25", criteria: "Antigüedad mayor a 7 días o sin fecha de publicación verificable." },
      { range: "26–50", criteria: "Publicada entre 3 y 7 días atrás o seguimiento secundario." },
      { range: "51–75", criteria: "Publicada entre 24 y 72 horas atrás." },
      { range: "76–100", criteria: "Publicada en las últimas 24 horas o acontecimiento en desarrollo." },
    ],
  },
  {
    key: "consecuencias_mexico",
    label: EVALUATION_DIMENSION_LABELS.consecuencias_mexico.label,
    bands: [
      { range: "0–25", criteria: "Hecho extranjero sin vínculo identificable con México ni su población." },
      { range: "26–50", criteria: "Contexto internacional con impacto indirecto o comparativo para México." },
      { range: "51–75", criteria: "Impacto directo en comercio, remesas, frontera o una entidad mexicana." },
      { range: "76–100", criteria: "Consecuencia directa nacional o prioritaria en Querétaro, CDMX o Estado de México." },
    ],
  },
  {
    key: "interes_publico",
    label: EVALUATION_DIMENSION_LABELS.interes_publico.label,
    bands: [
      { range: "0–25", criteria: "Curiosidad, autopromoción o entretenimiento sin valor cívico." },
      { range: "26–50", criteria: "Interés informativo moderado o temático." },
      { range: "51–75", criteria: "Útil para la toma de decisiones ciudadanas o transparencia gubernamental." },
      { range: "76–100", criteria: "Alto valor de rendición de cuentas, prevención, derechos o servicio a la comunidad." },
    ],
  },
  {
    key: "confiabilidad",
    label: EVALUATION_DIMENSION_LABELS.confiabilidad.label,
    bands: [
      { range: "0–25", criteria: "Datos insuficientes, sin URL o sin contexto verificable (baja_confiabilidad)." },
      { range: "26–50", criteria: "Fuente que requiere corroboración, versión extraoficial o metadatos incompletos." },
      { range: "51–75", criteria: "Fuente estándar con URL canónica, fecha y atribución identificable." },
      { range: "76–100", criteria: "Fuente oficial o de alta confiabilidad con metadatos completos y hechos observables." },
    ],
  },
];

export type EvaluationScores = Record<EvaluationDimensionKey, number>;
export type EvaluationWeights = Record<EvaluationDimensionKey, number>;

export const DEFAULT_EVALUATION_WEIGHTS: EvaluationWeights = {
  impacto_social: 0.18,
  relevancia_institucional: 0.16,
  urgencia: 0.14,
  actualidad: 0.12,
  consecuencias_mexico: 0.14,
  interes_publico: 0.14,
  confiabilidad: 0.12,
};

const scoreFieldSchema = z.coerce
  .number()
  .min(0, "Cada puntuación debe ser al menos 0.")
  .max(100, "Cada puntuación no puede exceder 100.")
  .transform((v) => Math.round(v));

export const EvaluationScoresSchema = z.object({
  impacto_social: scoreFieldSchema,
  relevancia_institucional: scoreFieldSchema,
  urgencia: scoreFieldSchema,
  actualidad: scoreFieldSchema,
  consecuencias_mexico: scoreFieldSchema,
  interes_publico: scoreFieldSchema,
  confiabilidad: scoreFieldSchema,
});

const weightFieldSchema = z.coerce
  .number()
  .min(0, "El peso no puede ser negativo.")
  .max(1, "El peso no puede exceder 1.0.");

export const EvaluationWeightsSchema = z
  .object({
    impacto_social: weightFieldSchema,
    relevancia_institucional: weightFieldSchema,
    urgencia: weightFieldSchema,
    actualidad: weightFieldSchema,
    consecuencias_mexico: weightFieldSchema,
    interes_publico: weightFieldSchema,
    confiabilidad: weightFieldSchema,
  })
  .superRefine((weights, ctx) => {
    const sum = EVALUATION_DIMENSIONS.reduce((acc, key) => acc + weights[key], 0);
    if (Math.abs(sum - 1) > 0.005) {
      ctx.addIssue({
        code: "custom",
        path: ["impacto_social"],
        message: `La suma de los 7 pesos debe ser 1.00 (100%); suma actual: ${sum.toFixed(4)}.`,
      });
    }
  });

export const ClassifiedElementSchema = z.object({
  tipo: z.enum(CLAIM_NATURES),
  fragmento: z.string().trim().min(3).max(400),
  atribucion: z.string().trim().min(1).max(200),
});
export type ClassifiedElement = z.infer<typeof ClassifiedElementSchema>;

export const CitedSourceEvidenceSchema = z.object({
  campo: z.enum([
    "titulo",
    "resumen",
    "fuente",
    "url_canonica",
    "fecha_publicacion",
    "autor",
  ]),
  valor: z.string().trim().min(1).max(400),
});
export type CitedSourceEvidence = z.infer<typeof CitedSourceEvidenceSchema>;

export const EditorialEvaluationOutputSchema = z.object({
  promptVersion: z.string().trim().min(1),
  rubricVersion: z.string().trim().min(1),
  scores: EvaluationScoresSchema,
  compositePriority: z.number().min(0).max(100),
  priorityBand: z.enum(PRIORITY_BANDS),
  reliabilityFlag: z.enum(RELIABILITY_FLAGS),
  claimNature: z.enum(CLAIM_NATURES),
  classifiedElements: z.array(ClassifiedElementSchema).min(1).max(6),
  rationale: z.string().trim().min(15).max(1600),
  citedSourceEvidence: z.array(CitedSourceEvidenceSchema).min(1).max(8),
  missingDataNotes: z.array(z.string().trim().min(1).max(240)).max(8),
});
export type EditorialEvaluationOutput = z.infer<typeof EditorialEvaluationOutputSchema>;

export const updateEvaluationWeightsSchema = z.object({
  weights: EvaluationWeightsSchema,
  changeReason: z
    .string()
    .trim()
    .min(8, "Documenta el motivo del cambio de pesos (mínimo 8 caracteres).")
    .max(500),
  rubricVersion: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .default(EVALUATION_RUBRIC_VERSION),
});
export type UpdateEvaluationWeightsInput = z.infer<typeof updateEvaluationWeightsSchema>;

export const evaluateNewsRequestSchema = z.object({
  newsItemIds: z.array(z.string().uuid()).max(50).optional(),
  forceReevaluate: z.boolean().default(false),
  useLlm: z.boolean().default(false),
});
export type EvaluateNewsRequestInput = z.infer<typeof evaluateNewsRequestSchema>;

export interface EvaluationWeightConfigRecord {
  id: string;
  versionNumber: number;
  isActive: boolean;
  weights: EvaluationWeights;
  rubricVersion: string;
  changeReason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface NewsEvaluationRecord {
  id: string;
  newsItemId: string;
  evaluationVersion: number;
  parentEvaluationId: string | null;
  newsContentSha256: string;
  weightConfigId: string;
  weightConfigVersion: number;
  promptVersion: string;
  rubricVersion: string;
  scores: EvaluationScores;
  compositePriority: number;
  priorityBand: PriorityBand;
  reliabilityFlag: ReliabilityFlag;
  claimNature: ClaimNature;
  classifiedElements: ClassifiedElement[];
  rationale: string;
  citedSourceEvidence: CitedSourceEvidence[];
  missingDataNotes: string[];
  providerConfigId: string | null;
  providerCode: string;
  modelName: string;
  costUsd: number;
  evaluatedByAdminId: string | null;
  evaluatedByJobId: string | null;
  createdAt: string;
  isStale?: boolean;
}

export interface EvaluableNewsInput {
  id?: string;
  title: string;
  summary: string;
  mediaOutlet: string;
  authorName: string;
  canonicalUrl: string | null;
  regionScope: NewsRegion;
  regions: NewsRegion[];
  topicKey: NewsTopic;
  publishedSourceAt: string | null;
  consultedAt: string | null;
  sourceReliabilityTier?: SourceReliabilityTier | null;
  sourceType?: string | null;
  duplicateCount?: number;
}

export function computeCompositePriority(
  scores: EvaluationScores,
  weights: EvaluationWeights = DEFAULT_EVALUATION_WEIGHTS,
): number {
  const weighted = EVALUATION_DIMENSIONS.reduce(
    (sum, key) => sum + scores[key] * weights[key],
    0,
  );
  const clamped = Math.max(0, Math.min(100, weighted));
  return Number(clamped.toFixed(2));
}

export function classifyPriorityBand(compositePriority: number): PriorityBand {
  if (compositePriority >= 75) return "critica";
  if (compositePriority >= 60) return "alta";
  if (compositePriority >= 42) return "media";
  return "baja";
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function countKeywordHits(normalizedText: string, patterns: RegExp[]): number {
  let hits = 0;
  for (const pattern of patterns) {
    if (pattern.test(normalizedText)) {
      hits += 1;
    }
  }
  return hits;
}

function stripOutletPrefix(summary: string, mediaOutlet: string): string {
  const trimmed = summary.trim();
  if (!mediaOutlet || mediaOutlet === NOT_AVAILABLE_VALUE) return trimmed;
  const escaped = mediaOutlet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return trimmed
    .replace(new RegExp(`^segun\\s+${escaped}\\s*[:,-]?\\s*`, "i"), "")
    .replace(new RegExp(`^fuente\\s*[:,-]?\\s*${escaped}\\s*[:.-]?\\s*`, "i"), "")
    .replace(new RegExp(`\\(?fuente\\s*:\\s*${escaped}\\)?\\.?$`, "i"), "")
    .trim();
}

export interface MissingDataAssessment {
  isLowReliability: boolean;
  missingDataNotes: string[];
  reliabilityCap: number;
  sparseSummary: boolean;
  missingUrl: boolean;
  missingOutlet: boolean;
}

export function assessMissingDataGuardrails(
  input: EvaluableNewsInput,
): MissingDataAssessment {
  const missingDataNotes: string[] = [];

  const titleClean = input.title.trim();
  const outletClean = input.mediaOutlet.trim();
  const missingOutlet =
    outletClean.length < 2 ||
    outletClean.toLowerCase() === NOT_AVAILABLE_VALUE;
  if (missingOutlet) {
    missingDataNotes.push("Sin medio o fuente identificable.");
  }

  let missingUrl = true;
  if (input.canonicalUrl && input.canonicalUrl.trim().length > 0) {
    try {
      const parsed = new URL(input.canonicalUrl.trim());
      missingUrl = parsed.protocol !== "http:" && parsed.protocol !== "https:";
    } catch {
      missingUrl = true;
    }
  }
  if (missingUrl) {
    missingDataNotes.push("Sin URL canónica verificable de la fuente.");
  }

  const substantiveSummary = stripOutletPrefix(input.summary, outletClean);
  const summaryWords = substantiveSummary
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const genericSummaryPatterns = [
    /^sin\s+(datos|detalles|resumen|informacion)/i,
    /^pendiente/i,
    /^no_disponible$/i,
    /^ver\s+enlace/i,
    /^nota\s+en\s+desarrollo\.?$/i,
  ];
  const isGenericSummary = genericSummaryPatterns.some((re) =>
    re.test(normalizeForMatch(substantiveSummary)),
  );
  const isDuplicateOfTitle =
    normalizeForMatch(substantiveSummary) === normalizeForMatch(titleClean) &&
    summaryWords.length < 12;

  const sparseSummary =
    substantiveSummary.length < 40 ||
    summaryWords.length < 7 ||
    isGenericSummary ||
    isDuplicateOfTitle;
  if (sparseSummary) {
    missingDataNotes.push(
      "Resumen insuficiente o sin datos verificables de contexto en la fuente.",
    );
  }

  const missingPublishedAt =
    !input.publishedSourceAt ||
    input.publishedSourceAt === NOT_AVAILABLE_VALUE ||
    Number.isNaN(Date.parse(input.publishedSourceAt));
  if (missingPublishedAt) {
    missingDataNotes.push("Fecha de publicación no disponible en la fuente.");
  }

  const missingAuthor =
    !input.authorName ||
    input.authorName.trim().length === 0 ||
    input.authorName.trim().toLowerCase() === NOT_AVAILABLE_VALUE;
  if (missingAuthor) {
    missingDataNotes.push("Autor no especificado en la fuente (no_disponible).");
  }

  const requiresCorroboration =
    input.sourceReliabilityTier === "requires_corroboration";
  if (requiresCorroboration) {
    missingDataNotes.push(
      "Fuente clasificada como requires_corroboration; requiere contraste independiente.",
    );
  }

  const isLowReliability =
    missingUrl ||
    missingOutlet ||
    sparseSummary ||
    (requiresCorroboration && (missingPublishedAt || missingAuthor)) ||
    missingDataNotes.length >= 4;

  const reliabilityCap = isLowReliability
    ? missingUrl && sparseSummary
      ? 22
      : 32
    : requiresCorroboration
      ? 52
      : 100;

  return {
    isLowReliability,
    missingDataNotes,
    reliabilityCap,
    sparseSummary,
    missingUrl,
    missingOutlet,
  };
}

const OPINION_PATTERNS = [
  /\bopinion\b/,
  /\bcolumna\b/,
  /\beditorial\s*:/,
  /\banalisis\s*:/,
  /\bpunto de vista\b/,
  /\ba mi juicio\b/,
  /\bconsidero que\b/,
  /\bopino que\b/,
  /\bes lamentable que\b/,
  /\bresulta inaceptable\b/,
  /\bdeberia[n]?\s+(renunciar|actuar|replantear|corregir)\b/,
  /\bensayo\b/,
  /\bcomentario editorial\b/,
];

const VERSION_PATTERNS = [
  /\btrascendio\b/,
  /\bfuentes cercanas\b/,
  /\bfuentes consultadas\b/,
  /\bpresuntamente\b/,
  /\bsupuestamente\b/,
  /\bsegun versiones\b/,
  /\bversiones extraoficiales\b/,
  /\bextraoficial\b/,
  /\bsin confirmacion oficial\b/,
  /\bsin confirmar\b/,
  /\bse especula\b/,
  /\bse rumora\b/,
  /\brumores?\b/,
  /\bhabria[n]?\s+[a-z]{3,}/,
  /\bposible(mente)?\b/,
];

const DECLARACION_PATTERNS = [
  /\bafirmo\b/,
  /\bdeclaro\b/,
  /\baseguro\b/,
  /\bsenalo\b/,
  /\bsostuvo\b/,
  /\badvirtio\b/,
  /\bprometio\b/,
  /\bacuso\b/,
  /\bexpreso\b/,
  /\bmanifesto\b/,
  /\bdijo\b/,
  /\bpidio\b/,
  /\bexigio\b/,
  /\ben entrevista\b/,
  /\ben conferencia\b/,
  /\bmediante comunicado.*(aseguro|afirmo|senalo|pidio)/,
  /["“][^"”]{8,}["”]/,
];

function extractQuotedOrMainSnippet(text: string, fallback: string): string {
  const clean = text.trim();
  if (clean.length === 0) return fallback.slice(0, 260);
  const firstSentence = clean.split(/(?<=[.!?])\s+/)[0] ?? clean;
  return firstSentence.slice(0, 280);
}

export function classifyClaimNatureAndElements(input: EvaluableNewsInput): {
  claimNature: ClaimNature;
  classifiedElements: ClassifiedElement[];
} {
  const combined = `${input.title}. ${input.summary}`;
  const normTitle = normalizeForMatch(input.title);
  const normAll = normalizeForMatch(combined);

  const opinionHits =
    countKeywordHits(normTitle, OPINION_PATTERNS) * 2 +
    countKeywordHits(normAll, OPINION_PATTERNS);
  const versionHits =
    countKeywordHits(normTitle, VERSION_PATTERNS) * 2 +
    countKeywordHits(normAll, VERSION_PATTERNS);
  const declaracionHits =
    countKeywordHits(normTitle, DECLARACION_PATTERNS) * 2 +
    countKeywordHits(normAll, DECLARACION_PATTERNS);

  let claimNature: ClaimNature = "hecho";
  if (opinionHits >= 2 || (opinionHits >= 1 && /\b(opinion|columna|editorial|punto de vista|analisis)\b/.test(normTitle))) {
    claimNature = "opinion";
  } else if (versionHits >= 2 || (versionHits >= 1 && versionHits >= declaracionHits)) {
    claimNature = "version";
  } else if (declaracionHits >= 1) {
    claimNature = "declaracion";
  } else if (opinionHits >= 1) {
    claimNature = "opinion";
  }

  const attribution =
    input.authorName && input.authorName !== NOT_AVAILABLE_VALUE
      ? `${input.authorName} (${input.mediaOutlet})`
      : input.mediaOutlet && input.mediaOutlet !== NOT_AVAILABLE_VALUE
        ? input.mediaOutlet
        : "Fuente sin atribución completa";

  const elements: ClassifiedElement[] = [
    {
      tipo: claimNature,
      fragmento: extractQuotedOrMainSnippet(input.title, input.summary),
      atribucion: attribution,
    },
  ];

  const cleanSummary = stripOutletPrefix(input.summary, input.mediaOutlet);
  if (
    cleanSummary.length >= 20 &&
    normalizeForMatch(cleanSummary) !== normalizeForMatch(input.title)
  ) {
    const summaryNorm = normalizeForMatch(cleanSummary);
    let summaryNature: ClaimNature = claimNature;
    if (countKeywordHits(summaryNorm, VERSION_PATTERNS) > 0) {
      summaryNature = "version";
    } else if (countKeywordHits(summaryNorm, OPINION_PATTERNS) > 0) {
      summaryNature = "opinion";
    } else if (countKeywordHits(summaryNorm, DECLARACION_PATTERNS) > 0) {
      summaryNature = "declaracion";
    } else if (claimNature === "declaracion" && /\b(\d+%|\d+\s+millones|publico|decreto|registro|aprobo)\b/.test(summaryNorm)) {
      summaryNature = "hecho";
    }

    elements.push({
      tipo: summaryNature,
      fragmento: extractQuotedOrMainSnippet(cleanSummary, input.title),
      atribucion: attribution,
    });
  }

  return { claimNature, classifiedElements: elements };
}

/**
 * Construye el prompt versionado con la rúbrica explícita de 7 dimensiones y reglas anti-alucinación.
 */
export function buildEditorialEvaluationPrompt(
  input: EvaluableNewsInput,
  weights: EvaluationWeights = DEFAULT_EVALUATION_WEIGHTS,
): string {
  const rubricLines = EVALUATION_RUBRIC.map((dim) => {
    const bandText = dim.bands
      .map((b) => `[${b.range}: ${b.criteria}]`)
      .join(" ");
    return `- ${dim.key} (peso ${(weights[dim.key] * 100).toFixed(0)}%): ${bandText}`;
  }).join("\n");

  return [
    `PROMPT_VERSION: ${EVALUATION_PROMPT_VERSION}`,
    `RUBRIC_VERSION: ${EVALUATION_RUBRIC_VERSION}`,
    "ROL: Evaluador editorial de El Michinoticiero (México). La IA solo clasifica y puntúa; nunca aprueba ni publica noticias.",
    "REGLAS ESTRICTAS:",
    "1. No inventes datos, cifras, nombres ni fuentes que no aparezcan en la noticia.",
    "2. Si faltan datos verificables (URL, resumen suficiente, medio o fechas), marca reliabilityFlag='baja_confiabilidad', reduce confiabilidad <= 32 y explica qué falta.",
    "3. Distingue explícitamente entre hecho, declaracion, version y opinion en claimNature y classifiedElements.",
    "4. La justificación (rationale) debe citar explícitamente la fuente/medio y elementos presentes en el título o resumen.",
    "5. Responde únicamente JSON válido que cumpla EditorialEvaluationOutputSchema.",
    "",
    "RÚBRICA DE 7 DIMENSIONES (escala 0–100):",
    rubricLines,
    "",
    "NOTICIA A EVALUAR:",
    JSON.stringify(
      {
        titulo: input.title,
        resumen: input.summary,
        medio: input.mediaOutlet,
        autor: input.authorName,
        url_canonica: input.canonicalUrl ?? NOT_AVAILABLE_VALUE,
        region_principal: input.regionScope,
        regiones: input.regions,
        tema: input.topicKey,
        fecha_publicacion: input.publishedSourceAt ?? NOT_AVAILABLE_VALUE,
        hora_consulta: input.consultedAt ?? NOT_AVAILABLE_VALUE,
        nivel_fuente: input.sourceReliabilityTier ?? "standard",
      },
      null,
      2,
    ),
  ].join("\n");
}

function buildCitedSourceEvidence(input: EvaluableNewsInput): CitedSourceEvidence[] {
  const evidence: CitedSourceEvidence[] = [
    { campo: "titulo", valor: input.title.trim().slice(0, 300) },
  ];

  const outlet = input.mediaOutlet.trim();
  if (outlet.length > 0) {
    evidence.push({ campo: "fuente", valor: outlet.slice(0, 180) });
  }

  const summary = input.summary.trim();
  if (summary.length > 0) {
    evidence.push({ campo: "resumen", valor: summary.slice(0, 300) });
  }

  if (input.canonicalUrl) {
    evidence.push({ campo: "url_canonica", valor: input.canonicalUrl.slice(0, 300) });
  }

  if (input.publishedSourceAt) {
    evidence.push({ campo: "fecha_publicacion", valor: input.publishedSourceAt });
  }

  if (input.authorName && input.authorName !== NOT_AVAILABLE_VALUE) {
    evidence.push({ campo: "autor", valor: input.authorName.slice(0, 180) });
  }

  return evidence;
}

/**
 * Evaluador editorial determinista en 7 dimensiones (0–100) con rúbrica explícita,
 * distinción hecho/declaración/versión/opinión y guardrails anti-alucinación.
 */
export function evaluateNewsItemDeterministic(
  input: EvaluableNewsInput,
  weights: EvaluationWeights = DEFAULT_EVALUATION_WEIGHTS,
  now: Date = new Date(),
): EditorialEvaluationOutput {
  const validWeights = EvaluationWeightsSchema.parse(weights);
  const norm = normalizeForMatch(`${input.title} ${input.summary}`);
  const missing = assessMissingDataGuardrails(input);
  const { claimNature, classifiedElements } = classifyClaimNatureAndElements(input);

  // 1. Impacto social
  const topicSocialBase: Record<NewsTopic, number> = {
    salud: 74,
    seguridad: 72,
    movilidad: 68,
    medio_ambiente: 66,
    economia: 64,
    sociedad: 60,
    politica: 54,
    ciencia_tecnologia: 46,
    internacional: 45,
    cultura: 34,
    deportes: 24,
    general: 40,
  };
  let impactoSocial = topicSocialBase[input.topicKey] ?? 40;
  impactoSocial +=
    countKeywordHits(norm, [
      /\b(agua|corte de agua|sequia|abasto|energia|electricidad|tarifa|gasolina|canasta basica|inflacion)\b/,
      /\b(hospital|vacuna|brote|epidemia|alerta sanitaria|contingencia ambiental|calidad del aire)\b/,
      /\b(metro|metrobus|transporte publico|autopista|carretera|bloqueo|cierre vial|accidente|inundacion|sismo)\b/,
      /\b(miles de|millones de|ciudadanos|familias|usuarios|pacientes|estudiantes|trabajadores)\b/,
      /\b(violencia|homicidio|desaparicion|extorsion|emergencia|evacuacion|proteccion civil)\b/,
    ]) * 8;
  if (countKeywordHits(norm, [/\b(alfombra roja|estreno|farandula|celebridad|concierto|partido amistoso|goleada|torneo)\b/]) > 0) {
    impactoSocial -= 26;
  }
  if (claimNature === "opinion") impactoSocial -= 12;
  if (claimNature === "version") impactoSocial -= 8;
  if (missing.sparseSummary) impactoSocial = Math.min(impactoSocial, 42);

  // 2. Relevancia política / económica / institucional
  const topicInstBase: Record<NewsTopic, number> = {
    politica: 72,
    economia: 74,
    seguridad: 60,
    salud: 56,
    movilidad: 52,
    medio_ambiente: 54,
    internacional: 58,
    sociedad: 48,
    ciencia_tecnologia: 44,
    general: 38,
    cultura: 24,
    deportes: 16,
  };
  let relevanciaInstitucional = topicInstBase[input.topicKey] ?? 38;
  relevanciaInstitucional +=
    countKeywordHits(norm, [
      /\b(banxico|hacienda|shcp|tasa de interes|pib|presupuesto|reforma|ley|decreto|senado|diputados|congreso)\b/,
      /\b(suprema corte|scjn|ine|fiscalia|secretaria|gobierno federal|gobierno estatal|presidencia|municipio)\b/,
      /\b(arancel|aranceles|t-mec|tmec|exportacion|inversion|empleo|salario minimo|pemex|cfe)\b/,
      /\b(licitacion|auditoria|corrupcion|transparencia|contrato publico|investigacion oficial)\b/,
    ]) * 8;
  if (countKeywordHits(norm, [/\b(espectaculo|chisme|influencer|celebridad|partido amistoso|receta)\b/]) > 0) {
    relevanciaInstitucional -= 22;
  }
  if (missing.sparseSummary) relevanciaInstitucional = Math.min(relevanciaInstitucional, 40);

  // 3. Urgencia
  let urgencia = 34;
  if (
    input.topicKey === "seguridad" ||
    input.topicKey === "movilidad" ||
    input.topicKey === "salud" ||
    input.topicKey === "medio_ambiente"
  ) {
    urgencia = 52;
  } else if (input.topicKey === "economia" || input.topicKey === "politica") {
    urgencia = 44;
  } else if (input.topicKey === "deportes" || input.topicKey === "cultura") {
    urgencia = 22;
  }
  urgencia +=
    countKeywordHits(norm, [
      /\b(urgente|emergencia|alerta roja|alerta amarilla|alerta ambiental|evacuacion)\b/,
      /\b(contingencia|hoy no circula|doble hoy no circula|alerta sanitaria|desabasto)\b/,
      /\b(suspend[eo]|suspension|cierre total|bloqueo|sismo|inundacion|incendio|fuga|corte de suministro)\b/,
      /\b(entra en vigor|hoy|esta manana|ultimas horas|plazo vence|inmediato|de inmediato)\b/,
      /\b(anuncia aranceles|crisis|desplome|paro|reparacion urgente)\b/,
    ]) * 12;
  if (claimNature === "opinion") urgencia -= 16;
  if (claimNature === "version") urgencia -= 10;
  if (missing.sparseSummary) urgencia = Math.min(urgencia, 35);

  // 4. Actualidad (frescura temporal)
  let actualidad = 32;
  if (input.publishedSourceAt && !Number.isNaN(Date.parse(input.publishedSourceAt))) {
    const ageHours = Math.max(
      0,
      (now.getTime() - Date.parse(input.publishedSourceAt)) / (1000 * 60 * 60),
    );
    if (ageHours <= 6) actualidad = 95;
    else if (ageHours <= 24) actualidad = 85;
    else if (ageHours <= 48) actualidad = 72;
    else if (ageHours <= 72) actualidad = 60;
    else if (ageHours <= 168) actualidad = 44;
    else actualidad = 22;
  } else if (input.consultedAt && !Number.isNaN(Date.parse(input.consultedAt))) {
    // Sin fecha de publicación confirmada: no asumir frescura máxima (guardrail anti-relleno).
    actualidad = 36;
  }
  if (missing.sparseSummary) actualidad = Math.min(actualidad, 38);

  // 5. Consecuencias para México (y coberturas prioritarias Querétaro, CDMX, Edomex)
  const regionSet = new Set<NewsRegion>([input.regionScope, ...input.regions]);
  let consecuenciasMexico = 30;
  if (
    regionSet.has("mexico") ||
    regionSet.has("queretaro") ||
    regionSet.has("cdmx") ||
    regionSet.has("edomex")
  ) {
    consecuenciasMexico = 76;
    if (
      regionSet.has("mexico") &&
      (regionSet.has("queretaro") || regionSet.has("cdmx") || regionSet.has("edomex"))
    ) {
      consecuenciasMexico = 86;
    }
  } else if (regionSet.has("internacional")) {
    consecuenciasMexico = 26;
    const mxImpactHits = countKeywordHits(norm, [
      /\b(mexico|mexican[oa]s?|queretaro|cdmx|ciudad de mexico|estado de mexico|edomex)\b/,
      /\b(t-mec|tmec|arancel|aranceles|remesas|frontera|peso mexicano|banxico|exportaciones mexicanas)\b/,
      /\b(estados unidos|ee\.uu\.|petroleo|cadena de suministro|migracion)\b/,
    ]);
    consecuenciasMexico += mxImpactHits * 18;
  }
  if (
    countKeywordHits(norm, [
      /\b(nacional|federal|todo el pais|valle de mexico|zona metropolitana|queretaro|cdmx|edomex)\b/,
    ]) > 0
  ) {
    consecuenciasMexico += 8;
  }
  if (countKeywordHits(norm, [/\b(farandula|celebridad|festival de cine europeo|partido amistoso)\b/]) > 0) {
    consecuenciasMexico = Math.min(consecuenciasMexico, 35);
  }
  if (missing.sparseSummary) consecuenciasMexico = Math.min(consecuenciasMexico, 45);

  // 6. Interés público
  const topicPublicBase: Record<NewsTopic, number> = {
    salud: 76,
    seguridad: 74,
    movilidad: 72,
    economia: 68,
    medio_ambiente: 68,
    politica: 64,
    sociedad: 62,
    ciencia_tecnologia: 50,
    internacional: 48,
    general: 42,
    cultura: 36,
    deportes: 24,
  };
  let interesPublico = topicPublicBase[input.topicKey] ?? 42;
  interesPublico +=
    countKeywordHits(norm, [
      /\b(rendicion de cuentas|transparencia|auditoria|derechos|servicio publico|tarifa|subsidio|beca|apoyo)\b/,
      /\b(prevencion|recomendaciones|ruta alterna|horarios|calendario|tramite|vacunacion|alerta)\b/,
      /\b(investigacion|denuncia|consumidores|profeco|cofepris|proteccion civil)\b/,
    ]) * 8;
  if (countKeywordHits(norm, [/\b(farandula|chisme|celebridad|alfombra roja|goleada|torneo amistoso)\b/]) > 0) {
    interesPublico -= 24;
  }
  if (claimNature === "opinion") interesPublico -= 10;
  if (missing.sparseSummary) interesPublico = Math.min(interesPublico, 38);

  // 7. Confiabilidad (con guardrails estrictos)
  let confiabilidad = 68;
  if (input.sourceReliabilityTier === "high" || input.sourceType === "official") {
    confiabilidad = 84;
  } else if (input.sourceReliabilityTier === "requires_corroboration") {
    confiabilidad = 42;
  }
  if (!missing.missingUrl) confiabilidad += 6;
  if (input.authorName && input.authorName !== NOT_AVAILABLE_VALUE) confiabilidad += 4;
  if (input.publishedSourceAt && !Number.isNaN(Date.parse(input.publishedSourceAt))) {
    confiabilidad += 4;
  }
  if ((input.duplicateCount ?? 0) > 0) {
    confiabilidad += Math.min(8, (input.duplicateCount ?? 0) * 4);
  }
  if (claimNature === "version") confiabilidad -= 20;
  if (claimNature === "opinion") confiabilidad -= 14;
  if (claimNature === "declaracion") confiabilidad -= 4;
  if (missing.missingDataNotes.length > 0) {
    confiabilidad -= missing.missingDataNotes.length * 6;
  }
  confiabilidad = Math.min(confiabilidad, missing.reliabilityCap);

  const scores: EvaluationScores = {
    impacto_social: clampScore(impactoSocial),
    relevancia_institucional: clampScore(relevanciaInstitucional),
    urgencia: clampScore(urgencia),
    actualidad: clampScore(actualidad),
    consecuencias_mexico: clampScore(consecuenciasMexico),
    interes_publico: clampScore(interesPublico),
    confiabilidad: clampScore(confiabilidad),
  };

  const compositePriority = computeCompositePriority(scores, validWeights);
  const priorityBand = classifyPriorityBand(compositePriority);
  const reliabilityFlag: ReliabilityFlag = missing.isLowReliability
    ? "baja_confiabilidad"
    : "normal";

  const citedSourceEvidence = buildCitedSourceEvidence(input);
  const outletLabel =
    input.mediaOutlet && input.mediaOutlet !== NOT_AVAILABLE_VALUE
      ? input.mediaOutlet
      : "fuente sin nombre";
  const topDimensions = [...EVALUATION_DIMENSIONS]
    .sort((a, b) => scores[b] - scores[a])
    .slice(0, 2)
    .map((key) => `${EVALUATION_DIMENSION_LABELS[key].shortLabel} (${scores[key]}/100)`)
    .join(" y ");

  const titleQuote = input.title.trim().slice(0, 140);
  const rationaleParts = [
    `Según ${outletLabel} ("${titleQuote}"), el contenido se clasifica como ${CLAIM_NATURE_LABELS[claimNature].label.toLowerCase()}`,
    `con prioridad compuesta ${compositePriority.toFixed(1)}/100 (${PRIORITY_BAND_LABELS[priorityBand].toLowerCase()}), impulsada por ${topDimensions}.`,
  ];

  if (reliabilityFlag === "baja_confiabilidad") {
    rationaleParts.push(
      `Marcada como baja_confiabilidad (${scores.confiabilidad}/100) por falta de datos verificables: ${missing.missingDataNotes.join(" ")}`,
    );
  } else if (missing.missingDataNotes.length > 0) {
    rationaleParts.push(
      `Observaciones de trazabilidad: ${missing.missingDataNotes.join(" ")}`,
    );
  } else {
    rationaleParts.push(
      "Cuenta con URL canónica y metadatos base registrados en la fuente; pendiente de revisión y aprobación editorial humana.",
    );
  }

  return EditorialEvaluationOutputSchema.parse({
    promptVersion: EVALUATION_PROMPT_VERSION,
    rubricVersion: EVALUATION_RUBRIC_VERSION,
    scores,
    compositePriority,
    priorityBand,
    reliabilityFlag,
    claimNature,
    classifiedElements,
    rationale: rationaleParts.join(" "),
    citedSourceEvidence,
    missingDataNotes: missing.missingDataNotes,
  });
}

/**
 * Aplica los guardrails deterministas sobre cualquier salida externa (LLM) para garantizar
 * que nunca se oculte baja_confiabilidad, nunca se altere el cálculo ponderado y siempre
 * se cite explícitamente la fuente.
 */
export function enforceEvaluationGuardrails(
  candidate: EditorialEvaluationOutput,
  input: EvaluableNewsInput,
  weights: EvaluationWeights = DEFAULT_EVALUATION_WEIGHTS,
): EditorialEvaluationOutput {
  const validWeights = EvaluationWeightsSchema.parse(weights);
  const missing = assessMissingDataGuardrails(input);

  const guardedScores: EvaluationScores = {
    ...candidate.scores,
    confiabilidad: Math.min(candidate.scores.confiabilidad, missing.reliabilityCap),
  };
  const compositePriority = computeCompositePriority(guardedScores, validWeights);
  const priorityBand = classifyPriorityBand(compositePriority);
  const reliabilityFlag: ReliabilityFlag =
    missing.isLowReliability || candidate.reliabilityFlag === "baja_confiabilidad"
      ? "baja_confiabilidad"
      : "normal";

  const outletLabel =
    input.mediaOutlet && input.mediaOutlet !== NOT_AVAILABLE_VALUE
      ? input.mediaOutlet
      : "fuente sin nombre";

  let rationale = candidate.rationale.trim();
  if (
    outletLabel !== "fuente sin nombre" &&
    !rationale.toLowerCase().includes(outletLabel.toLowerCase())
  ) {
    rationale = `Según ${outletLabel}: ${rationale}`;
  }
  if (
    reliabilityFlag === "baja_confiabilidad" &&
    !rationale.toLowerCase().includes("baja_confiabilidad")
  ) {
    rationale = `${rationale} Marcada como baja_confiabilidad: ${missing.missingDataNotes.join(" ")}`;
  }

  const mergedMissing = Array.from(
    new Set([...candidate.missingDataNotes, ...missing.missingDataNotes]),
  );

  return EditorialEvaluationOutputSchema.parse({
    ...candidate,
    scores: guardedScores,
    compositePriority,
    priorityBand,
    reliabilityFlag,
    rationale: rationale.slice(0, 1600),
    citedSourceEvidence:
      candidate.citedSourceEvidence.length > 0
        ? candidate.citedSourceEvidence
        : buildCitedSourceEvidence(input),
    missingDataNotes: mergedMissing,
  });
}
