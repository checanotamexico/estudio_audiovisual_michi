import { computeCanonicalJsonSha256 } from "@/lib/crypto/hash";
import type { RundownSectionKey } from "@/lib/rundown/coverage";
import type {
  CanonicalCharacterSectionKey,
  OfficialCharacterCode,
  RundownSegmentTimelineItem,
  RundownTimelineResult,
  ScriptBlockV1,
  ScriptBodyV1,
  ScriptEvidenceReviewStatus,
  ScriptValidationIssue,
  ScriptValidationResult,
  ScriptVerificationStatus,
} from "@/lib/scripts/types";
import { scriptBodyV1Schema } from "@/lib/scripts/validation";

export interface CharacterSpecialtySpec {
  readonly code: OfficialCharacterCode;
  readonly name: string;
  readonly canonicalSectionKey: CanonicalCharacterSectionKey;
  readonly preferredCoverageSections: readonly RundownSectionKey[];
  readonly isOpenerCloser: boolean;
  readonly canPresentTragicNews: boolean;
}

export const OFFICIAL_CHARACTER_MATRIX: Record<
  OfficialCharacterCode,
  CharacterSpecialtySpec
> = {
  "CAT-01": {
    code: "CAT-01",
    name: "Gatalina Ríos",
    canonicalSectionKey: "conduccion_central",
    preferredCoverageSections: [
      "nacional",
      "queretaro",
      "cdmx_edomex",
      "economia",
      "internacional",
      "sociedad_servicios",
    ],
    isOpenerCloser: true,
    canPresentTragicNews: true,
  },
  "CAT-02": {
    code: "CAT-02",
    name: "Michi Reportero",
    canonicalSectionKey: "calle_vida_urbana",
    preferredCoverageSections: [
      "cdmx_edomex",
      "queretaro",
      "sociedad_servicios",
      "nacional",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
  "CAT-03": {
    code: "CAT-03",
    name: "Lic. Garras",
    canonicalSectionKey: "analisis_politico",
    preferredCoverageSections: [
      "nacional",
      "economia",
      "internacional",
      "cdmx_edomex",
      "queretaro",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
  "CAT-04": {
    code: "CAT-04",
    name: "Michelle Michi",
    canonicalSectionKey: "espectaculos_tendencias",
    preferredCoverageSections: [
      "cdmx_edomex",
      "sociedad_servicios",
      "internacional",
      "nacional",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
  "CAT-05": {
    code: "CAT-05",
    name: "Don Ronroneo",
    canonicalSectionKey: "costumbres_vida_local",
    preferredCoverageSections: [
      "queretaro",
      "sociedad_servicios",
      "cdmx_edomex",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
  "CAT-06": {
    code: "CAT-06",
    name: "La Checadora",
    canonicalSectionKey: "verificacion_neta_o_fake",
    preferredCoverageSections: [
      "nacional",
      "queretaro",
      "cdmx_edomex",
      "economia",
      "internacional",
      "sociedad_servicios",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
  "CAT-07": {
    code: "CAT-07",
    name: "Madame Miaurora",
    canonicalSectionKey: "clima_horoscopo",
    preferredCoverageSections: [
      "sociedad_servicios",
      "cdmx_edomex",
      "queretaro",
      "nacional",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
  "CAT-08": {
    code: "CAT-08",
    name: "Mimoso",
    canonicalSectionKey: "deportes",
    preferredCoverageSections: [
      "nacional",
      "cdmx_edomex",
      "queretaro",
      "internacional",
    ],
    isOpenerCloser: false,
    canPresentTragicNews: false,
  },
};

export function isCharacterPreferredForCoverageSection(
  characterCode: OfficialCharacterCode,
  coverageSectionKey: RundownSectionKey | null,
): boolean {
  if (!coverageSectionKey) return true;
  return OFFICIAL_CHARACTER_MATRIX[
    characterCode
  ].preferredCoverageSections.includes(coverageSectionKey);
}

/**
 * Estima duración de locución (145 ppm) para un bloque de texto.
 */
export function estimateBlockSpeechSec(text: string): number {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
  if (words === 0) return 0;
  return Math.max(1, Math.ceil((words / 145) * 60));
}

/**
 * Estima duración total de locución de un segmento: 145 ppm + 0.8 s por cambio de bloque.
 */
export function estimateSegmentSpeechDurationSec(
  blocks: readonly Pick<ScriptBlockV1, "text">[],
): number {
  if (blocks.length === 0) return 0;
  const wordSeconds = blocks.reduce((acc, b) => {
    const words = b.text
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 0).length;
    return acc + (words / 145) * 60;
  }, 0);
  const transitionOverhead = Math.max(0, blocks.length - 1) * 0.8;
  return Math.ceil(wordSeconds + transitionOverhead);
}

/**
 * Calcula tiempos acumulados deterministas del rundown (POS-20-01 / DUR-20-01..07).
 */
export function computeCumulativeTimeline(
  segments: readonly {
    id: string;
    position: number;
    slotRole: "opening" | "section" | "closing";
    targetDurationSec: number;
  }[],
  targetDurationSec = 900,
): RundownTimelineResult {
  const sorted = [...segments].sort((a, b) => a.position - b.position);
  let cursor = 0;
  let hasGaps = false;
  let hasOverlaps = false;
  const items: RundownSegmentTimelineItem[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const seg = sorted[i];
    const expectedPos = i + 1;
    if (seg.position !== expectedPos) {
      if (i > 0 && seg.position === sorted[i - 1].position) {
        hasOverlaps = true;
      } else {
        hasGaps = true;
      }
    }
    const startSec = cursor;
    const endSec = startSec + seg.targetDurationSec;
    cursor = endSec;
    items.push({
      rundownSegmentId: seg.id,
      position: seg.position,
      slotRole: seg.slotRole,
      targetDurationSec: seg.targetDurationSec,
      startSec,
      endSec,
    });
  }

  const totalDurationSec = cursor;
  const deltaSec = totalDurationSec - targetDurationSec;
  const isExactTargetDuration = totalDurationSec === targetDurationSec;
  const hasOpeningAt1 = items.length > 0 && items[0].slotRole === "opening" && items[0].position === 1;
  const hasClosingAtN =
    items.length >= 2 &&
    items[items.length - 1].slotRole === "closing" &&
    items[items.length - 1].position === items.length;

  return {
    items,
    totalDurationSec,
    targetDurationSec,
    deltaSec,
    hasGaps,
    hasOverlaps,
    isExactTargetDuration,
    isApprovalReady:
      items.length >= 2 &&
      !hasGaps &&
      !hasOverlaps &&
      isExactTargetDuration &&
      hasOpeningAt1 &&
      hasClosingAtN,
  };
}

/**
 * Fingerprint estructural del rundown (4.4 / HASH-20-03 / REORD-20-06).
 */
export function computeRundownFingerprintSha256(input: {
  editionId: string;
  editionType: string;
  targetDurationSec: number;
  segments: readonly {
    id: string;
    position: number;
    slotRole: string;
    sectionKey: string;
    coverageSectionKey: string | null;
    coverageMode: string;
    characterVersionId: string;
    cameoCharacterVersionId: string | null;
    newsItemId: string | null;
    targetDurationSec: number;
  }[];
}): string {
  const ordered = [...input.segments]
    .sort((a, b) => a.position - b.position)
    .map((s) => ({
      id: s.id,
      position: s.position,
      slotRole: s.slotRole,
      sectionKey: s.sectionKey,
      coverageSectionKey: s.coverageSectionKey,
      coverageMode: s.coverageMode,
      characterVersionId: s.characterVersionId,
      cameoCharacterVersionId: s.cameoCharacterVersionId,
      newsItemId: s.newsItemId,
      targetDurationSec: s.targetDurationSec,
    }));

  return computeCanonicalJsonSha256({
    kind: "rundown-fingerprint-v1",
    editionId: input.editionId,
    editionType: input.editionType,
    targetDurationSec: input.targetDurationSec,
    segments: ordered,
  });
}

/**
 * Fingerprint del estado editorial vivo (4.4 / HASH-20-08).
 * Cambia si varía is_tragic, versión del expediente, verificación, DOC-06 o escenario,
 * aunque rundown_segments no haya cambiado.
 */
export function computeEditorialStateFingerprintSha256(input: {
  editionId: string;
  newsItems: readonly {
    newsItemId: string;
    isTragic: boolean;
    selectionGate: string;
    lifecycleStatus: string;
    dossierId: string | null;
    dossierVersionNumber: number | null;
    dossierVersionSha256: string | null;
    dossierEditorialStatus: string | null;
    verificationStatus: string | null;
    pendingCriticalUpdateIds: readonly string[];
    openCorrectionIds: readonly string[];
  }[];
  characterStates: readonly {
    characterVersionId: string;
    doc06ActiveCount: number;
    isProductionReady: boolean;
  }[];
  sceneryStates: readonly {
    sceneryVersionId: string;
    specSha256: string;
    isApprovalActive: boolean;
  }[];
}): string {
  return computeCanonicalJsonSha256({
    kind: "editorial-state-fingerprint-v1",
    editionId: input.editionId,
    newsItems: [...input.newsItems]
      .sort((a, b) => a.newsItemId.localeCompare(b.newsItemId))
      .map((n) => ({
        ...n,
        pendingCriticalUpdateIds: [...n.pendingCriticalUpdateIds].sort(),
        openCorrectionIds: [...n.openCorrectionIds].sort(),
      })),
    characterStates: [...input.characterStates].sort((a, b) =>
      a.characterVersionId.localeCompare(b.characterVersionId),
    ),
    sceneryStates: [...input.sceneryStates].sort((a, b) =>
      a.sceneryVersionId.localeCompare(b.sceneryVersionId),
    ),
  });
}

const UNSOURCED_FACTUAL_PATTERNS: readonly RegExp[] = [
  // Porcentajes o montos monetarios concretos
  /\b\d+(?:[.,]\d+)?\s*(?:%|por\s+ciento|millones|mil\s+millones|mdp|pesos|d[oó]lares|usd|mxn)\b/i,
  // Fechas recientes concretas (ej. 14 de diciembre de 2026, 2025, 2026)
  /\b(?:202[4-9]|203\d)\b/,
  /\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/i,
  // Cifras con unidades cuantitativas concretas
  /\b\d{2,}(?:[.,]\d+)?\s+(?:personas|v[ií]ctimas|unidades|escuelas|hect[aá]reas|kil[oó]metros|casos|empleos|votos|toneladas)\b/i,
];

/**
 * Detecta datos concretos, cifras o fechas recientes sin respaldo de fuente (SEP-20-05 / MAT-20-05).
 */
export function detectUnsourcedFactualClaims(text: string): string[] {
  // Excluir códigos internos de emisión (ej. MN-2026-12-20) para evitar falsos positivos en transiciones institucionales.
  const sanitized = text.replace(/\b[A-Z]{2,6}-\d{4}-\d{2}-\d{2}(?:-[A-Z0-9]+)?\b/g, "");
  const hits: string[] = [];
  for (const pattern of UNSOURCED_FACTUAL_PATTERNS) {
    const match = sanitized.match(pattern);
    if (match) {
      hits.push(match[0]);
    }
  }
  return hits;
}

export interface DbSourceRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  sourceName: string;
  sourceUrl: string | null;
  excerpt: string;
}

export interface DbClaimRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  classification: "fact" | "statement" | "version" | "opinion" | "pending_verification";
  verificationStatus: "pending" | "supported" | "contradicted" | "unconfirmed";
}

export interface DbEvidenceRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  sourceId: string;
  claimId: string | null;
  reviewStatus: ScriptEvidenceReviewStatus;
}

export interface DbNewsValidationRecord {
  newsItemId: string;
  isTragic: boolean;
  selectionGate: string;
  selectionApprovalActive: boolean;
  lifecycleStatus: string;
  dossierId: string | null;
  dossierEditorialStatus: string | null;
  dossierCurrentVersionNumber: number | null;
  dossierCurrentVersionSha256: string | null;
  verificationStatus: ScriptVerificationStatus | null;
  pendingCriticalUpdateProposalIds: string[];
  openCorrectionIds: string[];
}

export interface ScriptValidationDbContext {
  edition: {
    id: string;
    code: string;
    editionType: "daily_regular" | "festive_special" | "extraordinary_special";
    targetDurationSec: number;
  };
  rundownSegments: readonly {
    id: string;
    position: number;
    slotRole: "opening" | "section" | "closing";
    targetDurationSec: number;
    newsItemId: string | null;
    characterCode: OfficialCharacterCode;
    characterVersionId: string;
    cameoCharacterVersionId: string | null;
    coverageMode: string;
    coverageSectionKey: RundownSectionKey | null;
  }[];
  newsById: ReadonlyMap<string, DbNewsValidationRecord>;
  sourcesById: ReadonlyMap<string, DbSourceRecord>;
  claimsById: ReadonlyMap<string, DbClaimRecord>;
  evidencesById: ReadonlyMap<string, DbEvidenceRecord>;
  approvedCoverageProposalIds: ReadonlySet<string>;
}

/**
 * Validación integral de `ScriptBodyV1` contra reglas editoriales, de tiempos,
 * noticias trágicas, fuentes (`sources[].excerpt`), afirmaciones y evidencias reales de BD.
 */
export function validateScriptBodyAgainstContext(
  rawScriptBody: unknown,
  ctx: ScriptValidationDbContext,
): ScriptValidationResult {
  const errors: ScriptValidationIssue[] = [];
  const warnings: ScriptValidationIssue[] = [];

  const parsed = scriptBodyV1Schema.safeParse(rawScriptBody);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const msg = issue.message;
      const codeMatch = msg.match(/^([A-Z0-9_]+):/);
      const code = codeMatch ? codeMatch[1] : "VALIDATION_ERROR";
      errors.push({
        code,
        severity: "error",
        message: msg,
        httpStatus: 422,
      });
    }
    return { valid: false, errors, warnings };
  }

  const body: ScriptBodyV1 = parsed.data;
  const timeline = computeCumulativeTimeline(
    ctx.rundownSegments.map((s) => ({
      id: s.id,
      position: s.position,
      slotRole: s.slotRole,
      targetDurationSec: s.targetDurationSec,
    })),
    ctx.edition.targetDurationSec,
  );
  const timelineById = new Map(
    timeline.items.map((item) => [item.rundownSegmentId, item]),
  );
  const dbSegById = new Map(ctx.rundownSegments.map((s) => [s.id, s]));

  for (const seg of body.segments) {
    const dbSeg = dbSegById.get(seg.rundownSegmentId);
    const expectedTiming = timelineById.get(seg.rundownSegmentId);

    // 1. Validación exacta de tiempos (POS-20-05 / DUR-20-05 / DUR-20-06).
    if (expectedTiming) {
      if (
        seg.timing.startSec !== expectedTiming.startSec ||
        seg.timing.endSec !== expectedTiming.endSec ||
        seg.timing.segmentAudiovisualDurationSec !== expectedTiming.targetDurationSec
      ) {
        errors.push({
          code: "TIMING_MISMATCH",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `Los tiempos del segmento ${seg.position} (${seg.timing.startSec}-${seg.timing.endSec}s) no coinciden con la escaleta (${expectedTiming.startSec}-${expectedTiming.endSec}s).`,
          httpStatus: 422,
        });
      }
    }

    const computedSpeech = estimateSegmentSpeechDurationSec(seg.blocks);
    const effectiveSpeech = Math.max(computedSpeech, seg.timing.estimatedSpeechDurationSec);
    if (effectiveSpeech > seg.timing.segmentAudiovisualDurationSec) {
      errors.push({
        code: "SPEECH_EXCEEDS_SEGMENT_DURATION",
        severity: "error",
        segmentId: seg.rundownSegmentId,
        message: `La locución estimada (${effectiveSpeech} s) excede la duración del segmento (${seg.timing.segmentAudiovisualDurationSec} s).`,
        httpStatus: 422,
      });
    } else {
      const bufferSec = seg.timing.segmentAudiovisualDurationSec - effectiveSpeech;
      if (
        bufferSec / seg.timing.segmentAudiovisualDurationSec > 0.45 &&
        seg.productionNotes.visualCues.length === 0
      ) {
        warnings.push({
          code: "EXCESSIVE_VISUAL_BUFFER_WITHOUT_CUES",
          severity: "warning",
          segmentId: seg.rundownSegmentId,
          message: `El segmento ${seg.position} tiene un margen visual > 45% (${bufferSec} s) sin visualCues declaradas.`,
        });
      }
    }

    // 2. Preferencia de sección del personaje + override auditable (MAT-20-01/02/08).
    if (
      seg.slotRole === "section" &&
      !isCharacterPreferredForCoverageSection(seg.characterCode, seg.coverageSectionKey)
    ) {
      if (!seg.assignmentOverrideReason || seg.assignmentOverrideReason.trim().length === 0) {
        errors.push({
          code: "OVERRIDE_REASON_REQUIRED",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `La asignación de ${seg.characterCode} en sección ${seg.coverageSectionKey} requiere assignmentOverrideReason.`,
          httpStatus: 422,
        });
      } else {
        warnings.push({
          code: "CHARACTER_SECTION_OVERRIDE_RECORDED",
          severity: "warning",
          segmentId: seg.rundownSegmentId,
          message: `Override editorial registrado para ${seg.characterCode} en ${seg.coverageSectionKey}: ${seg.assignmentOverrideReason}.`,
        });
      }
    }

    // 3. Alternativas US-013 sin relleno (MAT-20-04/05).
    if (
      seg.slotRole === "section" &&
      (seg.coverageMode === "context" ||
        seg.coverageMode === "follow_up" ||
        seg.coverageMode === "public_service") &&
      seg.editorialRefs.newsItemId === null
    ) {
      if (
        !seg.editorialRefs.coverageProposalId ||
        !ctx.approvedCoverageProposalIds.has(seg.editorialRefs.coverageProposalId)
      ) {
        errors.push({
          code: "UNAPPROVED_COVERAGE_ALTERNATIVE",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `Un segmento alternativo (${seg.coverageMode}) sin noticia requiere una propuesta US-013 aprobada.`,
          httpStatus: 422,
        });
      }
    }

    // 4. Validación de noticia, trágica, expediente, verificación y actualizaciones (TRAG-20 / VER-20).
    const newsId = seg.editorialRefs.newsItemId ?? dbSeg?.newsItemId ?? null;
    const dbNews = newsId ? ctx.newsById.get(newsId) : undefined;

    if (dbNews) {
      if (dbNews.isTragic !== seg.editorialRefs.isTragic) {
        errors.push({
          code: "TRAGIC_FLAG_MISMATCH",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `isTragic en el guion (${seg.editorialRefs.isTragic}) no coincide con news_items.is_tragic (${dbNews.isTragic}) en BD.`,
          httpStatus: 422,
        });
      }

      if (dbNews.dossierEditorialStatus === "archived") {
        errors.push({
          code: "ARCHIVED_DOSSIER_NOT_ELIGIBLE",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `El expediente asociado a la noticia ${newsId} está archivado.`,
          httpStatus: 422,
        });
      }

      if (
        dbNews.dossierCurrentVersionNumber !== null &&
        seg.editorialRefs.dossierVersionNumber !== null &&
        (seg.editorialRefs.dossierVersionNumber !== dbNews.dossierCurrentVersionNumber ||
          (dbNews.dossierCurrentVersionSha256 !== null &&
            seg.editorialRefs.dossierVersionSha256 !== dbNews.dossierCurrentVersionSha256))
      ) {
        errors.push({
          code: "STALE_DOSSIER_VERSION",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `El segmento referencia expediente v${seg.editorialRefs.dossierVersionNumber}, pero la versión vigente es v${dbNews.dossierCurrentVersionNumber}.`,
          httpStatus: 409,
        });
      }

      if (dbNews.pendingCriticalUpdateProposalIds.length > 0) {
        errors.push({
          code: "PENDING_CRITICAL_UPDATE_PROPOSAL",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `Existen ${dbNews.pendingCriticalUpdateProposalIds.length} propuestas críticas/altas US-014 pendientes.`,
          httpStatus: 409,
        });
      }

      if (dbNews.openCorrectionIds.length > 0) {
        errors.push({
          code: "EVIDENCE_INVALIDATED_OR_CORRECTION_OPEN",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `Existen ${dbNews.openCorrectionIds.length} correcciones editoriales abiertas sobre la noticia ${newsId}.`,
          httpStatus: 409,
        });
      }
    }

    const effectiveTragic = dbNews ? dbNews.isTragic : seg.editorialRefs.isTragic;
    if (effectiveTragic) {
      if (seg.characterCode !== "CAT-01") {
        errors.push({
          code: "TRAGIC_NEWS_REQUIRES_CAT01",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: "Las noticias trágicas solo pueden ser presentadas por Gatalina Ríos (CAT-01).",
          httpStatus: 422,
        });
      }
      if (seg.cameoCharacterVersionId !== null) {
        errors.push({
          code: "TRAGIC_NEWS_FORBIDS_CAMEO",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: "Las noticias trágicas no admiten personajes cameo.",
          httpStatus: 422,
        });
      }
      if (seg.toneDirective !== "serious_sober" || !seg.forbiddenHumor) {
        errors.push({
          code: "INVALID_TRAGIC_TONE_DIRECTIVE",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message:
            "Toda noticia trágica exige toneDirective = 'serious_sober' y forbiddenHumor = true.",
          httpStatus: 422,
        });
      }
    }

    // 5. Validar fuentes del segmento contra editorial_dossier_sources en BD (F-01 / H-18 / SRC-20-01..04).
    const segSourcesById = new Map(seg.sources.map((s) => [s.sourceId, s]));
    const expectedDossierId = dbNews?.dossierId ?? seg.editorialRefs.dossierId;

    for (const src of seg.sources) {
      const dbSrc = ctx.sourcesById.get(src.sourceId);
      if (!dbSrc) {
        errors.push({
          code: "UNKNOWN_SOURCE_REFERENCE",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `La fuente ${src.sourceId} no existe en editorial_dossier_sources.`,
          httpStatus: 422,
        });
        continue;
      }

      if (expectedDossierId && dbSrc.dossierId !== expectedDossierId) {
        errors.push({
          code: "CROSS_DOSSIER_SOURCE_MISMATCH",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `La fuente ${src.sourceId} pertenece a otro expediente (${dbSrc.dossierId}).`,
          httpStatus: 422,
        });
      }

      // F-01 / SRC-20-04: igualdad exacta de sourceUrl y excerpt contra BD.
      if (
        (src.sourceUrl ?? null) !== (dbSrc.sourceUrl ?? null) ||
        src.excerpt.trim() !== dbSrc.excerpt.trim()
      ) {
        errors.push({
          code: "SOURCE_EXCERPT_OR_URL_TAMPERED",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          message: `sourceUrl o excerpt de la fuente ${src.sourceId} no coincide exactamente con editorial_dossier_sources en BD.`,
          httpStatus: 422,
        });
      }
    }

    // 6. Validar bloques (fact / statement / context / opinion / transition / public_service).
    for (const block of seg.blocks) {
      if (effectiveTragic && block.blockKind === "opinion") {
        errors.push({
          code: "OPINION_FORBIDDEN_IN_TRAGIC_SEGMENT",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          blockId: block.blockId,
          message: "No se permiten bloques de tipo opinion en segmentos de noticias trágicas.",
          httpStatus: 422,
        });
      }

      // Verificar todas las fuentes referenciadas en el bloque existen en BD y pertenecen al expediente.
      for (const sId of block.sourceIds) {
        const dbSrc = ctx.sourcesById.get(sId);
        if (!dbSrc) {
          errors.push({
            code: "UNKNOWN_SOURCE_REFERENCE",
            severity: "error",
            segmentId: seg.rundownSegmentId,
            blockId: block.blockId,
            message: `sourceId ${sId} no existe en BD.`,
            httpStatus: 422,
          });
        } else if (expectedDossierId && dbSrc.dossierId !== expectedDossierId) {
          errors.push({
            code: "CROSS_DOSSIER_SOURCE_MISMATCH",
            severity: "error",
            segmentId: seg.rundownSegmentId,
            blockId: block.blockId,
            message: `sourceId ${sId} pertenece a otro expediente.`,
            httpStatus: 422,
          });
        }
      }

      // Verificar claims referenciados (VER-20-04 / SEP-20-08 / SRC-20-03).
      for (const cId of block.claimIds) {
        const dbClaim = ctx.claimsById.get(cId);
        if (!dbClaim || (expectedDossierId && dbClaim.dossierId !== expectedDossierId)) {
          errors.push({
            code: "CROSS_DOSSIER_CLAIM_OR_EVIDENCE_MISMATCH",
            severity: "error",
            segmentId: seg.rundownSegmentId,
            blockId: block.blockId,
            message: `claimId ${cId} no existe o pertenece a otro expediente.`,
            httpStatus: 422,
          });
          continue;
        }

        if (block.blockKind === "fact") {
          if (dbClaim.classification === "pending_verification") {
            errors.push({
              code: "PENDING_CLAIM_CANNOT_BE_FACT",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `La afirmación ${cId} está en pending_verification y jamás puede ser blockKind='fact'.`,
              httpStatus: 422,
            });
          }
          if (dbClaim.verificationStatus !== "supported") {
            errors.push({
              code: "UNSUPPORTED_CLAIM_IN_FACT_BLOCK",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `La afirmación ${cId} tiene verification_status='${dbClaim.verificationStatus}' y no puede usarse en un bloque fact.`,
              httpStatus: 422,
            });
          }
        } else if (
          dbClaim.classification === "pending_verification" &&
          (!block.verificationCaveat || !block.attribution)
        ) {
          errors.push({
            code: "MISSING_VERIFICATION_CAVEAT",
            severity: "error",
            segmentId: seg.rundownSegmentId,
            blockId: block.blockId,
            message: `La afirmación ${cId} en pending_verification exige attribution y verificationCaveat.`,
            httpStatus: 422,
          });
        }
      }

      // Verificar evidencias referenciadas (SRC-20-03 / SRC-20-06 / SRC-20-08 / VER-20-09).
      for (const eId of block.evidenceIds) {
        const dbEv = ctx.evidencesById.get(eId);
        if (!dbEv || (expectedDossierId && dbEv.dossierId !== expectedDossierId)) {
          errors.push({
            code: "CROSS_DOSSIER_CLAIM_OR_EVIDENCE_MISMATCH",
            severity: "error",
            segmentId: seg.rundownSegmentId,
            blockId: block.blockId,
            message: `evidenceId ${eId} no existe o pertenece a otro expediente.`,
            httpStatus: 422,
          });
          continue;
        }

        if (block.blockKind === "fact") {
          if (dbEv.reviewStatus === "contradicts") {
            errors.push({
              code: "EVIDENCE_INVALIDATED_OR_CORRECTION_OPEN",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `La evidencia ${eId} fue marcada como 'contradicts' y bloquea el bloque fact.`,
              httpStatus: 409,
            });
          } else if (dbEv.reviewStatus !== "supports") {
            errors.push({
              code: "FACT_REQUIRES_SUPPORTED_EVIDENCE",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `La evidencia ${eId} tiene review_status='${dbEv.reviewStatus}'; fact exige 'supports'.`,
              httpStatus: 422,
            });
          }

          if (!block.sourceIds.includes(dbEv.sourceId)) {
            errors.push({
              code: "EVIDENCE_SOURCE_OR_CLAIM_MISMATCH",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `La evidencia ${eId} depende de la fuente ${dbEv.sourceId}, ausente en block.sourceIds.`,
              httpStatus: 422,
            });
          }

          if (dbEv.claimId && !block.claimIds.includes(dbEv.claimId)) {
            errors.push({
              code: "EVIDENCE_SOURCE_OR_CLAIM_MISMATCH",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `La evidencia ${eId} corresponde al claim ${dbEv.claimId}, ausente en block.claimIds.`,
              httpStatus: 422,
            });
          }
        }
      }

      // VER-20-03: bloque fact prohibido si verificationStatus !== 'verificado'.
      const effectiveVerif = dbNews?.verificationStatus ?? seg.editorialRefs.verificationStatus;
      if (block.blockKind === "fact" && effectiveVerif !== "verificado") {
        errors.push({
          code: "UNVERIFIED_NEWS_CANNOT_BE_FACT",
          severity: "error",
          segmentId: seg.rundownSegmentId,
          blockId: block.blockId,
          message: `No se permite blockKind='fact' cuando verificationStatus es '${effectiveVerif ?? "null"}'.`,
          httpStatus: 422,
        });
      }

      // SRC-20-07 / F-01: statement con statementBasis='source_excerpt' requiere sourceId en segment.sources[] con excerpt válido.
      if (block.blockKind === "statement" && block.statementBasis === "source_excerpt") {
        for (const sId of block.sourceIds) {
          const segSrc = segSourcesById.get(sId);
          const dbSrc = ctx.sourcesById.get(sId);
          if (!segSrc || segSrc.excerpt.trim().length === 0) {
            errors.push({
              code: "MISSING_SOURCE_EXCERPT",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `statementBasis='source_excerpt' exige que sourceId ${sId} esté en segment.sources[] con excerpt no vacío.`,
              httpStatus: 422,
            });
          } else if (dbSrc && segSrc.excerpt.trim() !== dbSrc.excerpt.trim()) {
            errors.push({
              code: "SOURCE_EXCERPT_OR_URL_TAMPERED",
              severity: "error",
              segmentId: seg.rundownSegmentId,
              blockId: block.blockId,
              message: `El excerpt del bloque statement para fuente ${sId} no coincide con editorial_dossier_sources.excerpt.`,
              httpStatus: 422,
            });
          }
        }
      }

      // SEP-20-05: opinión, contexto o transición sin fuentes no pueden introducir cifras/fechas factuales.
      if (
        (block.blockKind === "opinion" ||
          block.blockKind === "context" ||
          block.blockKind === "transition") &&
        block.sourceIds.length === 0
      ) {
        const unsourcedHits = detectUnsourcedFactualClaims(block.text);
        if (unsourcedHits.length > 0) {
          errors.push({
            code: "UNSOURCED_FACTUAL_CLAIM",
            severity: "error",
            segmentId: seg.rundownSegmentId,
            blockId: block.blockId,
            message: `El bloque ${block.blockKind} sin fuentes contiene afirmaciones factuales/fechas no respaldadas (${unsourcedHits.join(", ")}).`,
            httpStatus: 422,
          });
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
