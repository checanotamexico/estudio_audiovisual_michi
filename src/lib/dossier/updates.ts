import { z } from "zod";
import { extractIndependentDomain } from "@/lib/dossier/verification";

export const UPDATE_MONITOR_PROMPT_VERSION = "us014-updates-v1.0.0" as const;
export const UPDATE_MONITOR_ENGINE_VERSION = "update-monitor-v1.0.0" as const;

export const MONITORED_NEWS_LIFECYCLE_STATUSES = [
  "selected_approved",
  "scripted",
  "produced",
  "published",
] as const;

export const UPDATE_KINDS = [
  "nuevos_datos",
  "correccion_fuente",
  "declaracion_posterior",
  "sin_cambio_relevante",
] as const;
export type EditorialUpdateKind = (typeof UPDATE_KINDS)[number];

export const UPDATE_IMPACT_LEVELS = [
  "critico",
  "alto",
  "medio",
  "bajo",
  "irrelevante",
] as const;
export type UpdateImpactLevel = (typeof UPDATE_IMPACT_LEVELS)[number];

export const UPDATE_PROPOSAL_STATUSES = [
  "propuesta",
  "aprobada_y_aplicada",
  "rechazada",
  "descartada_irrelevante",
] as const;
export type UpdateProposalStatus = (typeof UPDATE_PROPOSAL_STATUSES)[number];

export const DEFAULT_UPDATE_MONITOR_POLICY = {
  minRelevanceScore: 45,
  monitoredLifecycleStatuses: [...MONITORED_NEWS_LIFECYCLE_STATUSES],
  autoFlagSourceCorrections: true,
} as const;

export const UPDATE_KIND_LABELS: Record<EditorialUpdateKind, string> = {
  nuevos_datos: "Nuevos datos",
  correccion_fuente: "Corrección de la propia fuente",
  declaracion_posterior: "Declaración posterior",
  sin_cambio_relevante: "Sin cambio relevante",
};

export const IMPACT_LEVEL_LABELS: Record<UpdateImpactLevel, string> = {
  critico: "Crítico",
  alto: "Alto",
  medio: "Medio",
  bajo: "Bajo",
  irrelevante: "Irrelevante",
};

const httpUrlSchema = z
  .string()
  .trim()
  .min(1, "La URL de evidencia es obligatoria.")
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "La URL de evidencia debe usar protocolo http:// o https://." },
  );

export const UpdateDiffEntrySchema = z.object({
  campo: z.enum(["titulo", "resumen", "notas_contexto", "cifras", "fechas"]),
  antes: z.string().max(1200),
  despues: z.string().max(1200),
  resumen_cambio: z.string().trim().min(4).max(400),
});
export type UpdateDiffEntry = z.infer<typeof UpdateDiffEntrySchema>;

export const AffectedPublicationRefSchema = z.object({
  publication_id: z.string().uuid(),
  channel_code: z.string().trim().min(1).max(80),
  status: z.string().trim().min(1).max(60),
  published_at: z.string().nullable(),
  edition_id: z.string().uuid(),
  edition_code: z.string().trim().min(1).max(80),
  deliverable_version_id: z.string().uuid(),
  deliverable_kind: z.string().trim().min(1).max(60),
});
export type AffectedPublicationRef = z.infer<typeof AffectedPublicationRefSchema>;

export const AffectedVersionsSummarySchema = z.object({
  edition_ids: z.array(z.string().uuid()),
  edition_codes: z.array(z.string()),
  script_version_ids: z.array(z.string().uuid()),
  capsule_ids: z.array(z.string().uuid()),
  capsule_version_ids: z.array(z.string().uuid()),
  deliverable_version_ids: z.array(z.string().uuid()),
  publication_channels: z.array(z.string()),
});
export type AffectedVersionsSummary = z.infer<typeof AffectedVersionsSummarySchema>;

/**
 * Contrato JSON `PropuestaCorreccion` exigido por US-014 (FR-22, FR-15, FR-21).
 */
export const PropuestaCorreccionSchema = z
  .object({
    prompt_version: z.string().trim().min(1),
    engine_version: z.string().trim().min(1),
    monitored_lifecycle_status: z.string().trim().min(1),
    update_kind: z.enum(UPDATE_KINDS),
    impact_level: z.enum(UPDATE_IMPACT_LEVELS),
    relevance_score: z.number().int().min(0).max(100),
    es_relevante: z.boolean(),
    estado_propuesta: z.enum(["propuesta", "descartada_irrelevante"]),
    motivo_descarte: z.string().trim().max(500).nullable(),
    evidencia: z.object({
      fuente: z.string().trim().min(2).max(180),
      url: httpUrlSchema,
      hora_consulta: z
        .string()
        .trim()
        .refine((v) => !Number.isNaN(Date.parse(v)), {
          message: "hora_consulta debe ser ISO-8601 válida.",
        }),
      es_correccion_de_fuente_propia: z.boolean(),
      extracto: z.string().trim().min(6).max(1200),
    }),
    antes: z.object({
      version_number: z.number().int().min(1),
      title: z.string().trim().min(1),
      summary: z.string().trim().min(1),
      context_notes: z.string().nullable(),
      content_sha256: z.string().trim().min(1),
    }),
    despues_propuesto: z.object({
      title: z.string().trim().min(1),
      summary: z.string().trim().min(1),
      context_notes: z.string().nullable(),
    }),
    diff: z.array(UpdateDiffEntrySchema),
    publicaciones_afectadas: z.array(AffectedPublicationRefSchema),
    versiones_afectadas: AffectedVersionsSummarySchema,
    accion_propuesta: z.string().trim().min(8).max(600),
    requiere_aprobacion_humana: z.literal(true),
    republicacion_automatica: z.literal(false),
  })
  .superRefine((data, ctx) => {
    if (!data.es_relevante) {
      if (data.estado_propuesta !== "descartada_irrelevante") {
        ctx.addIssue({
          code: "custom",
          path: ["estado_propuesta"],
          message:
            "Una actualización irrelevante debe registrarse como 'descartada_irrelevante'.",
        });
      }
      if (!data.motivo_descarte || data.motivo_descarte.trim().length < 6) {
        ctx.addIssue({
          code: "custom",
          path: ["motivo_descarte"],
          message: "Debe documentarse el motivo de descarte cuando la actualización no es relevante.",
        });
      }
    } else if (data.estado_propuesta !== "propuesta") {
      ctx.addIssue({
        code: "custom",
        path: ["estado_propuesta"],
        message: "Una actualización relevante debe crearse en estado 'propuesta'.",
      });
    }
  });
export type PropuestaCorreccion = z.infer<typeof PropuestaCorreccionSchema>;

export const monitorUpdateRequestSchema = z.object({
  sourceName: z.string().trim().min(2, "El nombre de la fuente es obligatorio.").max(180),
  sourceUrl: httpUrlSchema,
  consultedAt: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || !Number.isNaN(Date.parse(v)), {
      message: "hora_consulta inválida.",
    }),
  updateExcerpt: z
    .string()
    .trim()
    .min(10, "Describe o pega el extracto de la información nueva detectada.")
    .max(1500),
  proposedTitle: z.string().trim().max(400).optional(),
  proposedSummary: z.string().trim().max(1500).optional(),
  proposedContextNotes: z.string().trim().max(1000).nullable().optional(),
  isSourceSelfCorrection: z.boolean().optional(),
  allowAnyLifecycleStatus: z.boolean().optional().default(true),
});
export type MonitorUpdateRequestInput = z.input<typeof monitorUpdateRequestSchema>;

export const decideUpdateProposalSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  decisionNotes: z
    .string()
    .trim()
    .min(5, "Documenta el motivo o nota de decisión editorial (mínimo 5 caracteres).")
    .max(600),
  overrideTitle: z.string().trim().max(400).optional(),
  overrideSummary: z.string().trim().max(1500).optional(),
  overrideContextNotes: z.string().trim().max(1000).nullable().optional(),
});
export type DecideUpdateProposalInput = z.input<typeof decideUpdateProposalSchema>;

export const updateMonitorPolicySchema = z.object({
  minRelevanceScore: z.coerce.number().int().min(0).max(100),
  autoFlagSourceCorrections: z.boolean().default(true),
  changeReason: z
    .string()
    .trim()
    .min(8, "Documenta el motivo del cambio de umbral (mínimo 8 caracteres).")
    .max(500),
});
export type UpdateMonitorPolicyInput = z.input<typeof updateMonitorPolicySchema>;

export interface UpdateMonitorPolicyRecord {
  id: string;
  versionNumber: number;
  isActive: boolean;
  minRelevanceScore: number;
  monitoredLifecycleStatuses: string[];
  autoFlagSourceCorrections: boolean;
  changeReason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface EditorialUpdateProposalRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  policyId: string;
  policyVersion: number;
  monitoredLifecycleStatus: string;
  updateKind: EditorialUpdateKind;
  impactLevel: UpdateImpactLevel;
  relevanceScore: number;
  proposalStatus: UpdateProposalStatus;
  dismissalReason: string | null;
  sourceName: string;
  sourceUrl: string;
  consultedAt: string;
  isOriginalSourceCorrection: boolean;
  beforeSnapshot: {
    versionNumber: number;
    title: string;
    summary: string;
    contextNotes: string | null;
    contentSha256: string;
  };
  proposedAfterSnapshot: {
    title: string;
    summary: string;
    contextNotes: string | null;
  };
  diffEntries: UpdateDiffEntry[];
  affectedPublications: AffectedPublicationRef[];
  affectedVersionsSummary: AffectedVersionsSummary;
  providerCode: string;
  modelName: string;
  costUsd: number;
  detectedByActorType: "admin" | "worker" | "ai";
  detectedByLabel: string;
  decisionNotes: string | null;
  decidedByAdminId: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  appliedVersionId: string | null;
  appliedVersionNumber: number | null;
  editorialCorrectionId: string | null;
  createdAt: string;
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s%$.,-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "de", "del", "en", "y", "o", "a", "por",
  "para", "con", "sin", "que", "se", "su", "sus", "al", "es", "son", "fue", "han",
  "ha", "como", "mas", "pero", "tras", "sobre", "ante", "este", "esta", "estos",
]);

function significantTokens(text: string): Set<string> {
  return new Set(
    normalizeForComparison(text)
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t)),
  );
}

function extractNumbers(text: string): string[] {
  const norm = normalizeForComparison(text);
  const matches = norm.match(
    /(?:\$\s*)?\d+(?:[.,]\d+)?(?:\s*(?:%|por ciento|puntos base|millones|mil millones|pesos|dolares|personas|familias|fallecidos|heridos|detenidos|horas|dias))?/g,
  );
  return Array.from(new Set((matches ?? []).map((m) => m.trim())));
}

function extractExplicitDates(text: string): string[] {
  const norm = normalizeForComparison(text);
  const dates: string[] = [];
  for (const m of norm.matchAll(/\b20\d{2}-\d{2}-\d{2}\b/g)) {
    dates.push(m[0]);
  }
  for (const m of norm.matchAll(
    /\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?:\s+de\s+20\d{2})?\b/g,
  )) {
    dates.push(m[0]);
  }
  return Array.from(new Set(dates));
}

const SELF_CORRECTION_PATTERNS = [
  /\bfe de erratas\b/,
  /\bcorreccion\s*:/,
  /\baclaracion\s*:/,
  /\bnota del editor\b/,
  /\brectific(a|o|amos|acion)\b/,
  /\bcorregimos\b/,
  /\bse corrige\b/,
  /\bcifra corregida\b/,
  /\bactualizacion oficial\b/,
  /\bversion corregida\b/,
];

const LATER_STATEMENT_PATTERNS = [
  /\bdesmintio\b/,
  /\bdeclaro posteriormente\b/,
  /\bhoras despues\b/,
  /\ben respuesta\b/,
  /\baclaro en conferencia\b/,
  /\brechazo las cifras\b/,
  /\bpreciso que\b/,
  /\bafirmo posteriormente\b/,
];

/**
 * Comparación semántica determinista versión anterior vs. actualización entrante (US-014).
 * Produce una `PropuestaCorreccion` validada contra `PropuestaCorreccionSchema`, con diff,
 * clasificación de relevancia/impacto, evidencia y lista de publicaciones/versiones afectadas.
 */
export function analyzeEditorialUpdate(params: {
  monitoredLifecycleStatus: string;
  currentVersion: {
    versionNumber: number;
    title: string;
    summary: string;
    contextNotes: string | null;
    contentSha256: string;
  };
  originalSourceUrls: string[];
  incoming: {
    sourceName: string;
    sourceUrl: string;
    consultedAt: string;
    updateExcerpt: string;
    proposedTitle?: string;
    proposedSummary?: string;
    proposedContextNotes?: string | null;
    isSourceSelfCorrection?: boolean;
  };
  affectedPublications: AffectedPublicationRef[];
  affectedVersionsSummary: AffectedVersionsSummary;
  policy?: Pick<
    UpdateMonitorPolicyRecord,
    "minRelevanceScore" | "autoFlagSourceCorrections"
  >;
}): PropuestaCorreccion {
  const policy = params.policy ?? DEFAULT_UPDATE_MONITOR_POLICY;
  const beforeText = `${params.currentVersion.title}. ${params.currentVersion.summary}`;
  const proposedTitle = params.incoming.proposedTitle?.trim() || params.currentVersion.title;
  const proposedSummary =
    params.incoming.proposedSummary?.trim() || params.incoming.updateExcerpt.trim();
  const proposedContextNotes =
    params.incoming.proposedContextNotes !== undefined
      ? params.incoming.proposedContextNotes
      : params.currentVersion.contextNotes;
  const afterText = `${proposedTitle}. ${proposedSummary}. ${params.incoming.updateExcerpt}`;

  const normBefore = normalizeForComparison(beforeText);
  const normAfter = normalizeForComparison(`${proposedTitle}. ${proposedSummary}`);
  const normExcerpt = normalizeForComparison(params.incoming.updateExcerpt);

  // Detectar si proviene del mismo dominio de una fuente original del expediente
  const incomingDomain = extractIndependentDomain(params.incoming.sourceUrl);
  const originalDomains = new Set(
    params.originalSourceUrls.map((u) => extractIndependentDomain(u)),
  );
  const sameOriginalDomain = originalDomains.has(incomingDomain);

  const hasCorrectionLanguage = SELF_CORRECTION_PATTERNS.some((re) =>
    re.test(normExcerpt),
  );
  const isOriginalSourceCorrection = Boolean(
    params.incoming.isSourceSelfCorrection ||
      (sameOriginalDomain && hasCorrectionLanguage) ||
      hasCorrectionLanguage,
  );

  const hasLaterStatement = LATER_STATEMENT_PATTERNS.some((re) =>
    re.test(normExcerpt),
  );

  // Comparar cifras y fechas
  const numsBefore = new Set(extractNumbers(beforeText));
  const numsAfter = new Set(extractNumbers(afterText));
  const newOrChangedNumbers = [...numsAfter].filter((n) => !numsBefore.has(n));
  const removedNumbers = [...numsBefore].filter((n) => !numsAfter.has(n));
  const numbersChanged = newOrChangedNumbers.length > 0;

  const datesBefore = new Set(extractExplicitDates(beforeText));
  const datesAfter = new Set(extractExplicitDates(afterText));
  const newOrChangedDates = [...datesAfter].filter((d) => !datesBefore.has(d));
  const datesChanged = newOrChangedDates.length > 0;

  // Distancia semántica sobre tokens significativos
  const tokBefore = significantTokens(beforeText);
  const tokAfter = significantTokens(`${proposedTitle}. ${proposedSummary}`);
  let intersection = 0;
  for (const t of tokAfter) {
    if (tokBefore.has(t)) intersection += 1;
  }
  const unionSize = new Set([...tokBefore, ...tokAfter]).size || 1;
  const jaccardDistance = 1 - intersection / unionSize;

  // Calcular puntaje de relevancia (0–100)
  let relevanceScore = Math.round(jaccardDistance * 55);
  if (normBefore === normAfter && !isOriginalSourceCorrection && !numbersChanged && !datesChanged) {
    relevanceScore = 5;
  }
  if (numbersChanged) relevanceScore += 36;
  if (datesChanged) relevanceScore += 28;
  if (hasLaterStatement) relevanceScore += 30;
  if (isOriginalSourceCorrection) {
    relevanceScore = Math.max(relevanceScore + 35, policy.autoFlagSourceCorrections ? 82 : 68);
  }
  if (params.affectedPublications.length > 0 && (numbersChanged || datesChanged || isOriginalSourceCorrection)) {
    relevanceScore += 8;
  }
  relevanceScore = Math.max(0, Math.min(100, relevanceScore));

  // Clasificar tipo de actualización e impacto
  const isRelevant = relevanceScore >= policy.minRelevanceScore;
  let updateKind: EditorialUpdateKind = "sin_cambio_relevante";
  if (isOriginalSourceCorrection && isRelevant) {
    updateKind = "correccion_fuente";
  } else if (hasLaterStatement && isRelevant) {
    updateKind = "declaracion_posterior";
  } else if (isRelevant) {
    updateKind = "nuevos_datos";
  }

  let impactLevel: UpdateImpactLevel = "irrelevante";
  if (isRelevant) {
    if (
      (isOriginalSourceCorrection && (numbersChanged || datesChanged)) ||
      (relevanceScore >= 85 && params.affectedPublications.length > 0)
    ) {
      impactLevel = "critico";
    } else if (relevanceScore >= 70) {
      impactLevel = "alto";
    } else if (relevanceScore >= 55) {
      impactLevel = "medio";
    } else {
      impactLevel = "bajo";
    }
  }

  // Construir diff comparativo antes/después
  const diff: UpdateDiffEntry[] = [];
  if (proposedTitle !== params.currentVersion.title) {
    diff.push({
      campo: "titulo",
      antes: params.currentVersion.title,
      despues: proposedTitle,
      resumen_cambio: "Actualización del titular propuesta a partir de nueva evidencia.",
    });
  }
  if (proposedSummary !== params.currentVersion.summary) {
    diff.push({
      campo: "resumen",
      antes: params.currentVersion.summary,
      despues: proposedSummary,
      resumen_cambio: numbersChanged
        ? `Cambio en resumen con nuevas cifras (${newOrChangedNumbers.join(", ")}).`
        : datesChanged
          ? `Cambio en resumen con nuevas fechas (${newOrChangedDates.join(", ")}).`
          : "Actualización del cuerpo/resumen del expediente.",
    });
  }
  if (numbersChanged) {
    diff.push({
      campo: "cifras",
      antes: removedNumbers.length > 0 ? removedNumbers.join(", ") : [...numsBefore].join(", ") || "Sin cifra previa",
      despues: newOrChangedNumbers.join(", "),
      resumen_cambio: "Discrepancia o actualización numérica detectada frente a la versión vigente.",
    });
  }
  if (datesChanged) {
    diff.push({
      campo: "fechas",
      antes: [...datesBefore].join(", ") || "Sin fecha explícita previa",
      despues: newOrChangedDates.join(", "),
      resumen_cambio: "Fecha actualizada en la nueva información consultada.",
    });
  }
  if (proposedContextNotes !== params.currentVersion.contextNotes) {
    diff.push({
      campo: "notas_contexto",
      antes: params.currentVersion.contextNotes ?? "(sin notas previas)",
      despues: proposedContextNotes ?? "(sin notas)",
      resumen_cambio: "Actualización de notas de contexto editorial.",
    });
  }

  const channelList = params.affectedVersionsSummary.publication_channels;
  const dismissalReason = isRelevant
    ? null
    : `Actualización descartada por relevancia insuficiente (${relevanceScore}/100 < umbral ${policy.minRelevanceScore}/100): sin cambios sustanciales en hechos, cifras, fechas ni corrección de fuente.`;

  const accionPropuesta = isRelevant
    ? isOriginalSourceCorrection
      ? `Corrección de la propia fuente (${params.incoming.sourceName}): generar nueva versión v${params.currentVersion.versionNumber + 1} tras aprobación humana${channelList.length > 0 ? ` y revisar afectación en ${channelList.length} canal(es): ${channelList.join(", ")}` : ""}. Sin republicación automática.`
      : `Generar nueva versión v${params.currentVersion.versionNumber + 1} del expediente tras aprobación humana${channelList.length > 0 ? ` y marcar ${params.affectedPublications.length} publicación(es) afectada(s) (${channelList.join(", ")})` : ""}. Sin republicación automática.`
    : "Descartar actualización menor y conservar intacta la versión vigente.";

  return PropuestaCorreccionSchema.parse({
    prompt_version: UPDATE_MONITOR_PROMPT_VERSION,
    engine_version: UPDATE_MONITOR_ENGINE_VERSION,
    monitored_lifecycle_status: params.monitoredLifecycleStatus,
    update_kind: updateKind,
    impact_level: impactLevel,
    relevance_score: relevanceScore,
    es_relevante: isRelevant,
    estado_propuesta: isRelevant ? "propuesta" : "descartada_irrelevante",
    motivo_descarte: dismissalReason,
    evidencia: {
      fuente: params.incoming.sourceName,
      url: params.incoming.sourceUrl,
      hora_consulta: params.incoming.consultedAt,
      es_correccion_de_fuente_propia: isOriginalSourceCorrection,
      extracto: params.incoming.updateExcerpt,
    },
    antes: {
      version_number: params.currentVersion.versionNumber,
      title: params.currentVersion.title,
      summary: params.currentVersion.summary,
      context_notes: params.currentVersion.contextNotes,
      content_sha256: params.currentVersion.contentSha256,
    },
    despues_propuesto: {
      title: proposedTitle,
      summary: proposedSummary,
      context_notes: proposedContextNotes,
    },
    diff,
    publicaciones_afectadas: params.affectedPublications,
    versiones_afectadas: params.affectedVersionsSummary,
    accion_propuesta: accionPropuesta,
    requiere_aprobacion_humana: true,
    republicacion_automatica: false,
  });
}
