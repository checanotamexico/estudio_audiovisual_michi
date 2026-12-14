import { z } from "zod";
import { NOT_AVAILABLE_VALUE } from "@/lib/news/schema";

export const VERIFICATION_PROMPT_VERSION = "us012-verify-v1.0.0" as const;
export const VERIFICATION_ENGINE_VERSION = "verifier-v1.0.0" as const;

export const VERIFICATION_REPORT_STATUSES = [
  "verificado",
  "con_inconsistencias",
  "verificacion_insuficiente",
] as const;
export type VerificationReportStatus = (typeof VERIFICATION_REPORT_STATUSES)[number];

export const VERIFIED_CLAIM_CLASSIFICATIONS = [
  "hecho",
  "declaracion",
  "version",
  "opinion",
] as const;
export type VerifiedClaimClassification = (typeof VERIFIED_CLAIM_CLASSIFICATIONS)[number];

export const INCONSISTENCY_FIELDS = [
  "fecha",
  "cifra",
  "nombre",
  "atribucion",
  "lugar",
  "hecho",
] as const;
export type InconsistencyField = (typeof INCONSISTENCY_FIELDS)[number];

export const INCONSISTENCY_SEVERITIES = ["alta", "media", "baja"] as const;
export type InconsistencySeverity = (typeof INCONSISTENCY_SEVERITIES)[number];

export const VERIFICATION_TRIGGER_MODES = ["threshold", "manual"] as const;
export type VerificationTriggerMode = (typeof VERIFICATION_TRIGGER_MODES)[number];

export const DEFAULT_VERIFICATION_POLICY = {
  minCompositePriority: 65,
  minSocialImpact: 70,
  minIndependentSources: 2,
  requireUrlResolution: true,
} as const;

const httpUrlSchema = z
  .string()
  .trim()
  .min(1, "La URL de la fuente es obligatoria.")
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

const isoTimestampSchema = z
  .string()
  .trim()
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "Debe ser una fecha/hora ISO-8601 válida.",
  });

const isoOrUnavailableSchema = z.union([
  z.literal(NOT_AVAILABLE_VALUE),
  isoTimestampSchema,
]);

export const VerifiedSourceConsultedSchema = z.object({
  source_id: z.string().uuid().nullable().optional().default(null),
  medio: z.string().trim().min(2).max(180),
  dominio: z.string().trim().min(2).max(180),
  url: httpUrlSchema,
  fecha_publicacion: isoOrUnavailableSchema,
  hora_consulta: isoTimestampSchema,
  link_valido: z.boolean(),
  http_status: z.number().int().min(100).max(599).nullable().optional().default(null),
  extracto: z.string().trim().min(4).max(1200),
  reliability_tier: z
    .enum(["high", "standard", "requires_corroboration"])
    .optional()
    .default("standard"),
});
export type VerifiedSourceConsulted = z.infer<typeof VerifiedSourceConsultedSchema>;

export const VerifiedClaimEntrySchema = z.object({
  claim_id: z.string().trim().min(1).max(80),
  texto: z.string().trim().min(5).max(600),
  clasificacion: z.enum(VERIFIED_CLAIM_CLASSIFICATIONS),
  atribucion: z.string().trim().min(1).max(200),
  estado: z.enum(["corroborada", "en_conflicto", "sin_confirmar"]),
  // Criterio 4: ninguna afirmación puede quedar huérfana sin fuente verificada.
  fuentes_urls: z
    .array(httpUrlSchema)
    .min(1, "Cada afirmación debe vincularse al menos a una fuente consultada."),
});
export type VerifiedClaimEntry = z.infer<typeof VerifiedClaimEntrySchema>;

export const DetectedInconsistencySchema = z.object({
  campo: z.enum(INCONSISTENCY_FIELDS),
  valores_en_conflicto: z
    .array(z.string().trim().min(1).max(240))
    .min(2, "Una inconsistencia debe listar al menos dos valores en conflicto."),
  severidad: z.enum(INCONSISTENCY_SEVERITIES),
  descripcion: z.string().trim().min(8).max(600),
  fuentes_urls: z.array(httpUrlSchema).min(2),
});
export type DetectedInconsistency = z.infer<typeof DetectedInconsistencySchema>;

/**
 * Contrato JSON estricto `ReporteVerificacion` exigido por US-012.
 * Aplica guardrails anti-alucinación:
 * 1. Toda URL citada en claims o inconsistencias debe existir en `fuentes_consultadas` y haber resuelto (`link_valido = true`).
 * 2. Si `fuentes_independientes_validas < minimo_fuentes_requeridas`, el estado debe ser `verificacion_insuficiente` con motivo explícito.
 * 3. Si existen inconsistencias detectadas, el estado no puede ser `verificado`.
 */
export const ReporteVerificacionSchema = z
  .object({
    prompt_version: z.string().trim().min(1),
    engine_version: z.string().trim().min(1),
    estado_verificacion: z.enum(VERIFICATION_REPORT_STATUSES),
    minimo_fuentes_requeridas: z.number().int().min(2).max(10),
    fuentes_independientes_validas: z.number().int().min(0),
    fuentes_consultadas: z.array(VerifiedSourceConsultedSchema),
    claims: z.array(VerifiedClaimEntrySchema),
    inconsistencias: z.array(DetectedInconsistencySchema),
    resumen: z.string().trim().min(10).max(1600),
    motivo_insuficiencia: z.string().trim().max(600).nullable(),
    generado_en: isoTimestampSchema,
  })
  .superRefine((report, ctx) => {
    const validUrls = new Set(
      report.fuentes_consultadas
        .filter((s) => s.link_valido)
        .map((s) => normalizeComparisonUrl(s.url)),
    );

    // Guardrail anti-alucinación: toda cita en claims debe resolver a una URL consultada válida
    report.claims.forEach((claim, idx) => {
      for (const url of claim.fuentes_urls) {
        if (!validUrls.has(normalizeComparisonUrl(url))) {
          ctx.addIssue({
            code: "custom",
            path: ["claims", idx, "fuentes_urls"],
            message: `La URL citada '${url}' no corresponde a una fuente consultada con enlace válido.`,
          });
        }
      }
    });

    // Guardrail anti-alucinación: toda cita en inconsistencias debe existir y ser válida
    report.inconsistencias.forEach((inc, idx) => {
      for (const url of inc.fuentes_urls) {
        if (!validUrls.has(normalizeComparisonUrl(url))) {
          ctx.addIssue({
            code: "custom",
            path: ["inconsistencias", idx, "fuentes_urls"],
            message: `La URL '${url}' citada en inconsistencia no resolvió como fuente consultada válida.`,
          });
        }
      }
    });

    // Guardrail fuentes independientes insuficientes
    if (report.fuentes_independientes_validas < report.minimo_fuentes_requeridas) {
      if (report.estado_verificacion !== "verificacion_insuficiente") {
        ctx.addIssue({
          code: "custom",
          path: ["estado_verificacion"],
          message:
            "Con menos fuentes independientes que el mínimo requerido, el estado debe ser 'verificacion_insuficiente'.",
        });
      }
      if (!report.motivo_insuficiencia || report.motivo_insuficiencia.trim().length < 8) {
        ctx.addIssue({
          code: "custom",
          path: ["motivo_insuficiencia"],
          message:
            "Debe explicarse explícitamente por qué la verificación es insuficiente.",
        });
      }
    }

    // Si hay inconsistencias abiertas, no puede marcarse como 'verificado'
    if (
      report.inconsistencias.length > 0 &&
      report.estado_verificacion === "verificado"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["estado_verificacion"],
        message:
          "No se puede marcar 'verificado' cuando existen inconsistencias detectadas.",
      });
    }
  });

export type ReporteVerificacion = z.infer<typeof ReporteVerificacionSchema>;

export const candidateSourceInputSchema = z.object({
  sourceId: z.string().uuid().nullable().optional().default(null),
  medio: z.string().trim().min(2, "Nombre de medio obligatorio.").max(180),
  url: httpUrlSchema,
  fechaPublicacion: isoOrUnavailableSchema.optional().default(NOT_AVAILABLE_VALUE),
  extracto: z.string().trim().min(8, "El extracto de contraste es obligatorio.").max(1200),
  authorOrEntity: z.string().trim().max(180).nullable().optional().default(null),
  reliabilityTier: z
    .enum(["high", "standard", "requires_corroboration"])
    .optional()
    .default("standard"),
});
export type CandidateSourceInput = z.input<typeof candidateSourceInputSchema>;

export const runDossierVerificationRequestSchema = z.object({
  triggerMode: z.enum(VERIFICATION_TRIGGER_MODES).default("manual"),
  additionalSources: z.array(candidateSourceInputSchema).max(12).optional().default([]),
  skipLiveLinkCheck: z.boolean().optional().default(false),
  useLlm: z.boolean().optional().default(false),
});
export type RunDossierVerificationRequestInput = z.input<
  typeof runDossierVerificationRequestSchema
>;

export const updateVerificationPolicySchema = z.object({
  minCompositePriority: z.coerce.number().min(0).max(100),
  minSocialImpact: z.coerce.number().int().min(0).max(100),
  minIndependentSources: z.coerce.number().int().min(2).max(10),
  requireUrlResolution: z.boolean().default(true),
  changeReason: z
    .string()
    .trim()
    .min(8, "Documenta el motivo del cambio de umbral (mínimo 8 caracteres).")
    .max(500),
});
export type UpdateVerificationPolicyInput = z.infer<
  typeof updateVerificationPolicySchema
>;

export interface VerificationPolicyRecord {
  id: string;
  versionNumber: number;
  isActive: boolean;
  minCompositePriority: number;
  minSocialImpact: number;
  minIndependentSources: number;
  requireUrlResolution: boolean;
  changeReason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface DossierVerificationReportRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  reportVersion: number;
  parentReportId: string | null;
  triggerMode: VerificationTriggerMode;
  policyId: string;
  policyVersion: number;
  newsContentSha256: string;
  verificationStatus: VerificationReportStatus;
  independentSourcesCount: number;
  minimumSourcesRequired: number;
  sourcesConsulted: VerifiedSourceConsulted[];
  claimsReport: VerifiedClaimEntry[];
  inconsistencies: DetectedInconsistency[];
  summary: string;
  insufficientReason: string | null;
  providerConfigId: string | null;
  providerCode: string;
  modelName: string;
  costUsd: number;
  generatedByActorType: "admin" | "worker" | "ai";
  generatedByAdminId: string | null;
  generatedByJobId: string | null;
  generatedByLabel: string;
  createdAt: string;
}

export interface SourceLinkCheckResult {
  valid: boolean;
  httpStatus: number | null;
  finalUrl?: string;
  error?: string;
}

export type SourceLinkChecker = (url: string) => Promise<SourceLinkCheckResult>;

export function normalizeComparisonUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = "";
    const host = parsed.hostname.toLowerCase().replace(/^(www|m|amp)\./, "");
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${host}${pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function extractIndependentDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^(www|m|amp|news|noticias)\./, "");
    const parts = host.split(".");
    if (parts.length >= 3 && (parts[parts.length - 2] === "gob" || parts[parts.length - 2] === "com" || parts[parts.length - 2] === "org")) {
      return parts.slice(-3).join(".");
    }
    return parts.slice(-2).join(".");
  } catch {
    return "dominio-invalido";
  }
}

export function normalizeOutletIdentity(medio: string): string {
  return medio
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Determina si una noticia supera el umbral configurable para disparar verificación automática.
 */
export function shouldTriggerVerificationByThreshold(
  params: {
    compositePriority: number | null;
    socialImpactScore: number | null;
  },
  policy: Pick<
    VerificationPolicyRecord,
    "minCompositePriority" | "minSocialImpact"
  > = DEFAULT_VERIFICATION_POLICY,
): { triggered: boolean; reason: string } {
  const priority = params.compositePriority ?? 0;
  const socialImpact = params.socialImpactScore ?? 0;

  if (priority >= policy.minCompositePriority) {
    return {
      triggered: true,
      reason: `Prioridad compuesta (${priority.toFixed(1)}) >= umbral (${policy.minCompositePriority}).`,
    };
  }
  if (socialImpact >= policy.minSocialImpact) {
    return {
      triggered: true,
      reason: `Impacto social (${socialImpact}) >= umbral (${policy.minSocialImpact}).`,
    };
  }
  return {
    triggered: false,
    reason: `Prioridad (${priority.toFixed(1)}) e impacto social (${socialImpact}) por debajo de los umbrales (${policy.minCompositePriority} / ${policy.minSocialImpact}).`,
  };
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

const OPINION_MARKERS = [
  /\bopinion\b/,
  /\bcolumna\b/,
  /\beditorial\s*:/,
  /\ba mi juicio\b/,
  /\bconsidero que\b/,
  /\bes lamentable\b/,
  /\bdeberia[n]?\b/,
];

const VERSION_MARKERS = [
  /\btrascendio\b/,
  /\bpresuntamente\b/,
  /\bsupuestamente\b/,
  /\bsegun versiones\b/,
  /\bextraoficial\b/,
  /\bfuentes cercanas\b/,
  /\bsin confirmar\b/,
  /\bse rumora\b/,
  /\bhabria[n]?\b/,
];

const DECLARACION_MARKERS = [
  /\bafirmo\b/,
  /\bdeclaro\b/,
  /\baseguro\b/,
  /\bsenalo\b/,
  /\bsostuvo\b/,
  /\badvirtio\b/,
  /\bprometio\b/,
  /\bexpreso\b/,
  /\bdesmintio\b/,
  /\brechazo\b/,
  /\bdijo\b/,
  /\ben conferencia\b/,
  /\ben entrevista\b/,
  /["“][^"”]{6,}["”]/,
];

export function classifyVerifiedText(text: string): VerifiedClaimClassification {
  const norm = normalizeText(text);
  if (OPINION_MARKERS.some((re) => re.test(norm))) return "opinion";
  if (VERSION_MARKERS.some((re) => re.test(norm))) return "version";
  if (DECLARACION_MARKERS.some((re) => re.test(norm))) return "declaracion";
  return "hecho";
}

interface ExtractedNumberFact {
  raw: string;
  value: number;
  unit: string;
}

const MONTHS_MAP: Record<string, string> = {
  enero: "01",
  febrero: "02",
  marzo: "03",
  abril: "04",
  mayo: "05",
  junio: "06",
  julio: "07",
  agosto: "08",
  septiembre: "09",
  setiembre: "09",
  octubre: "10",
  noviembre: "11",
  diciembre: "12",
};

function extractDates(text: string): Array<{ raw: string; normalized: string }> {
  const norm = normalizeText(text);
  const found: Array<{ raw: string; normalized: string }> = [];

  for (const match of norm.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
    found.push({
      raw: match[0],
      normalized: `${match[1]}-${match[2]}-${match[3]}`,
    });
  }

  for (const match of norm.matchAll(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+(20\d{2}))?\b/g,
  )) {
    const day = match[1].padStart(2, "0");
    const month = MONTHS_MAP[match[2]];
    const year = match[3] ?? "xxxx";
    found.push({
      raw: match[0],
      normalized: `${year}-${month}-${day}`,
    });
  }

  return found;
}

function extractUnitNumbers(text: string): ExtractedNumberFact[] {
  const norm = normalizeText(text);
  const results: ExtractedNumberFact[] = [];

  const unitRegex =
    /(?:\$\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(%|(?:por ciento|puntos base|millones|mil millones|pesos|dolares|personas|familias|usuarios|fallecidos|heridos|lesionados|detenidos|hectareas|kilometros|horas|dias|estaciones|rutas|municipios)\b)/g;

  for (const match of norm.matchAll(unitRegex)) {
    const numStr = match[1].replace(/,/g, "");
    const value = Number(numStr);
    if (!Number.isFinite(value)) continue;
    let unit = match[2];
    if (unit === "por ciento") unit = "%";
    if (unit === "lesionados") unit = "heridos";
    results.push({
      raw: match[0].trim(),
      value,
      unit,
    });
  }

  return results;
}

function extractAttributedEntities(text: string): string[] {
  const norm = normalizeText(text);
  const entities: string[] = [];
  const patterns: Array<[RegExp, string]> = [
    [/\b(banxico|banco de mexico)\b/, "Banxico"],
    [/\b(hacienda|shcp|secretaria de hacienda)\b/, "Secretaría de Hacienda"],
    [/\b(secretaria de salud|salud federal|ssa)\b/, "Secretaría de Salud"],
    [/\b(came|comision ambiental)\b/, "CAMe"],
    [/\b(cea queretaro|comision estatal de aguas)\b/, "CEA Querétaro"],
    [/\b(secretaria de economia|economia federal)\b/, "Secretaría de Economía"],
    [/\b(fiscalia|fgr)\b/, "Fiscalía"],
    [/\b(proteccion civil)\b/, "Protección Civil"],
    [/\b(secretaria de movilidad|semovi)\b/, "Secretaría de Movilidad"],
    [/\b(congreso|senado|camara de diputados)\b/, "Congreso"],
    [/\b(pemex)\b/, "Pemex"],
    [/\b(cfe)\b/, "CFE"],
  ];
  for (const [re, canonical] of patterns) {
    if (re.test(norm)) entities.push(canonical);
  }
  return entities;
}

function hasPolarityContradiction(textA: string, textB: string): boolean {
  const normA = normalizeText(textA);
  const normB = normalizeText(textB);
  const negationRe = /\b(desmintio|desmiente|nego|niega|falso|descarto|no habra|sin aumentos|no existe|rechazo que)\b/;
  const affirmationRe = /\b(confirmo|confirma|anuncio|aprobo|habra|aumento|implementara|entro en vigor|decreto)\b/;
  return (
    (negationRe.test(normA) && affirmationRe.test(normB)) ||
    (negationRe.test(normB) && affirmationRe.test(normA))
  );
}

/**
 * Compara una noticia contra fuentes independientes ya consultadas y validadas,
 * detectando inconsistencias de cifras, fechas, atribuciones y nombres con severidad.
 */
export function detectSourceInconsistencies(
  newsText: string,
  validSources: VerifiedSourceConsulted[],
): DetectedInconsistency[] {
  if (validSources.length < 2) return [];

  const inconsistencies: DetectedInconsistency[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (inc: DetectedInconsistency) => {
    const key = `${inc.campo}:${[...inc.valores_en_conflicto].sort().join("|")}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      inconsistencies.push(inc);
    }
  };

  // 1. Comparación de cifras con misma unidad entre fuentes independientes
  for (let i = 0; i < validSources.length; i++) {
    for (let j = i + 1; j < validSources.length; j++) {
      const a = validSources[i];
      const b = validSources[j];
      const numsA = extractUnitNumbers(a.extracto);
      const numsB = extractUnitNumbers(b.extracto);

      for (const na of numsA) {
        const sameUnitB = numsB.filter((nb) => nb.unit === na.unit);
        for (const nb of sameUnitB) {
          if (na.value !== nb.value) {
            const maxVal = Math.max(Math.abs(na.value), Math.abs(nb.value), 1);
            const relDiff = Math.abs(na.value - nb.value) / maxVal;
            const severidad: InconsistencySeverity =
              relDiff >= 0.25 ||
              na.unit === "fallecidos" ||
              na.unit === "heridos" ||
              na.unit === "millones" ||
              na.unit === "%"
                ? "alta"
                : relDiff >= 0.1
                  ? "media"
                  : "baja";

            pushUnique({
              campo: "cifra",
              valores_en_conflicto: [
                `${a.medio}: ${na.raw}`,
                `${b.medio}: ${nb.raw}`,
              ],
              severidad,
              descripcion: `Discrepancia numérica en '${na.unit}' entre ${a.medio} (${na.raw}) y ${b.medio} (${nb.raw}).`,
              fuentes_urls: [a.url, b.url],
            });
          }
        }
      }

      // 2. Comparación de fechas explícitas entre fuentes independientes
      const datesA = extractDates(a.extracto);
      const datesB = extractDates(b.extracto);
      if (datesA.length > 0 && datesB.length > 0) {
        const setA = new Set(datesA.map((d) => d.normalized));
        const setB = new Set(datesB.map((d) => d.normalized));
        const hasOverlap = [...setA].some((d) => setB.has(d));
        if (!hasOverlap) {
          const da = datesA[0];
          const db = datesB[0];
          const sameMonth =
            da.normalized.slice(5, 7) === db.normalized.slice(5, 7);
          const severidad: InconsistencySeverity = sameMonth ? "media" : "alta";
          pushUnique({
            campo: "fecha",
            valores_en_conflicto: [
              `${a.medio}: ${da.raw}`,
              `${b.medio}: ${db.raw}`,
            ],
            severidad,
            descripcion: `Fechas distintas reportadas entre ${a.medio} (${da.raw}) y ${b.medio} (${db.raw}).`,
            fuentes_urls: [a.url, b.url],
          });
        }
      }

      // 3. Contradicción directa de atribución o polaridad (confirmación vs desmentido)
      if (hasPolarityContradiction(a.extracto, b.extracto)) {
        const entitiesA = extractAttributedEntities(a.extracto);
        const entitiesB = extractAttributedEntities(b.extracto);
        const labelA = entitiesA[0] ?? a.medio;
        const labelB = entitiesB[0] ?? b.medio;

        pushUnique({
          campo: "atribucion",
          valores_en_conflicto: [
            `${a.medio} (${labelA}): "${a.extracto.slice(0, 110)}"`,
            `${b.medio} (${labelB}): "${b.extracto.slice(0, 110)}"`,
          ],
          severidad: "alta",
          descripcion: `Posturas o atribuciones contradictorias entre ${a.medio} y ${b.medio} respecto a la misma afirmación.`,
          fuentes_urls: [a.url, b.url],
        });
      }

      // 4. Discrepancia de entidad/nombre atribuido frente a la noticia base cuando una fuente corrige el sujeto
      const newsEntities = extractAttributedEntities(newsText);
      const entA = extractAttributedEntities(a.extracto);
      const entB = extractAttributedEntities(b.extracto);
      if (
        newsEntities.length > 0 &&
        entA.length > 0 &&
        entB.length > 0 &&
        entA[0] !== entB[0] &&
        !entA.some((e) => entB.includes(e))
      ) {
        pushUnique({
          campo: "nombre",
          valores_en_conflicto: [
            `${a.medio}: ${entA[0]}`,
            `${b.medio}: ${entB[0]}`,
          ],
          severidad: "media",
          descripcion: `Las fuentes atribuyen la acción a entidades distintas (${entA[0]} frente a ${entB[0]}).`,
          fuentes_urls: [a.url, b.url],
        });
      }
    }
  }

  return inconsistencies;
}

/**
 * Ejecuta el motor determinista de verificación de fuentes (US-012) produciendo
 * un `ReporteVerificacion` validado contra `ReporteVerificacionSchema`.
 */
export async function buildSourceVerificationReport(params: {
  newsTitle: string;
  newsSummary: string;
  candidateSources: CandidateSourceInput[];
  minIndependentSources?: number;
  requireUrlResolution?: boolean;
  linkChecker?: SourceLinkChecker;
  now?: Date;
}): Promise<ReporteVerificacion> {
  const now = params.now ?? new Date();
  const minRequired = Math.max(2, params.minIndependentSources ?? 2);
  const requireResolution = params.requireUrlResolution ?? true;

  // Deduplicar URLs candidatas por URL normalizada
  const dedupedCandidates: CandidateSourceInput[] = [];
  const seenUrls = new Set<string>();
  for (const raw of params.candidateSources) {
    const parsed = candidateSourceInputSchema.safeParse(raw);
    if (!parsed.success) continue;
    const normUrl = normalizeComparisonUrl(parsed.data.url);
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    dedupedCandidates.push(parsed.data);
  }

  // Validar cada enlace consultado (guardrail anti-alucinación)
  const sourcesConsulted: VerifiedSourceConsulted[] = [];
  for (const cand of dedupedCandidates) {
    const consultedAt = now.toISOString();
    const dominio = extractIndependentDomain(cand.url);
    let linkValid = true;
    let httpStatus: number | null = 200;

    if (requireResolution && params.linkChecker) {
      try {
        const check = await params.linkChecker(cand.url);
        linkValid = check.valid;
        httpStatus = check.httpStatus;
      } catch {
        linkValid = false;
        httpStatus = null;
      }
    }

    sourcesConsulted.push({
      source_id: cand.sourceId ?? null,
      medio: cand.medio,
      dominio,
      url: cand.url,
      fecha_publicacion: cand.fechaPublicacion ?? NOT_AVAILABLE_VALUE,
      hora_consulta: consultedAt,
      link_valido: linkValid,
      http_status: httpStatus,
      extracto: cand.extracto,
      reliability_tier: cand.reliabilityTier ?? "standard",
    });
  }

  // Determinar fuentes independientes válidas (agrupando por dominio + medio)
  const validSources = sourcesConsulted.filter((s) => s.link_valido);
  const independentSources: VerifiedSourceConsulted[] = [];
  const seenDomains = new Set<string>();
  const seenOutlets = new Set<string>();

  for (const src of validSources) {
    const outletKey = normalizeOutletIdentity(src.medio);
    if (seenDomains.has(src.dominio) || seenOutlets.has(outletKey)) {
      continue;
    }
    seenDomains.add(src.dominio);
    seenOutlets.add(outletKey);
    independentSources.push(src);
  }

  const independentCount = independentSources.length;
  const newsText = `${params.newsTitle}. ${params.newsSummary}`;

  // Detectar inconsistencias solo entre fuentes independientes válidas
  const inconsistencies = detectSourceInconsistencies(newsText, independentSources);

  // Construir claims SIEMPRE vinculadas a fuentes válidas consultadas (cero afirmaciones huérfanas)
  const claims: VerifiedClaimEntry[] = [];
  if (independentCount >= minRequired) {
    const baseClassification = classifyVerifiedText(newsText);
    const hasHighOrAnyConflict = inconsistencies.length > 0;
    claims.push({
      claim_id: "claim-principal",
      texto: params.newsTitle.trim().slice(0, 500),
      clasificacion: baseClassification,
      atribucion: independentSources.map((s) => s.medio).join(" · "),
      estado: hasHighOrAnyConflict ? "en_conflicto" : "corroborada",
      fuentes_urls: independentSources.map((s) => s.url),
    });

    independentSources.forEach((src, idx) => {
      const srcClass = classifyVerifiedText(src.extracto);
      const involvedInConflict = inconsistencies.some((inc) =>
        inc.fuentes_urls.includes(src.url),
      );
      claims.push({
        claim_id: `claim-fuente-${idx + 1}`,
        texto: src.extracto.trim().slice(0, 500),
        clasificacion: srcClass,
        atribucion: src.medio,
        estado: involvedInConflict ? "en_conflicto" : "corroborada",
        fuentes_urls: [src.url],
      });
    });
  } else if (independentCount === 1) {
    const sole = independentSources[0];
    claims.push({
      claim_id: "claim-unica-fuente",
      texto: sole.extracto.trim().slice(0, 500),
      clasificacion: classifyVerifiedText(sole.extracto),
      atribucion: sole.medio,
      estado: "sin_confirmar",
      fuentes_urls: [sole.url],
    });
  }
  // Si independentCount === 0: claims queda [] para garantizar cero afirmaciones huérfanas.

  let status: VerificationReportStatus;
  let insufficientReason: string | null = null;
  let summary: string;

  if (independentCount < minRequired) {
    status = "verificacion_insuficiente";
    const brokenCount = sourcesConsulted.length - validSources.length;
    insufficientReason =
      independentCount === 0
        ? brokenCount > 0
          ? `Se consultaron ${sourcesConsulted.length} enlace(s), pero ${brokenCount} no resolvieron con enlace válido; se requieren al menos ${minRequired} fuentes independientes. No se infiere veracidad.`
          : `No se localizaron fuentes independientes consultables (0/${minRequired}). No se infiere veracidad.`
        : `Solo se corroboró ${independentCount} fuente independiente válida (${independentSources[0].medio}) de las ${minRequired} requeridas. No se infiere veracidad.`;
    summary = `Verificación insuficiente para "${params.newsTitle.trim().slice(0, 140)}": ${insufficientReason}`;
  } else if (inconsistencies.length > 0) {
    status = "con_inconsistencias";
    const highCount = inconsistencies.filter((i) => i.severidad === "alta").length;
    const fieldsList = Array.from(new Set(inconsistencies.map((i) => i.campo))).join(", ");
    summary = `Contraste completado con ${independentCount} fuentes independientes (${independentSources.map((s) => s.medio).join(", ")}), pero se detectaron ${inconsistencies.length} inconsistencia(s) en [${fieldsList}] (${highCount} severidad alta). Requiere revisión humana; no se corrige automáticamente.`;
  } else {
    status = "verificado";
    summary = `Contraste completado con ${independentCount} fuentes independientes verificadas (${independentSources.map((s) => s.medio).join(", ")}) sin inconsistencias detectadas. Queda sujeto a decisión editorial humana (US-008).`;
  }

  return ReporteVerificacionSchema.parse({
    prompt_version: VERIFICATION_PROMPT_VERSION,
    engine_version: VERIFICATION_ENGINE_VERSION,
    estado_verificacion: status,
    minimo_fuentes_requeridas: minRequired,
    fuentes_independientes_validas: independentCount,
    fuentes_consultadas: sourcesConsulted,
    claims,
    inconsistencias: inconsistencies,
    resumen: summary,
    motivo_insuficiencia: insufficientReason,
    generado_en: now.toISOString(),
  });
}
