import { z } from "zod";

export const NOT_AVAILABLE_VALUE = "no_disponible" as const;

export const NEWS_REGIONS = [
  "mexico",
  "queretaro",
  "cdmx",
  "edomex",
  "internacional",
] as const;
export type NewsRegion = (typeof NEWS_REGIONS)[number];

export const NEWS_TOPICS = [
  "economia",
  "politica",
  "seguridad",
  "movilidad",
  "salud",
  "ciencia_tecnologia",
  "cultura",
  "deportes",
  "medio_ambiente",
  "sociedad",
  "internacional",
  "general",
] as const;
export type NewsTopic = (typeof NEWS_TOPICS)[number];

export const NEWS_SOURCE_TYPES = [
  "rss",
  "api",
  "web",
  "official",
  "agency",
  "manual",
] as const;
export type NewsSourceType = (typeof NEWS_SOURCE_TYPES)[number];

export const SOURCE_RELIABILITY_TIERS = [
  "high",
  "standard",
  "requires_corroboration",
] as const;
export type SourceReliabilityTier = (typeof SOURCE_RELIABILITY_TIERS)[number];

export const FETCH_STATUSES = [
  "success",
  "error",
  "timeout",
  "rate_limited",
  "cached",
] as const;
export type FetchStatus = (typeof FETCH_STATUSES)[number];

export const EVALUATION_DIMENSIONS = [
  "impacto_social",
  "relevancia_institucional",
  "urgencia",
  "actualidad",
  "consecuencias_mexico",
  "interes_publico",
  "confiabilidad",
] as const;
export type EvaluationDimensionKey = (typeof EVALUATION_DIMENSIONS)[number];

export const PRIORITY_BANDS = ["critica", "alta", "media", "baja"] as const;
export type PriorityBand = (typeof PRIORITY_BANDS)[number];

export const RELIABILITY_FLAGS = ["normal", "baja_confiabilidad"] as const;
export type ReliabilityFlag = (typeof RELIABILITY_FLAGS)[number];

export const CLAIM_NATURES = [
  "hecho",
  "declaracion",
  "version",
  "opinion",
] as const;
export type ClaimNature = (typeof CLAIM_NATURES)[number];

const SHA256_REGEX = /^[a-f0-9]{64}$/;

const httpUrlSchema = z
  .string()
  .trim()
  .min(1, "La URL es obligatoria.")
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "La URL debe utilizar protocolo http:// o https://." },
  );

const isoOrUnavailableSchema = z.union([
  z.literal(NOT_AVAILABLE_VALUE),
  z
    .string()
    .trim()
    .refine((val) => !Number.isNaN(Date.parse(val)), {
      message: "Fecha inválida; usa ISO-8601 o 'no_disponible'.",
    }),
]);

/**
 * Esquema JSON auditable `NoticiaRaw` exigido por US-010.
 * Impide campos inventados: autor, fecha_publicacion e idioma usan `"no_disponible"` cuando faltan en la fuente.
 */
export const NoticiaRawSchema = z
  .object({
    titulo: z.string().trim().min(4, "El título debe tener al menos 4 caracteres.").max(400),
    medio: z.string().trim().min(2, "El medio es obligatorio.").max(180),
    autor: z.string().trim().min(1, "El autor debe indicarse o ser 'no_disponible'.").max(200),
    fecha_publicacion: isoOrUnavailableSchema,
    url_canonica: httpUrlSchema,
    regiones: z
      .array(z.enum(NEWS_REGIONS))
      .min(1, "Debe especificarse al menos una cobertura regional."),
    tema: z.enum(NEWS_TOPICS),
    resumen: z.string().trim().min(10, "El resumen es obligatorio.").max(1200),
    idioma: z.string().trim().min(2).max(20),
    hora_consulta: z
      .string()
      .trim()
      .refine((val) => !Number.isNaN(Date.parse(val)), {
        message: "hora_consulta debe ser una fecha ISO-8601 válida.",
      }),
    estado_fuente: z.enum(["success", "cached"]),
    fuente_id: z.string().uuid("fuente_id debe ser UUID."),
    fuente_slug: z.string().trim().min(1),
    content_sha256: z.string().regex(SHA256_REGEX, "content_sha256 debe tener 64 hex."),
  })
  .superRefine((data, ctx) => {
    // El resumen debe citar explícitamente la fuente/medio.
    if (!data.resumen.toLowerCase().includes(data.medio.toLowerCase())) {
      ctx.addIssue({
        code: "custom",
        path: ["resumen"],
        message: `El resumen debe citar explícitamente el medio '${data.medio}'.`,
      });
    }
  });

export type NoticiaRaw = z.infer<typeof NoticiaRawSchema>;

export const createNewsSourceSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{2,60}$/, "Slug inválido (usa minúsculas, números y guiones)."),
  name: z.string().trim().min(2, "El nombre de la fuente es obligatorio.").max(160),
  sourceType: z.enum(NEWS_SOURCE_TYPES),
  regionScope: z.enum(NEWS_REGIONS),
  baseUrl: httpUrlSchema,
  reliabilityTier: z.enum(SOURCE_RELIABILITY_TIERS).default("standard"),
  topics: z.array(z.enum(NEWS_TOPICS)).min(1, "Selecciona al menos un tema.").default(["general"]),
  scheduleCron: z
    .string()
    .trim()
    .max(80)
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : "0 */2 * * *")),
  rateLimitPerHour: z.coerce.number().int().min(1).max(1000).default(60),
  timeoutMs: z.coerce.number().int().min(1000).max(30000).default(8000),
  maxItemsPerRun: z.coerce.number().int().min(1).max(50).default(15),
  isActive: z.boolean().default(true),
});
export type CreateNewsSourceInput = z.infer<typeof createNewsSourceSchema>;

export const triggerResearchRunSchema = z.object({
  triggerMode: z.enum(["on_demand", "scheduled"]).default("on_demand"),
  regions: z.array(z.enum(NEWS_REGIONS)).optional(),
  sourceIds: z.array(z.string().uuid()).optional(),
  resumeJobId: z.string().uuid().nullable().optional().transform((v) => v ?? null),
  similarityThreshold: z.coerce.number().min(0.4).max(0.99).default(0.72),
  cacheTtlMinutes: z.coerce.number().int().min(0).max(1440).default(15),
  useLlmEnrichment: z.boolean().default(false),
});
export type TriggerResearchRunInput = z.infer<typeof triggerResearchRunSchema>;

export const newsCenterFilterSchema = z.object({
  region: z.enum(NEWS_REGIONS).optional(),
  topic: z.enum(NEWS_TOPICS).optional(),
  media: z.string().trim().max(120).optional(),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  query: z.string().trim().max(120).optional(),
  dimension: z.enum(EVALUATION_DIMENSIONS).optional(),
  minScore: z.coerce.number().min(0).max(100).optional(),
  priorityBand: z.enum(PRIORITY_BANDS).optional(),
  claimNature: z.enum(CLAIM_NATURES).optional(),
  reliabilityFlag: z.enum(RELIABILITY_FLAGS).optional(),
  sortBy: z.enum(["priority", "consulted_at"]).optional(),
});
export type NewsCenterFilters = z.infer<typeof newsCenterFilterSchema>;

export interface NewsSourceRecord {
  id: string;
  slug: string;
  name: string;
  sourceType: NewsSourceType;
  regionScope: NewsRegion;
  baseUrl: string | null;
  reliabilityTier: SourceReliabilityTier;
  topics: NewsTopic[];
  fetchConfig: Record<string, unknown>;
  scheduleCron: string | null;
  rateLimitPerHour: number;
  isActive: boolean;
  lastConsultedAt: string | null;
  lastFetchStatus: FetchStatus | null;
  lastError: string | null;
  createdAt: string;
}

export interface GroupedDuplicateItem {
  id: string;
  title: string;
  mediaOutlet: string;
  canonicalUrl: string | null;
  similarityScore: number | null;
  consultedAt: string | null;
}

export interface NewsEvaluationSummaryView {
  id: string;
  evaluationVersion: number;
  parentEvaluationId: string | null;
  newsContentSha256: string;
  weightConfigId: string;
  weightConfigVersion: number;
  promptVersion: string;
  rubricVersion: string;
  scores: Record<EvaluationDimensionKey, number>;
  compositePriority: number;
  priorityBand: PriorityBand;
  reliabilityFlag: ReliabilityFlag;
  claimNature: ClaimNature;
  classifiedElements: Array<{
    tipo: ClaimNature;
    fragmento: string;
    atribucion: string;
  }>;
  rationale: string;
  citedSourceEvidence: Array<{
    campo:
      | "titulo"
      | "resumen"
      | "fuente"
      | "url_canonica"
      | "fecha_publicacion"
      | "autor";
    valor: string;
  }>;
  missingDataNotes: string[];
  providerConfigId: string | null;
  providerCode: string;
  modelName: string;
  costUsd: number;
  evaluatedByAdminId: string | null;
  evaluatedByJobId: string | null;
  createdAt: string;
  isStale: boolean;
}

export interface EvaluationWeightConfigSummaryView {
  id: string;
  versionNumber: number;
  isActive: boolean;
  weights: Record<EvaluationDimensionKey, number>;
  rubricVersion: string;
  changeReason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface NewsItemView {
  id: string;
  sourceId: string | null;
  title: string;
  summary: string;
  mediaOutlet: string;
  authorName: string;
  canonicalUrl: string | null;
  regionScope: NewsRegion;
  regions: NewsRegion[];
  topicKey: NewsTopic;
  languageCode: string;
  publishedSourceAt: string | null;
  consultedAt: string | null;
  lifecycleStatus: string;
  selectionGate: "awaiting_approval" | "approved" | "rejected";
  contentSha256: string;
  dedupeClusterKey: string | null;
  duplicateCount: number;
  groupedDuplicates: GroupedDuplicateItem[];
  rawPayload: Record<string, unknown>;
  evaluation: NewsEvaluationSummaryView | null;
  createdAt: string;
}

export interface SourceFetchLogRecord {
  id: string;
  productionJobId: string | null;
  sourceId: string;
  sourceName: string;
  sourceRegion: NewsRegion | null;
  consultedAt: string;
  status: FetchStatus;
  httpStatus: number | null;
  itemsFetched: number;
  itemsCreated: number;
  itemsDeduplicated: number;
  durationMs: number | null;
  cacheHit: boolean;
  costUsd: number;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface ResearchJobRecord {
  id: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  errorCode: string | null;
  errorMessage: string | null;
  checkpointPayload: Record<string, unknown>;
  outputPayload: Record<string, unknown>;
  isResumable: boolean;
}

export interface NewsCenterSnapshot {
  status: "ready" | "error";
  errorMessage?: string;
  items: NewsItemView[];
  sources: NewsSourceRecord[];
  fetchLogs: SourceFetchLogRecord[];
  recentJobs: ResearchJobRecord[];
  activeWeightConfig: EvaluationWeightConfigSummaryView | null;
  weightConfigHistory: EvaluationWeightConfigSummaryView[];
  availableMediaOutlets: string[];
  coverageCounts: Record<NewsRegion, number>;
  totals: {
    uniqueItems: number;
    groupedDuplicates: number;
    activeSources: number;
    failedFetchesLast24h: number;
    resumableJobs: number;
    totalRunCostUsd: number;
    evaluatedItems: number;
    lowReliabilityItems: number;
    totalEvaluationCostUsd: number;
  };
}

export interface NewsActionState {
  status: "idle" | "success" | "validation_error" | "forbidden" | "error";
  message: string | null;
  jobId?: string;
  sourceId?: string;
}

export const INITIAL_NEWS_ACTION_STATE: NewsActionState = {
  status: "idle",
  message: null,
};
