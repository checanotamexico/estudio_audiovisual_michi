import type { RundownSectionKey } from "@/lib/rundown/coverage";
import {
  GEMINI_FLASH_MODEL,
  GEMINI_PROVIDER_CODE,
} from "@/lib/gemini/cost";
import { generateCapsuleScript } from "@/lib/gemini/script-generator";
import {
  computeCumulativeTimeline,
  computeEditorialStateFingerprintSha256,
  computeRundownFingerprintSha256,
  estimateBlockSpeechSec,
  estimateSegmentSpeechDurationSec,
  OFFICIAL_CHARACTER_MATRIX,
} from "@/lib/scripts/rules";
import type {
  CanonicalCharacterSectionKey,
  CoverageMode,
  OfficialCharacterCode,
  ScriptBlockV1,
  ScriptBodyV1,
  ScriptEditionType,
  ScriptEvidenceRefV1,
  ScriptSegmentV1,
  ScriptSourceRefV1,
  ScriptVerificationStatus,
  SlotRole,
  ToneDirective,
} from "@/lib/scripts/types";

export interface DeterministicDraftSegmentInput {
  rundownSegmentId: string;
  position: number;
  slotRole: SlotRole;
  sectionKey: CanonicalCharacterSectionKey;
  coverageSectionKey: RundownSectionKey | null;
  coverageMode: CoverageMode;
  characterCode: OfficialCharacterCode;
  characterVersionId: string;
  cameoCharacterVersionId: string | null;
  targetDurationSec: number;
  assignmentOverrideReason?: string | null;
  sceneryItemId?: string | null;
  sceneryVersionId?: string | null;
  news?: {
    newsItemId: string;
    title: string;
    summary: string;
    isTragic: boolean;
    selectionGate: string;
    lifecycleStatus: string;
    dossierId: string;
    dossierVersionId: string | null;
    dossierVersionNumber: number;
    dossierVersionSha256: string;
    dossierEditorialStatus: string;
    verificationReportId: string | null;
    verificationStatus: ScriptVerificationStatus | null;
    evaluationId: string | null;
    coverageProposalId: string | null;
    pendingUpdateProposalIds: string[];
    openCorrectionIds: string[];
    sources: ScriptSourceRefV1[];
    claims: Array<{
      id: string;
      claimText: string;
      classification: "fact" | "statement" | "version" | "opinion" | "pending_verification";
      attribution: string | null;
      verificationStatus: "pending" | "supported" | "contradicted" | "unconfirmed";
    }>;
    evidences: ScriptEvidenceRefV1[];
  } | null;
  coverageProposalId?: string | null;
  editorialNotes?: string | null;
}

export interface DeterministicDraftInput {
  editionId: string;
  editionCode: string;
  editionTitle: string;
  editionType: ScriptEditionType;
  targetDurationSec: number;
  changeReason: string;
  segments: DeterministicDraftSegmentInput[];
  characterStates?: Array<{
    characterVersionId: string;
    doc06ActiveCount: number;
    isProductionReady: boolean;
  }>;
  sceneryStates?: Array<{
    sceneryVersionId: string;
    specSha256: string;
    isApprovalActive: boolean;
  }>;
}

export interface DeterministicDraftOutput {
  scriptBody: ScriptBodyV1;
  providerCode: "deterministic-script-drafter";
  modelName: "us020-deterministic-v1.0.0";
  costUsd: 0;
}

export interface GeminiDraftOutput {
  scriptBody: ScriptBodyV1;
  providerCode: string;
  modelName: string;
  costUsd: number;
  tokensUsed: number;
}

export type CapsuleScriptGeneratorFn = typeof generateCapsuleScript;

export interface GenerateScriptDraftWithGeminiOptions {
  useGemini?: boolean;
  capsuleGenerator?: CapsuleScriptGeneratorFn;
}

function resolveDefaultTone(
  isTragic: boolean,
  characterCode: OfficialCharacterCode,
): ToneDirective {
  if (isTragic) return "serious_sober";
  if (characterCode === "CAT-03" || characterCode === "CAT-06") return "analytical";
  if (characterCode === "CAT-05") return "warm_local";
  if (characterCode === "CAT-04" || characterCode === "CAT-08") return "dynamic";
  return "informative";
}

/**
 * Generador asistido determinista de `ScriptBodyV1` (DEC-020-09 / SRC-20-05).
 *
 * Opera con `cost_usd = 0` sin llamadas a APIs externas de pago.
 * Hidrata `sources[].excerpt` y `evidences[]` exclusivamente desde los registros reales
 * de BD y separa estrictamente hechos, declaraciones, contexto y transiciones.
 */
export function generateDeterministicScriptDraft(
  input: DeterministicDraftInput,
): DeterministicDraftOutput {
  const ordered = [...input.segments].sort((a, b) => a.position - b.position);
  const timeline = computeCumulativeTimeline(
    ordered.map((s) => ({
      id: s.rundownSegmentId,
      position: s.position,
      slotRole: s.slotRole,
      targetDurationSec: s.targetDurationSec,
    })),
    input.targetDurationSec,
  );
  const timingById = new Map(timeline.items.map((t) => [t.rundownSegmentId, t]));

  const rundownFingerprintSha256 = computeRundownFingerprintSha256({
    editionId: input.editionId,
    editionType: input.editionType,
    targetDurationSec: input.targetDurationSec,
    segments: ordered.map((s) => ({
      id: s.rundownSegmentId,
      position: s.position,
      slotRole: s.slotRole,
      sectionKey: s.sectionKey,
      coverageSectionKey: s.coverageSectionKey,
      coverageMode: s.coverageMode,
      characterVersionId: s.characterVersionId,
      cameoCharacterVersionId: s.cameoCharacterVersionId,
      newsItemId: s.news?.newsItemId ?? null,
      targetDurationSec: s.targetDurationSec,
    })),
  });

  const editorialStateFingerprintSha256 = computeEditorialStateFingerprintSha256({
    editionId: input.editionId,
    newsItems: ordered
      .filter((s) => s.news)
      .map((s) => ({
        newsItemId: s.news!.newsItemId,
        isTragic: s.news!.isTragic,
        selectionGate: s.news!.selectionGate,
        lifecycleStatus: s.news!.lifecycleStatus,
        dossierId: s.news!.dossierId,
        dossierVersionNumber: s.news!.dossierVersionNumber,
        dossierVersionSha256: s.news!.dossierVersionSha256,
        dossierEditorialStatus: s.news!.dossierEditorialStatus,
        verificationStatus: s.news!.verificationStatus,
        pendingCriticalUpdateIds: s.news!.pendingUpdateProposalIds,
        openCorrectionIds: s.news!.openCorrectionIds,
      })),
    characterStates:
      input.characterStates ??
      ordered.map((s) => ({
        characterVersionId: s.characterVersionId,
        doc06ActiveCount: 4,
        isProductionReady: true,
      })),
    sceneryStates: input.sceneryStates ?? [],
  });

  const builtSegments: ScriptSegmentV1[] = ordered.map((seg) => {
    const t = timingById.get(seg.rundownSegmentId)!;
    const isTragic = seg.news?.isTragic ?? false;
    const charMeta = OFFICIAL_CHARACTER_MATRIX[seg.characterCode];
    const blocks: ScriptBlockV1[] = [];
    let order = 1;

    if (seg.slotRole === "opening") {
      const text = `Bienvenidos a El Michinoticiero, edición ${input.editionCode}. Soy ${charMeta.name} y comenzamos con la información verificada del día.`;
      blocks.push({
        blockId: `seg-${seg.position}-b${order}`,
        order: order++,
        speakerCharacterCode: seg.characterCode,
        blockKind: "transition",
        text,
        attribution: null,
        verificationCaveat: null,
        statementBasis: null,
        claimIds: [],
        sourceIds: [],
        evidenceIds: [],
        estimatedSpeechSec: estimateBlockSpeechSec(text),
      });
    } else if (seg.slotRole === "closing") {
      const text = `Con esto cerramos la emisión ${input.editionCode} de El Michinoticiero. Soy ${charMeta.name}; gracias por acompañarnos con información verificada.`;
      blocks.push({
        blockId: `seg-${seg.position}-b${order}`,
        order: order++,
        speakerCharacterCode: seg.characterCode,
        blockKind: "transition",
        text,
        attribution: null,
        verificationCaveat: null,
        statementBasis: null,
        claimIds: [],
        sourceIds: [],
        evidenceIds: [],
        estimatedSpeechSec: estimateBlockSpeechSec(text),
      });
    } else if (seg.news) {
      const news = seg.news;
      const supportedEvidences = news.evidences.filter(
        (e) => e.reviewStatus === "supports",
      );

      for (const claim of news.claims) {
        if (
          claim.classification === "fact" &&
          claim.verificationStatus === "supported" &&
          news.verificationStatus === "verificado"
        ) {
          const matchingEvs = supportedEvidences.filter(
            (e) => e.claimId === claim.id || e.claimId === null,
          );
          if (matchingEvs.length > 0) {
            const sourceIds = Array.from(
              new Set(matchingEvs.map((e) => e.sourceId)),
            );
            blocks.push({
              blockId: `seg-${seg.position}-b${order}`,
              order: order++,
              speakerCharacterCode: seg.characterCode,
              blockKind: "fact",
              text: claim.claimText,
              attribution: null,
              verificationCaveat: null,
              statementBasis: null,
              claimIds: [claim.id],
              sourceIds,
              evidenceIds: matchingEvs.map((e) => e.evidenceId),
              estimatedSpeechSec: estimateBlockSpeechSec(claim.claimText),
            });
            continue;
          }
        }

        // Si es statement o pending_verification o no cumple requisitos de fact, emitir statement atribuida.
        const firstSource = news.sources[0];
        if (firstSource) {
          const quoteEv = supportedEvidences.find(
            (e) => e.claimId === claim.id || e.evidenceType === "quote",
          );
          const attribution =
            claim.attribution?.trim() || firstSource.sourceName;
          const caveat =
            claim.classification === "pending_verification" ||
            news.verificationStatus !== "verificado"
              ? "Información en seguimiento y sujeta a verificación adicional."
              : null;

          blocks.push({
            blockId: `seg-${seg.position}-b${order}`,
            order: order++,
            speakerCharacterCode: seg.characterCode,
            blockKind: "statement",
            text: claim.claimText,
            attribution,
            verificationCaveat: caveat,
            statementBasis: quoteEv ? "evidence_ref" : "source_excerpt",
            claimIds: [claim.id],
            sourceIds: [quoteEv ? quoteEv.sourceId : firstSource.sourceId],
            evidenceIds: quoteEv ? [quoteEv.evidenceId] : [],
            estimatedSpeechSec: estimateBlockSpeechSec(claim.claimText),
          });
        }
      }

      if (blocks.length === 0) {
        const firstSource = news.sources[0];
        const fallbackText = firstSource
          ? `De acuerdo con ${firstSource.sourceName}: ${firstSource.excerpt}`
          : `Presentamos el contexto editorial disponible sobre ${news.title}.`;
        blocks.push({
          blockId: `seg-${seg.position}-b${order}`,
          order: order++,
          speakerCharacterCode: seg.characterCode,
          blockKind: firstSource ? "statement" : "context",
          text: fallbackText,
          attribution: firstSource ? firstSource.sourceName : null,
          verificationCaveat:
            news.verificationStatus !== "verificado"
              ? "En espera de verificación adicional de fuentes independientes."
              : null,
          statementBasis: firstSource ? "source_excerpt" : null,
          claimIds: [],
          sourceIds: firstSource ? [firstSource.sourceId] : [],
          evidenceIds: [],
          estimatedSpeechSec: estimateBlockSpeechSec(fallbackText),
        });
      }
    } else {
      const kind = seg.coverageMode === "public_service" ? "public_service" : "context";
      const text =
        seg.editorialNotes?.trim() ||
        `Cápsula de ${kind === "public_service" ? "servicio público" : "contexto editorial"} presentada por ${charMeta.name} con orientación general a la audiencia.`;
      blocks.push({
        blockId: `seg-${seg.position}-b${order}`,
        order: order++,
        speakerCharacterCode: seg.characterCode,
        blockKind: kind,
        text,
        attribution: null,
        verificationCaveat: null,
        statementBasis: null,
        claimIds: [],
        sourceIds: [],
        evidenceIds: [],
        estimatedSpeechSec: estimateBlockSpeechSec(text),
      });
    }

    const estimatedSpeechDurationSec = estimateSegmentSpeechDurationSec(blocks);
    const visualBufferSec = seg.targetDurationSec - estimatedSpeechDurationSec;

    return {
      rundownSegmentId: seg.rundownSegmentId,
      position: seg.position,
      slotRole: seg.slotRole,
      sectionKey: seg.sectionKey,
      coverageSectionKey: seg.coverageSectionKey,
      coverageMode: seg.coverageMode,
      characterCode: seg.characterCode,
      characterVersionId: seg.characterVersionId,
      cameoCharacterVersionId: seg.cameoCharacterVersionId,
      assignmentOverrideReason: seg.assignmentOverrideReason ?? null,
      sceneryItemId: seg.sceneryItemId ?? null,
      sceneryVersionId: seg.sceneryVersionId ?? null,
      timing: {
        startSec: t.startSec,
        endSec: t.endSec,
        segmentAudiovisualDurationSec: seg.targetDurationSec,
        estimatedSpeechDurationSec,
        visualBufferSec,
      },
      editorialRefs: {
        newsItemId: seg.news?.newsItemId ?? null,
        dossierId: seg.news?.dossierId ?? null,
        dossierVersionId: seg.news?.dossierVersionId ?? null,
        dossierVersionNumber: seg.news?.dossierVersionNumber ?? null,
        dossierVersionSha256: seg.news?.dossierVersionSha256 ?? null,
        verificationReportId: seg.news?.verificationReportId ?? null,
        verificationStatus: seg.news?.verificationStatus ?? null,
        evaluationId: seg.news?.evaluationId ?? null,
        coverageProposalId:
          seg.news?.coverageProposalId ?? seg.coverageProposalId ?? null,
        pendingUpdateProposalIds: seg.news?.pendingUpdateProposalIds ?? [],
        isTragic,
      },
      headline:
        seg.news?.title ??
        (seg.slotRole === "opening"
          ? `Apertura ${input.editionCode}`
          : seg.slotRole === "closing"
            ? `Cierre ${input.editionCode}`
            : `Segmento ${seg.position} (${seg.coverageMode})`),
      toneDirective: resolveDefaultTone(isTragic, seg.characterCode),
      forbiddenHumor: isTragic,
      blocks,
      sources: seg.news?.sources ?? [],
      evidences: seg.news?.evidences ?? [],
      productionNotes: {
        lowerThirdText: `${charMeta.name} · ${seg.sectionKey}`,
        cameraFramingHint: isTragic ? "Plano medio sobrio estático" : "Plano medio estudio",
        visualCues: [
          seg.slotRole === "opening"
            ? "Cortinilla de entrada institucional"
            : seg.slotRole === "closing"
              ? "Cortinilla de despedida institucional"
              : "Gráfico de apoyo con fuente verificada",
        ],
      },
    };
  });

  return {
    scriptBody: {
      schemaVersion: "script-body-v1",
      editionId: input.editionId,
      editionCode: input.editionCode,
      editionType: input.editionType,
      targetDurationSec: input.targetDurationSec,
      rundownFingerprintSha256,
      editorialStateFingerprintSha256,
      generatedMode: "deterministic_assisted",
      changeReason: input.changeReason,
      segments: builtSegments,
    },
    providerCode: "deterministic-script-drafter",
    modelName: "us020-deterministic-v1.0.0",
    costUsd: 0,
  };
}

/**
 * Genera el borrador de guion conectando `generateCapsuleScript` (Gemini 2.5 Flash)
 * sobre la base determinista validada. Si Gemini no está disponible o falla en un
 * segmento, conserva el borrador determinista sin bloquear la ejecución.
 */
export async function generateScriptDraftWithGemini(
  input: DeterministicDraftInput,
  options?: GenerateScriptDraftWithGeminiOptions,
): Promise<GeminiDraftOutput> {
  const base = generateDeterministicScriptDraft(input);
  if (options?.useGemini === false) {
    return {
      ...base,
      tokensUsed: 0,
    };
  }

  const capsuleGenerator = options?.capsuleGenerator ?? generateCapsuleScript;
  const inputSegById = new Map(
    input.segments.map((s) => [s.rundownSegmentId, s]),
  );

  let totalTokensUsed = 0;
  let totalCostUsd = 0;
  let usedGemini = false;

  const enrichedSegments: ScriptSegmentV1[] = [];

  for (const seg of base.scriptBody.segments) {
    const rawSeg = inputSegById.get(seg.rundownSegmentId);
    if (
      !rawSeg?.news ||
      seg.slotRole === "opening" ||
      seg.slotRole === "closing"
    ) {
      enrichedSegments.push(seg);
      continue;
    }

    const charMeta = OFFICIAL_CHARACTER_MATRIX[seg.characterCode];
    const defaultOutlet =
      rawSeg.news.sources[0]?.sourceName ?? "Fuente verificada";
    const verifiedClaims =
      rawSeg.news.claims.length > 0
        ? rawSeg.news.claims.map((c) => ({
            statement: c.claimText,
            claim_type: c.classification,
            source_outlet: c.attribution?.trim() || defaultOutlet,
          }))
        : rawSeg.news.sources.slice(0, 3).map((s) => ({
            statement: s.excerpt || rawSeg.news!.title,
            claim_type: "statement",
            source_outlet: s.sourceName,
          }));

    try {
      const geminiRes = await capsuleGenerator({
        characterCode: seg.characterCode,
        characterName: charMeta.name,
        editorialFunction: charMeta.canonicalSectionKey,
        catchphrase: null,
        targetDurationSec: seg.timing.segmentAudiovisualDurationSec,
        isTragic: rawSeg.news.isTragic,
        headline: rawSeg.news.title,
        verifiedClaims,
      });

      const scriptText = geminiRes.scriptText?.trim();
      if (!scriptText) {
        enrichedSegments.push(seg);
        continue;
      }

      usedGemini = true;
      totalTokensUsed += Math.max(0, Number(geminiRes.tokensUsed ?? 0));
      totalCostUsd += Math.max(0, Number(geminiRes.costUsd ?? 0));

      const primaryBlock = seg.blocks[0];
      const allClaimIds = Array.from(
        new Set(seg.blocks.flatMap((b) => b.claimIds)),
      );
      const allSourceIds = Array.from(
        new Set(seg.blocks.flatMap((b) => b.sourceIds)),
      );
      const allEvidenceIds = Array.from(
        new Set(seg.blocks.flatMap((b) => b.evidenceIds)),
      );

      const updatedBlock: ScriptBlockV1 = {
        blockId: primaryBlock?.blockId ?? `seg-${seg.position}-b1`,
        order: 1,
        speakerCharacterCode: seg.characterCode,
        blockKind: primaryBlock?.blockKind ?? "statement",
        text: scriptText,
        attribution:
          primaryBlock?.attribution ??
          (primaryBlock?.blockKind === "statement" ? defaultOutlet : null),
        verificationCaveat: primaryBlock?.verificationCaveat ?? null,
        statementBasis: primaryBlock?.statementBasis ?? null,
        claimIds: allClaimIds,
        sourceIds: allSourceIds,
        evidenceIds: allEvidenceIds,
        estimatedSpeechSec: estimateBlockSpeechSec(scriptText),
      };

      const nextBlocks = [updatedBlock];
      const estimatedSpeechDurationSec =
        estimateSegmentSpeechDurationSec(nextBlocks);
      const visualBufferSec =
        seg.timing.segmentAudiovisualDurationSec - estimatedSpeechDurationSec;

      enrichedSegments.push({
        ...seg,
        blocks: nextBlocks,
        timing: {
          ...seg.timing,
          estimatedSpeechDurationSec,
          visualBufferSec,
        },
      });
    } catch {
      // Fallback determinista sin bloquear la generación de la edición
      enrichedSegments.push(seg);
    }
  }

  if (!usedGemini) {
    return {
      ...base,
      tokensUsed: 0,
    };
  }

  return {
    scriptBody: {
      ...base.scriptBody,
      generatedMode: "llm_assisted_validated",
      segments: enrichedSegments,
    },
    providerCode: GEMINI_PROVIDER_CODE,
    modelName: GEMINI_FLASH_MODEL,
    costUsd: Number(totalCostUsd.toFixed(6)),
    tokensUsed: totalTokensUsed,
  };
}
