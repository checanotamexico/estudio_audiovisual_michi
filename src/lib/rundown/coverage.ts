import { z } from "zod";
import type { NewsRegion, NewsTopic } from "@/lib/news/schema";

export const NO_FILLER_PROMPT_VERSION = "us013-no-filler-v1.0.0" as const;
export const NO_FILLER_ENGINE_VERSION = "no-filler-v1.0.0" as const;

export const RUNDOWN_SECTION_KEYS = [
  "nacional",
  "queretaro",
  "cdmx_edomex",
  "economia",
  "internacional",
  "sociedad_servicios",
] as const;
export type RundownSectionKey = (typeof RUNDOWN_SECTION_KEYS)[number];

export const COVERAGE_STATUSES = ["suficiente", "cobertura_insuficiente"] as const;
export type SectionCoverageStatus = (typeof COVERAGE_STATUSES)[number];

export const ALTERNATIVE_TYPES = [
  "contexto",
  "seguimiento",
  "servicio_publico",
] as const;
export type CoverageAlternativeType = (typeof ALTERNATIVE_TYPES)[number];

export const ALTERNATIVE_ORIGIN_LABELS = [
  "basada_en_fuentes",
  "sugerencia_editorial",
] as const;
export type AlternativeOriginLabel = (typeof ALTERNATIVE_ORIGIN_LABELS)[number];

export interface RundownSectionDefinition {
  key: RundownSectionKey;
  label: string;
  description: string;
  regions: NewsRegion[];
  topics: NewsTopic[];
  publicServicePromptHint: string;
  contextPromptHint: string;
}

export const RUNDOWN_SECTIONS: readonly RundownSectionDefinition[] = [
  {
    key: "nacional",
    label: "México / Nacional",
    description: "Agenda federal, instituciones nacionales e impacto en todo el país.",
    regions: ["mexico"],
    topics: ["politica", "seguridad", "general"],
    publicServicePromptHint:
      "Guía de trámites federales, prevención o derechos ciudadanos disponibles en portales oficiales del gobierno mexicano.",
    contextPromptHint:
      "Explicador editorial sobre el marco institucional o antecedentes documentados de un tema de agenda nacional.",
  },
  {
    key: "queretaro",
    label: "Querétaro",
    description: "Cobertura local de Querétaro, movilidad, agua, servicios y gobierno estatal/municipal.",
    regions: ["queretaro"],
    topics: ["movilidad", "sociedad", "politica", "seguridad"],
    publicServicePromptHint:
      "Orientación cívica sobre canales oficiales de atención ciudadana, agua, movilidad o protección civil en Querétaro.",
    contextPromptHint:
      "Cápsula explicativa de antecedentes documentados sobre proyectos urbanos o servicios públicos en Querétaro.",
  },
  {
    key: "cdmx_edomex",
    label: "CDMX y Estado de México",
    description: "Zona Metropolitana del Valle de México: transporte, contingencias y agenda local.",
    regions: ["cdmx", "edomex"],
    topics: ["movilidad", "medio_ambiente", "seguridad", "sociedad"],
    publicServicePromptHint:
      "Servicio público con recordatorio de canales oficiales para consultar calidad del aire, transporte metropolitano y alertas.",
    contextPromptHint:
      "Explicador de contexto sobre funcionamiento de programas metropolitanos en CDMX y Estado de México.",
  },
  {
    key: "economia",
    label: "Economía y Finanzas",
    description: "Inflación, tasas de interés, comercio exterior, finanzas personales y empleo.",
    regions: ["mexico", "internacional"],
    topics: ["economia"],
    publicServicePromptHint:
      "Orientación de educación financiera básica y derechos de personas consumidoras usando guías oficiales verificables.",
    contextPromptHint:
      "Explicador de conceptos económicos clave (tasas, inflación, tipo de cambio o T-MEC) sin inventar datos coyunturales.",
  },
  {
    key: "internacional",
    label: "Internacional",
    description: "Hechos globales con impacto o relevancia explicativa para la audiencia en México.",
    regions: ["internacional"],
    topics: ["internacional", "economia", "ciencia_tecnologia"],
    publicServicePromptHint:
      "Orientación consular y canales oficiales de asistencia para personas mexicanas en el exterior.",
    contextPromptHint:
      "Cápsula de contexto geopolítico o comercial basada exclusivamente en antecedentes ya verificados en archivo.",
  },
  {
    key: "sociedad_servicios",
    label: "Sociedad y Servicio Público",
    description: "Salud pública, medio ambiente, educación, ciencia y utilidad ciudadana.",
    regions: ["mexico", "queretaro", "cdmx", "edomex"],
    topics: ["salud", "medio_ambiente", "sociedad", "ciencia_tecnologia"],
    publicServicePromptHint:
      "Cápsula de prevención, salud pública o protección civil orientada a remitir a la audiencia a canales oficiales vigentes.",
    contextPromptHint:
      "Explicador ciudadano de conceptos de salud, ambiente o derechos con fuentes documentales antes de pasar a guion.",
  },
];

export const RUNDOWN_SECTION_MAP: Record<RundownSectionKey, RundownSectionDefinition> =
  Object.fromEntries(RUNDOWN_SECTIONS.map((s) => [s.key, s])) as Record<
    RundownSectionKey,
    RundownSectionDefinition
  >;

export const ALTERNATIVE_TYPE_LABELS: Record<CoverageAlternativeType, string> = {
  contexto: "Contexto",
  seguimiento: "Seguimiento",
  servicio_publico: "Servicio público",
};

export interface SectionCoveragePolicyRecord {
  id: string;
  versionNumber: number;
  isActive: boolean;
  minQualifiedNewsPerSection: number;
  minCompositePriority: number;
  minReliabilityScore: number;
  excludeLowReliability: boolean;
  defaultSectionDurationSec: number;
  minReducedDurationSec: number;
  reductionRatio: number;
  sectionKeys: RundownSectionKey[];
  changeReason: string;
  createdBy: string | null;
  createdAt: string;
}

export const DEFAULT_SECTION_COVERAGE_POLICY: Omit<
  SectionCoveragePolicyRecord,
  "id" | "versionNumber" | "isActive" | "changeReason" | "createdBy" | "createdAt"
> = {
  minQualifiedNewsPerSection: 2,
  minCompositePriority: 55,
  minReliabilityScore: 50,
  excludeLowReliability: true,
  defaultSectionDurationSec: 120,
  minReducedDurationSec: 45,
  reductionRatio: 0.5,
  sectionKeys: [...RUNDOWN_SECTION_KEYS],
};

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "La URL de respaldo debe usar protocolo http:// o https://." },
  );

export const BackingSourceRefSchema = z.object({
  medio: z.string().trim().min(2).max(180),
  url: httpUrlSchema,
  news_item_id: z.string().uuid().nullable().optional().default(null),
  dossier_id: z.string().uuid().nullable().optional().default(null),
});
export type BackingSourceRef = z.infer<typeof BackingSourceRefSchema>;

export const SourcedFactualClaimSchema = z.object({
  texto: z.string().trim().min(5).max(500),
  fuente_url: httpUrlSchema,
});
export type SourcedFactualClaim = z.infer<typeof SourcedFactualClaimSchema>;

/**
 * Detecta patrones de afirmaciones factuales/noticiosas inventadas en texto libre cuando no existe fuente asociada.
 */
export function detectUnsourcedFactualClaims(text: string): string[] {
  const norm = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const findings: string[] = [];

  if (
    /\b(hoy ocurrio|esta manana se registro|de ultima hora|se reportaron|fallecieron|detuvieron a|aprobo hoy|confirmo hoy|anuncio hoy)\b/.test(
      norm,
    )
  ) {
    findings.push("Lenguaje de hecho noticioso reciente sin fuente asociada.");
  }

  if (
    /(?:\$\s*)?\d+(?:[.,]\d+)?\s*(%|por ciento|millones|mil millones|fallecidos|heridos|detenidos|pesos|dolares|puntos base)\b/.test(
      norm,
    )
  ) {
    findings.push("Cifra o estadística específica sin fuente documental vinculada.");
  }

  if (
    /\b(\d{1,2}\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+de\s+20\d{2}|20\d{2}-\d{2}-\d{2})\b/.test(
      norm,
    )
  ) {
    findings.push("Fecha de acontecimiento específico sin fuente documental vinculada.");
  }

  return findings;
}

export const CoverageAlternativeSchema = z
  .object({
    tipo: z.enum(ALTERNATIVE_TYPES),
    titulo: z.string().trim().min(6).max(200),
    etiqueta_origen: z.enum(ALTERNATIVE_ORIGIN_LABELS),
    // Guardrail duro: nunca genera una noticia nueva.
    es_noticia_nueva: z.literal(false),
    justificacion: z.string().trim().min(12).max(600),
    guia_editorial: z.string().trim().min(12).max(800),
    fuentes_respaldo: z.array(BackingSourceRefSchema),
    afirmaciones_factuales: z.array(SourcedFactualClaimSchema),
  })
  .superRefine((alt, ctx) => {
    const allowedUrls = new Set(alt.fuentes_respaldo.map((f) => f.url.trim()));

    // Toda afirmación factual debe enlazar a una fuente presente en fuentes_respaldo
    alt.afirmaciones_factuales.forEach((claim, idx) => {
      if (!allowedUrls.has(claim.fuente_url.trim())) {
        ctx.addIssue({
          code: "custom",
          path: ["afirmaciones_factuales", idx, "fuente_url"],
          message:
            "Toda afirmación factual debe vincularse a una fuente presente en fuentes_respaldo.",
        });
      }
    });

    if (alt.etiqueta_origen === "basada_en_fuentes" && alt.fuentes_respaldo.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["fuentes_respaldo"],
        message:
          "Una propuesta marcada como 'basada_en_fuentes' requiere al menos una fuente con URL válida.",
      });
    }

    if (alt.etiqueta_origen === "sugerencia_editorial") {
      if (alt.afirmaciones_factuales.length > 0) {
        ctx.addIssue({
          code: "custom",
          path: ["afirmaciones_factuales"],
          message:
            "Una 'sugerencia_editorial' sin fuentes no puede contener afirmaciones factuales.",
        });
      }
      if (alt.fuentes_respaldo.length === 0) {
        const unsourced = detectUnsourcedFactualClaims(
          `${alt.titulo}. ${alt.guia_editorial}`,
        );
        if (unsourced.length > 0) {
          ctx.addIssue({
            code: "custom",
            path: ["guia_editorial"],
            message: `Bloqueo anti-relleno: ${unsourced[0]}`,
          });
        }
      }
    }
  });
export type CoverageAlternative = z.infer<typeof CoverageAlternativeSchema>;

export const TimeRedistributionTargetSchema = z.object({
  section_key: z.string().trim().min(2).max(80),
  section_label: z.string().trim().min(2).max(120),
  segundos_asignados: z.number().int().min(1),
  motivo: z.string().trim().min(6).max(300),
});
export type TimeRedistributionTarget = z.infer<typeof TimeRedistributionTargetSchema>;

export const DurationReductionProposalSchema = z
  .object({
    duracion_original_sec: z.number().int().min(30).max(900),
    duracion_resultante_sec: z.number().int().min(15).max(885),
    segundos_liberados: z.number().int().min(1),
    redistribucion_sugerida: z.array(TimeRedistributionTargetSchema).min(1),
    sujeta_a_aprobacion: z.literal(true),
    justificacion: z.string().trim().min(10).max(500),
  })
  .superRefine((prop, ctx) => {
    if (prop.duracion_resultante_sec >= prop.duracion_original_sec) {
      ctx.addIssue({
        code: "custom",
        path: ["duracion_resultante_sec"],
        message: "La duración resultante debe ser menor que la duración original.",
      });
    }
    const expectedFreed = prop.duracion_original_sec - prop.duracion_resultante_sec;
    if (prop.segundos_liberados !== expectedFreed) {
      ctx.addIssue({
        code: "custom",
        path: ["segundos_liberados"],
        message: `segundos_liberados (${prop.segundos_liberados}) debe coincidir con la diferencia (${expectedFreed}).`,
      });
    }
    const sumAssigned = prop.redistribucion_sugerida.reduce(
      (sum, item) => sum + item.segundos_asignados,
      0,
    );
    if (sumAssigned !== prop.segundos_liberados) {
      ctx.addIssue({
        code: "custom",
        path: ["redistribucion_sugerida"],
        message: `La redistribución (${sumAssigned}s) debe sumar exactamente los segundos liberados (${prop.segundos_liberados}s).`,
      });
    }
  });
export type DurationReductionProposal = z.infer<typeof DurationReductionProposalSchema>;

export const SectionCoverageAssessmentSchema = z
  .object({
    section_key: z.enum(RUNDOWN_SECTION_KEYS),
    section_label: z.string().trim().min(2),
    coverage_status: z.enum(COVERAGE_STATUSES),
    triggered: z.boolean(),
    qualified_news_count: z.number().int().min(0),
    weak_news_count: z.number().int().min(0),
    total_candidates_count: z.number().int().min(0),
    coverage_reason: z.string().trim().min(10).max(600),
    alternatives: z.array(CoverageAlternativeSchema),
    duration_reduction_proposal: DurationReductionProposalSchema.nullable(),
    approval_gate: z.literal("awaiting_approval"),
    no_filler_guarantee: z.literal(true),
  })
  .superRefine((assessment, ctx) => {
    if (assessment.coverage_status === "cobertura_insuficiente") {
      if (!assessment.triggered) {
        ctx.addIssue({
          code: "custom",
          path: ["triggered"],
          message: "Una sección con cobertura insuficiente debe activar el control sin relleno.",
        });
      }
      const typesPresent = new Set(assessment.alternatives.map((a) => a.tipo));
      for (const reqType of ALTERNATIVE_TYPES) {
        if (!typesPresent.has(reqType)) {
          ctx.addIssue({
            code: "custom",
            path: ["alternatives"],
            message: `Falta al menos una propuesta del tipo '${reqType}'.`,
          });
        }
      }
      if (!assessment.duration_reduction_proposal) {
        ctx.addIssue({
          code: "custom",
          path: ["duration_reduction_proposal"],
          message: "Debe incluirse la propuesta de reducción de cápsula y redistribución de tiempo.",
        });
      }
    } else {
      if (assessment.triggered || assessment.alternatives.length > 0 || assessment.duration_reduction_proposal !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["coverage_status"],
          message: "Una sección suficiente no debe activar propuestas ni reducción de cápsula.",
        });
      }
    }
  });
export type SectionCoverageAssessment = z.infer<typeof SectionCoverageAssessmentSchema>;

export const evaluateCoverageRequestSchema = z.object({
  sectionKeys: z.array(z.enum(RUNDOWN_SECTION_KEYS)).optional(),
  editionId: z.string().uuid().nullable().optional().default(null),
  dossierId: z.string().uuid().nullable().optional().default(null),
  recordProposals: z.boolean().optional().default(true),
});
export type EvaluateCoverageRequestInput = z.input<typeof evaluateCoverageRequestSchema>;

export const updateSectionCoveragePolicySchema = z
  .object({
    minQualifiedNewsPerSection: z.coerce.number().int().min(1).max(20),
    minCompositePriority: z.coerce.number().min(0).max(100),
    minReliabilityScore: z.coerce.number().int().min(0).max(100),
    excludeLowReliability: z.boolean().default(true),
    defaultSectionDurationSec: z.coerce.number().int().min(30).max(900),
    minReducedDurationSec: z.coerce.number().int().min(15).max(885),
    reductionRatio: z.coerce.number().min(0.15).max(0.9),
    changeReason: z
      .string()
      .trim()
      .min(8, "Documenta el motivo del cambio de umbral (mínimo 8 caracteres).")
      .max(500),
  })
  .superRefine((data, ctx) => {
    if (data.minReducedDurationSec >= data.defaultSectionDurationSec) {
      ctx.addIssue({
        code: "custom",
        path: ["minReducedDurationSec"],
        message: "La duración mínima reducida debe ser menor que la duración estándar de sección.",
      });
    }
  });
export type UpdateSectionCoveragePolicyInput = z.input<
  typeof updateSectionCoveragePolicySchema
>;

export interface SectionNewsCandidate {
  id: string;
  title: string;
  summary: string;
  mediaOutlet: string;
  canonicalUrl: string | null;
  regionScope: NewsRegion;
  regions: NewsRegion[];
  topicKey: NewsTopic;
  compositePriority: number | null;
  reliabilityScore: number | null;
  reliabilityFlag: "normal" | "baja_confiabilidad" | null;
  verificationStatus:
    | "pendiente"
    | "verificado"
    | "con_inconsistencias"
    | "verificacion_insuficiente"
    | null;
  dossierId: string | null;
}

export interface SectionPeerSummary {
  sectionKey: RundownSectionKey;
  sectionLabel: string;
  qualifiedCount: number;
  avgPriority: number;
}

export interface RundownCoverageProposalRecord {
  id: string;
  editionId: string | null;
  dossierId: string | null;
  newsItemId: string | null;
  sectionKey: RundownSectionKey;
  sectionLabel: string;
  policyId: string;
  policyVersion: number;
  coverageStatus: SectionCoverageStatus;
  qualifiedNewsCount: number;
  weakNewsCount: number;
  totalCandidatesCount: number;
  coverageReason: string;
  alternatives: CoverageAlternative[];
  durationReductionProposal: DurationReductionProposal | null;
  approvalGate: "awaiting_approval" | "approved" | "rejected";
  providerCode: string;
  modelName: string;
  costUsd: number;
  generatedByActorType: "admin" | "worker" | "ai";
  generatedByLabel: string;
  createdAt: string;
}

export interface RundownCoverageSnapshot {
  status: "ready" | "error";
  errorMessage?: string;
  activePolicy: SectionCoveragePolicyRecord | null;
  policyHistory: SectionCoveragePolicyRecord[];
  sections: SectionCoverageAssessment[];
  recordedProposals: RundownCoverageProposalRecord[];
  totals: {
    totalSections: number;
    insufficientSections: number;
    sufficientSections: number;
    recordedProposalsCount: number;
  };
}

export function isNewsQualifiedForSection(
  item: SectionNewsCandidate,
  policy: Pick<
    SectionCoveragePolicyRecord,
    "minCompositePriority" | "minReliabilityScore" | "excludeLowReliability"
  > = DEFAULT_SECTION_COVERAGE_POLICY,
): { qualified: boolean; weaknessReasons: string[] } {
  const weaknessReasons: string[] = [];

  if (!item.canonicalUrl) {
    weaknessReasons.push("sin URL canónica verificable");
  }
  if (
    policy.excludeLowReliability &&
    item.reliabilityFlag === "baja_confiabilidad"
  ) {
    weaknessReasons.push("marcada como baja_confiabilidad");
  }
  if (item.verificationStatus === "verificacion_insuficiente") {
    weaknessReasons.push("verificacion_insuficiente");
  }
  if (
    item.compositePriority === null ||
    item.compositePriority < policy.minCompositePriority
  ) {
    weaknessReasons.push(
      `prioridad ${item.compositePriority !== null ? item.compositePriority.toFixed(1) : "sin evaluar"} < ${policy.minCompositePriority}`,
    );
  }
  if (
    item.reliabilityScore !== null &&
    item.reliabilityScore < policy.minReliabilityScore
  ) {
    weaknessReasons.push(
      `confiabilidad ${item.reliabilityScore} < ${policy.minReliabilityScore}`,
    );
  }

  return {
    qualified: weaknessReasons.length === 0,
    weaknessReasons,
  };
}

export function assignNewsToRundownSections(
  item: Pick<SectionNewsCandidate, "regionScope" | "regions" | "topicKey">,
): RundownSectionKey[] {
  const matched = new Set<RundownSectionKey>();
  const allRegions = new Set<NewsRegion>([item.regionScope, ...item.regions]);

  if (allRegions.has("queretaro")) matched.add("queretaro");
  if (allRegions.has("cdmx") || allRegions.has("edomex")) matched.add("cdmx_edomex");
  if (allRegions.has("internacional")) matched.add("internacional");
  if (item.topicKey === "economia") matched.add("economia");
  if (
    item.topicKey === "salud" ||
    item.topicKey === "medio_ambiente" ||
    item.topicKey === "sociedad" ||
    item.topicKey === "ciencia_tecnologia"
  ) {
    matched.add("sociedad_servicios");
  }
  if (allRegions.has("mexico") && matched.size === 0) {
    matched.add("nacional");
  } else if (
    allRegions.has("mexico") &&
    (item.topicKey === "politica" || item.topicKey === "seguridad" || item.topicKey === "general")
  ) {
    matched.add("nacional");
  }

  if (matched.size === 0) {
    matched.add("nacional");
  }
  return Array.from(matched);
}

/**
 * Construye el prompt versionado con prohibición explícita de inventar noticias o hechos sin fuente.
 */
export function buildNoFillerEditorialPrompt(params: {
  sectionKey: RundownSectionKey;
  qualifiedCount: number;
  weakCount: number;
  backingSources: BackingSourceRef[];
}): string {
  const def = RUNDOWN_SECTION_MAP[params.sectionKey];
  return [
    `PROMPT_VERSION: ${NO_FILLER_PROMPT_VERSION}`,
    "ROL: Asistente editorial anti-relleno de El Michinoticiero.",
    "PROHIBICIONES ABSOLUTAS:",
    "1. NUNCA inventes noticias, hechos, cifras, fechas ni citas.",
    "2. Toda afirmación factual DEBE citar una fuente presente en fuentes_respaldo.",
    "3. Si no hay fuente documental, la propuesta DEBE llevar etiqueta_origen='sugerencia_editorial' y afirmaciones_factuales=[] (solo orientación de formato/guía).",
    "4. Nunca apruebes la escaleta ni ejecutes cambios automáticamente; toda reducción de duración queda sujeta a aprobación humana.",
    "",
    `SECCIÓN: ${def.label} (${def.key})`,
    `COBERTURA ACTUAL: ${params.qualifiedCount} calificadas, ${params.weakCount} débiles.`,
    `FUENTES DISPONIBLES: ${JSON.stringify(params.backingSources)}`,
  ].join("\n");
}

function buildDurationReductionProposal(params: {
  sectionKey: RundownSectionKey;
  policy: Pick<
    SectionCoveragePolicyRecord,
    "defaultSectionDurationSec" | "minReducedDurationSec" | "reductionRatio"
  >;
  peerSections: SectionPeerSummary[];
}): DurationReductionProposal {
  const orig = params.policy.defaultSectionDurationSec;
  const targetByRatio = Math.round(orig * (1 - params.policy.reductionRatio));
  const resulting = Math.max(
    params.policy.minReducedDurationSec,
    Math.min(orig - 15, targetByRatio),
  );
  const freed = orig - resulting;

  const strongPeers = params.peerSections
    .filter((p) => p.sectionKey !== params.sectionKey && p.qualifiedCount >= 1)
    .sort((a, b) => b.avgPriority - a.avgPriority || b.qualifiedCount - a.qualifiedCount)
    .slice(0, 2);

  const redistribution: TimeRedistributionTarget[] = [];

  if (strongPeers.length === 0) {
    redistribution.push({
      section_key: "edicion_general",
      section_label: "Ajuste de duración total de la emisión",
      segundos_asignados: freed,
      motivo:
        "Sin otras secciones con excedente de noticias; se propone acortar la duración total en lugar de rellenar.",
    });
  } else if (strongPeers.length === 1) {
    redistribution.push({
      section_key: strongPeers[0].sectionKey,
      section_label: strongPeers[0].sectionLabel,
      segundos_asignados: freed,
      motivo: `Ampliar profundidad en ${strongPeers[0].sectionLabel} (${strongPeers[0].qualifiedCount} noticias calificadas, prioridad media ${strongPeers[0].avgPriority.toFixed(1)}).`,
    });
  } else {
    const firstShare = Math.ceil(freed * 0.6);
    const secondShare = freed - firstShare;
    redistribution.push(
      {
        section_key: strongPeers[0].sectionKey,
        section_label: strongPeers[0].sectionLabel,
        segundos_asignados: firstShare,
        motivo: `Sección prioritaria con ${strongPeers[0].qualifiedCount} noticias calificadas (prioridad media ${strongPeers[0].avgPriority.toFixed(1)}).`,
      },
      {
        section_key: strongPeers[1].sectionKey,
        section_label: strongPeers[1].sectionLabel,
        segundos_asignados: secondShare,
        motivo: `Refuerzo editorial en ${strongPeers[1].sectionLabel} (${strongPeers[1].qualifiedCount} noticias calificadas).`,
      },
    );
  }

  return DurationReductionProposalSchema.parse({
    duracion_original_sec: orig,
    duracion_resultante_sec: resulting,
    segundos_liberados: freed,
    redistribucion_sugerida: redistribution,
    sujeta_a_aprobacion: true,
    justificacion: `Reducir cápsula de ${orig}s a ${resulting}s (-${freed}s) y redistribuir el tiempo liberado para evitar relleno; propuesta sujeta a aprobación del administrador.`,
  });
}

/**
 * Evaluador determinista US-013 para una sección de la escaleta:
 * - Si cumple el umbral mínimo de noticias calificadas -> `suficiente` (no se activa).
 * - Si está vacía o solo tiene noticias débiles -> `cobertura_insuficiente` + alternativas
 *   etiquetadas (`contexto`, `seguimiento`, `servicio_publico`) + propuesta de reducción y redistribución.
 */
export function evaluateSectionCoverage(params: {
  sectionKey: RundownSectionKey;
  candidates: SectionNewsCandidate[];
  peerSections?: SectionPeerSummary[];
  policy?: Pick<
    SectionCoveragePolicyRecord,
    | "minQualifiedNewsPerSection"
    | "minCompositePriority"
    | "minReliabilityScore"
    | "excludeLowReliability"
    | "defaultSectionDurationSec"
    | "minReducedDurationSec"
    | "reductionRatio"
  >;
}): SectionCoverageAssessment {
  const policy = params.policy ?? DEFAULT_SECTION_COVERAGE_POLICY;
  const def = RUNDOWN_SECTION_MAP[params.sectionKey];

  const qualified: SectionNewsCandidate[] = [];
  const weak: Array<{ item: SectionNewsCandidate; reasons: string[] }> = [];

  for (const cand of params.candidates) {
    const evalRes = isNewsQualifiedForSection(cand, policy);
    if (evalRes.qualified) {
      qualified.push(cand);
    } else {
      weak.push({ item: cand, reasons: evalRes.weaknessReasons });
    }
  }

  // Escenario: sección suficiente -> NO activar propuestas ni reducción
  if (qualified.length >= policy.minQualifiedNewsPerSection) {
    return SectionCoverageAssessmentSchema.parse({
      section_key: params.sectionKey,
      section_label: def.label,
      coverage_status: "suficiente",
      triggered: false,
      qualified_news_count: qualified.length,
      weak_news_count: weak.length,
      total_candidates_count: params.candidates.length,
      coverage_reason: `Cobertura suficiente en ${def.label}: ${qualified.length} noticias calificadas cumplen el umbral mínimo (${policy.minQualifiedNewsPerSection}, prioridad >= ${policy.minCompositePriority}).`,
      alternatives: [],
      duration_reduction_proposal: null,
      approval_gate: "awaiting_approval",
      no_filler_guarantee: true,
    });
  }

  // Escenario: cobertura insuficiente (sección vacía o con noticia(s) débil(es))
  const reasonParts: string[] = [
    `Cobertura insuficiente en ${def.label}: ${qualified.length}/${policy.minQualifiedNewsPerSection} noticias calificadas.`,
  ];
  if (params.candidates.length === 0) {
    reasonParts.push("La sección está vacía; prohibido inventar noticias o rellenar.");
  } else if (weak.length > 0) {
    const sampleWeak = weak[0];
    reasonParts.push(
      `Se descartaron ${weak.length} candidata(s) débil(es) (ej. "${sampleWeak.item.title.slice(0, 80)}": ${sampleWeak.reasons.join(", ")}).`,
    );
  }

  const sourcedItems = [...qualified, ...weak.map((w) => w.item)].filter(
    (item) => Boolean(item.canonicalUrl),
  );
  const backingSources: BackingSourceRef[] = sourcedItems.slice(0, 3).map((item) => ({
    medio: item.mediaOutlet,
    url: item.canonicalUrl!,
    news_item_id: item.id,
    dossier_id: item.dossierId,
  }));

  const hasBackingSources = backingSources.length > 0;
  const primaryRef = sourcedItems[0] ?? null;

  const alternatives: CoverageAlternative[] = [
    // 1. CONTEXTO
    hasBackingSources && primaryRef
      ? {
          tipo: "contexto",
          titulo: `Contexto documental para ${def.label} a partir de expediente disponible`,
          etiqueta_origen: "basada_en_fuentes",
          es_noticia_nueva: false,
          justificacion: `En lugar de rellenar ${def.label}, usar la referencia disponible de ${primaryRef.mediaOutlet} únicamente como punto de partida para un explicador de contexto previa revisión humana.`,
          guia_editorial: `${def.contextPromptHint} Revisar y contrastar la referencia enlazada antes de redactar guion.`,
          fuentes_respaldo: backingSources.slice(0, 2),
          afirmaciones_factuales: [
            {
              texto: `Referencia en revisión registrada por ${primaryRef.mediaOutlet}: "${primaryRef.title.slice(0, 180)}".`,
              fuente_url: primaryRef.canonicalUrl!,
            },
          ],
        }
      : {
          tipo: "contexto",
          titulo: `Propuesta de contexto explicativo para ${def.label}`,
          etiqueta_origen: "sugerencia_editorial",
          es_noticia_nueva: false,
          justificacion: `La sección ${def.label} no cuenta con noticias calificadas ni fuentes suficientes; se sugiere un explicador pedagógico a documentar con fuentes oficiales antes de aprobar.`,
          guia_editorial: def.contextPromptHint,
          fuentes_respaldo: [],
          afirmaciones_factuales: [],
        },

    // 2. SEGUIMIENTO
    hasBackingSources && primaryRef
      ? {
          tipo: "seguimiento",
          titulo: `Seguimiento editorial a tema abierto en ${def.label}`,
          etiqueta_origen: "basada_en_fuentes",
          es_noticia_nueva: false,
          justificacion: `Dar seguimiento documentado al tema existente de ${primaryRef.mediaOutlet} mientras se recaban más fuentes independientes (US-012), sin presentar datos sin confirmar como hechos.`,
          guia_editorial: `Verificar actualizaciones oficiales del expediente vinculado y señalar explícitamente qué aspectos siguen en seguimiento.`,
          fuentes_respaldo: backingSources.slice(0, 2),
          afirmaciones_factuales: [
            {
              texto: `Tema bajo seguimiento originado en ${primaryRef.mediaOutlet}: "${primaryRef.title.slice(0, 180)}".`,
              fuente_url: primaryRef.canonicalUrl!,
            },
          ],
        }
      : {
          tipo: "seguimiento",
          titulo: `Pauta de seguimiento a expedientes abiertos en ${def.label}`,
          etiqueta_origen: "sugerencia_editorial",
          es_noticia_nueva: false,
          justificacion: `Sin notas calificadas hoy en ${def.label}; se sugiere retomar un expediente histórico abierto del archivo editorial y verificar si existen actualizaciones oficiales.`,
          guia_editorial:
            "Seleccionar un expediente previo del módulo de Expedientes editoriales (US-007) y confirmar su estado actual en fuente oficial antes de incluirlo.",
          fuentes_respaldo: [],
          afirmaciones_factuales: [],
        },

    // 3. SERVICIO PÚBLICO
    {
      tipo: "servicio_publico",
      titulo: `Cápsula de servicio público y utilidad ciudadana para ${def.label}`,
      etiqueta_origen: "sugerencia_editorial",
      es_noticia_nueva: false,
      justificacion: `Sustituir el espacio vacío de ${def.label} por una cápsula breve de orientación ciudadana sin inventar noticias coyunturales.`,
      guia_editorial: def.publicServicePromptHint,
      fuentes_respaldo: [],
      afirmaciones_factuales: [],
    },
  ];

  const durationProposal = buildDurationReductionProposal({
    sectionKey: params.sectionKey,
    policy,
    peerSections: params.peerSections ?? [],
  });

  return SectionCoverageAssessmentSchema.parse({
    section_key: params.sectionKey,
    section_label: def.label,
    coverage_status: "cobertura_insuficiente",
    triggered: true,
    qualified_news_count: qualified.length,
    weak_news_count: weak.length,
    total_candidates_count: params.candidates.length,
    coverage_reason: reasonParts.join(" "),
    alternatives,
    duration_reduction_proposal: durationProposal,
    approval_gate: "awaiting_approval",
    no_filler_guarantee: true,
  });
}

/**
 * Validación posterior obligatoria anti-relleno: verifica que ninguna salida (determinista o LLM)
 * genere una noticia nueva ni introduzca afirmaciones factuales sin fuente asociada.
 */
export function validateNoFillerOutput(
  candidate: unknown,
): { ok: true; data: SectionCoverageAssessment } | { ok: false; error: string } {
  const parsed = SectionCoverageAssessmentSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      error:
        parsed.error.issues[0]?.message ??
        "La propuesta violó las reglas anti-relleno de US-013.",
    };
  }
  return { ok: true, data: parsed.data };
}

export const DEFAULT_EDITION_TARGET_DURATION_SEC = 900 as const;
export const FLEX_SEGMENT_MIN_DURATION_SEC = 45 as const;
export const FLEX_SEGMENT_MAX_DURATION_SEC = 120 as const;

export interface RundownTimeSegmentInput {
  sectionKey: string;
  sectionLabel?: string;
  coverageStatus: SectionCoverageStatus;
  qualifiedNewsCount: number;
  avgPriority: number;
  currentDurationSec?: number;
}

export interface RedistributeRundownOptions {
  targetTotalSec?: number;
  minDurationSec?: number;
  maxDurationSec?: number;
  reductionRatio?: number;
}

export interface RedistributedSegmentAllocation {
  sectionKey: string;
  sectionLabel: string;
  coverageStatus: SectionCoverageStatus;
  originalSec: number;
  allocatedSec: number;
  deltaSec: number;
  minSec: number;
  maxSec: number;
  reason: string;
}

export interface RundownRedistributionResult {
  targetTotalSec: number;
  totalAllocatedSec: number;
  unallocatedSec: number;
  targetReached: boolean;
  segmentCount: number;
  minDurationSec: number;
  maxDurationSec: number;
  noFillerGuarantee: true;
  segments: RedistributedSegmentAllocation[];
}

/**
 * Redistribuye automáticamente las duraciones entre los segmentos de la escaleta
 * dentro del rango flexible (45s–120s por defecto) buscando cuadrar el objetivo de
 * la edición (900s por defecto) sin crear relleno en secciones con cobertura insuficiente.
 */
export function redistributeRundownDurations(
  segments: readonly RundownTimeSegmentInput[],
  options?: RedistributeRundownOptions,
): RundownRedistributionResult {
  const targetTotalSec = Math.max(
    1,
    Math.round(options?.targetTotalSec ?? DEFAULT_EDITION_TARGET_DURATION_SEC),
  );
  const minDurationSec = Math.max(
    1,
    Math.round(options?.minDurationSec ?? FLEX_SEGMENT_MIN_DURATION_SEC),
  );
  const maxDurationSec = Math.max(
    minDurationSec,
    Math.round(options?.maxDurationSec ?? FLEX_SEGMENT_MAX_DURATION_SEC),
  );
  const reductionRatio = Math.min(
    0.9,
    Math.max(0.1, options?.reductionRatio ?? DEFAULT_SECTION_COVERAGE_POLICY.reductionRatio),
  );

  if (segments.length === 0) {
    return {
      targetTotalSec,
      totalAllocatedSec: 0,
      unallocatedSec: targetTotalSec,
      targetReached: false,
      segmentCount: 0,
      minDurationSec,
      maxDurationSec,
      noFillerGuarantee: true,
      segments: [],
    };
  }

  const clampFlex = (sec: number) =>
    Math.max(minDurationSec, Math.min(maxDurationSec, Math.round(sec)));

  const working = segments.map((seg, idx) => {
    const label =
      seg.sectionLabel ??
      RUNDOWN_SECTION_MAP[seg.sectionKey as RundownSectionKey]?.label ??
      seg.sectionKey;
    const originalSec = clampFlex(seg.currentDurationSec ?? maxDurationSec);
    const isInsufficient =
      seg.coverageStatus === "cobertura_insuficiente" || seg.qualifiedNewsCount <= 0;
    const weight = Math.max(
      1,
      seg.avgPriority * 0.7 + seg.qualifiedNewsCount * 10,
    );

    let allocatedSec = originalSec;
    if (isInsufficient) {
      allocatedSec =
        seg.qualifiedNewsCount <= 0
          ? minDurationSec
          : clampFlex(Math.round(originalSec * (1 - reductionRatio)));
    }

    return {
      idx,
      sectionKey: seg.sectionKey,
      sectionLabel: label,
      coverageStatus: seg.coverageStatus,
      qualifiedNewsCount: seg.qualifiedNewsCount,
      avgPriority: seg.avgPriority,
      originalSec,
      allocatedSec,
      isInsufficient,
      weight,
    };
  });

  const insufficientSum = working
    .filter((w) => w.isInsufficient)
    .reduce((sum, w) => sum + w.allocatedSec, 0);
  const sufficient = working.filter((w) => !w.isInsufficient);

  if (sufficient.length > 0) {
    const remainingTarget = Math.max(0, targetTotalSec - insufficientSum);
    const minPossible = sufficient.length * minDurationSec;
    const maxPossible = sufficient.length * maxDurationSec;
    const clampedTarget = Math.max(
      minPossible,
      Math.min(maxPossible, remainingTarget),
    );

    // Inicializar en minDurationSec y repartir por water-filling ponderado dentro de [min, max]
    for (const w of sufficient) {
      w.allocatedSec = minDurationSec;
    }

    let pool = clampedTarget - minPossible;
    let active = [...sufficient];

    while (pool > 0 && active.length > 0) {
      const weightSum = active.reduce((s, w) => s + w.weight, 0);
      let distributedThisRound = 0;
      const nextActive: typeof active = [];

      for (const w of active) {
        const headroom = maxDurationSec - w.allocatedSec;
        if (headroom <= 0) continue;
        const share = Math.floor((pool * w.weight) / weightSum);
        const add = Math.min(headroom, share);
        w.allocatedSec += add;
        distributedThisRound += add;
        if (w.allocatedSec < maxDurationSec) {
          nextActive.push(w);
        }
      }

      pool -= distributedThisRound;
      if (distributedThisRound === 0) {
        // Repartir el remanente entero (1s por iteración) por prioridad y noticias calificadas
        const ordered = [...nextActive].sort(
          (a, b) =>
            b.avgPriority - a.avgPriority ||
            b.qualifiedNewsCount - a.qualifiedNewsCount ||
            a.idx - b.idx,
        );
        for (const w of ordered) {
          if (pool <= 0) break;
          if (w.allocatedSec < maxDurationSec) {
            w.allocatedSec += 1;
            pool -= 1;
          }
        }
        break;
      }
      active = nextActive;
    }
  }

  const totalAllocatedSec = working.reduce((sum, w) => sum + w.allocatedSec, 0);
  const unallocatedSec = Math.max(0, targetTotalSec - totalAllocatedSec);

  return {
    targetTotalSec,
    totalAllocatedSec,
    unallocatedSec,
    targetReached: totalAllocatedSec === targetTotalSec,
    segmentCount: working.length,
    minDurationSec,
    maxDurationSec,
    noFillerGuarantee: true,
    segments: working.map((w) => {
      const deltaSec = w.allocatedSec - w.originalSec;
      const reason = w.isInsufficient
        ? `Cobertura insuficiente (${w.qualifiedNewsCount} calificadas): se reduce a ${w.allocatedSec}s sin crear relleno.`
        : deltaSec > 0
          ? `Sección suficiente (${w.qualifiedNewsCount} calificadas, prioridad ${w.avgPriority.toFixed(1)}): absorbe +${deltaSec}s dentro del rango ${minDurationSec}s–${maxDurationSec}s.`
          : deltaSec < 0
            ? `Ajuste proporcional (-${Math.abs(deltaSec)}s) dentro del rango ${minDurationSec}s–${maxDurationSec}s.`
            : `Duración equilibrada en ${w.allocatedSec}s dentro del rango ${minDurationSec}s–${maxDurationSec}s.`;

      return {
        sectionKey: w.sectionKey,
        sectionLabel: w.sectionLabel,
        coverageStatus: w.coverageStatus,
        originalSec: w.originalSec,
        allocatedSec: w.allocatedSec,
        deltaSec,
        minSec: minDurationSec,
        maxSec: maxDurationSec,
        reason,
      };
    }),
  };
}
