import { computeCanonicalJsonSha256 } from "@/lib/crypto/hash";
import { voiceProfileSpecSchema } from "@/lib/providers/voice";
import { computeCumulativeTimeline } from "@/lib/scripts/rules";
import type {
  EditionScriptHandoffV1,
  OfficialCharacterCode,
  ScriptBodyV1,
  ScriptEditionType,
  ScriptVerificationStatus,
} from "@/lib/scripts/types";
import {
  editionScriptHandoffV1Schema,
  scriptBodyV1Schema,
} from "@/lib/scripts/validation";

export class HandoffBuildError extends Error {
  readonly code: string;
  readonly httpStatus: 409 | 422;

  constructor(code: string, message: string, httpStatus: 409 | 422 = 409) {
    super(message);
    this.name = "HandoffBuildError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface ConsistentHandoffSnapshotRaw {
  mvccSnapshot?: string;
  edition: {
    id: string;
    code: string;
    title: string;
    edition_type: ScriptEditionType;
    broadcast_date: string;
    target_publish_at: string;
    target_duration_sec: number;
    proposal_gate: string;
    proposal_approval_id: string | null;
    rundown_gate: string;
    rundown_approval_id: string | null;
    status: string;
  } | null;
  segments: Array<{
    id: string;
    position: number;
    slot_role: "opening" | "section" | "closing";
    section_key: string;
    coverage_section_key: string | null;
    coverage_mode: string;
    target_duration_sec: number;
    news_item_id: string | null;
    character_id: string;
    character_code: OfficialCharacterCode;
    character_version_id: string;
    character_version_number: number;
    character_spec_sha256: string;
    character_visual_ref_asset_id: string;
    character_voice_ref_asset_id: string | null;
    character_model_3d_asset_id: string | null;
    character_voice_profile_spec: unknown;
    cameo_character_version_id: string | null;
    news_is_tragic: boolean | null;
    news_lifecycle_status: string | null;
    news_selection_gate: string | null;
    dossier_id: string | null;
    dossier_code: string | null;
    dossier_editorial_status: string | null;
    dossier_current_version_number: number | null;
    dossier_current_version_sha256: string | null;
  }>;
  latestScriptVersion: {
    id: string;
    edition_id: string;
    version_number: number;
    script_body: unknown;
    content_sha256: string;
    lifecycle_status: string;
    approval_gate: string;
    approval_id: string | null;
  } | null;
  approvals: Array<{
    id: string;
    approval_scope: string;
    decision: string;
    decided_by: string;
    decided_at: string;
    target_version_number: number | null;
    target_sha256: string | null;
    is_active: boolean;
  }>;
  characterDoc06: Array<{
    character_version_id: string;
    character_code: string;
    is_active: boolean;
    initial_governance_complete: boolean;
    approval_gate: string;
    active_doc06_areas_count: number;
  }>;
  newsSelectionApprovals: Array<{
    news_item_id: string;
    approval_id: string | null;
    is_active: boolean | null;
  }>;
  dossierSources: Array<{
    id: string;
    dossier_id: string;
    news_item_id: string;
    source_name: string;
    source_url: string | null;
    excerpt: string | null;
  }>;
  dossierEvidences?: Array<{
    id: string;
    review_status: string;
  }>;
  verificationReports: Array<{
    id: string;
    dossier_id: string;
    news_item_id: string;
    verification_status: ScriptVerificationStatus;
  }>;
  pendingCriticalUpdates: Array<{
    id: string;
    news_item_id: string;
    impact_level: string;
  }>;
  openCorrections: Array<{
    id: string;
    news_item_id: string;
    status: string;
  }>;
  sceneryVersions: Array<{
    scenery_version_id: string;
    scenery_item_id: string;
    scenery_code: string;
    version_number: number;
    visual_ref_asset_id: string;
    model_3d_asset_id: string | null;
    additional_ref_asset_ids?: string[] | null;
    spec_sha256: string;
    approval_gate: string;
    approval_id: string | null;
    is_approval_active: boolean;
  }>;
}

/**
 * Construye y valida determinísticamente `EditionScriptHandoffV1` a partir del snapshot
 * MVCC consistente emitido por `public.get_edition_handoff_consistent_snapshot()` (US-020).
 *
 * - No escribe filas en tablas de US-021/US-022 ni dispara jobs (HAND-20-09).
 * - Valida en Capa 4 `sources[].excerpt` contra el snapshot MVCC (H-18 / HAND-20-18).
 * - Conserva identidades separadas de los aprobadores desde `editorial_approvals.decided_by` (H-02 / HAND-20-10).
 * - `generatedAt` queda excluido de `handoffSha256` (HASH-20-04 / HAND-20-11).
 */
export function buildEditionScriptHandoffV1(
  snapshot: ConsistentHandoffSnapshotRaw,
  options?: {
    nowIso?: string;
    storageIsProductive?: boolean;
  },
): EditionScriptHandoffV1 {
  const ed = snapshot.edition;
  if (!ed) {
    throw new HandoffBuildError("EDITION_NOT_FOUND", "La edición no existe.", 409);
  }

  const approvalsById = new Map(snapshot.approvals.map((a) => [a.id, a]));

  // 1. Verificar propuesta especial (si aplica).
  let proposalApproval: ConsistentHandoffSnapshotRaw["approvals"][number] | null =
    null;
  if (ed.edition_type !== "daily_regular") {
    proposalApproval = ed.proposal_approval_id
      ? approvalsById.get(ed.proposal_approval_id) ?? null
      : null;
    if (
      ed.proposal_gate !== "approved" ||
      !proposalApproval ||
      !proposalApproval.is_active
    ) {
      throw new HandoffBuildError(
        "PROPOSAL_NOT_APPROVED",
        "La edición especial requiere una aprobación vigente de edition_proposal.",
        409,
      );
    }
  }

  // 2. Verificar aprobación vigente de edition_rundown (HAND-20-04).
  const rundownApproval = ed.rundown_approval_id
    ? approvalsById.get(ed.rundown_approval_id) ?? null
    : null;
  if (
    ed.rundown_gate !== "approved" ||
    !rundownApproval ||
    !rundownApproval.is_active
  ) {
    throw new HandoffBuildError(
      "RUNDOWN_NOT_APPROVED",
      "La escaleta (edition_rundown) no está aprobada o su aprobación fue revocada.",
      409,
    );
  }

  // 3. Verificar aprobación vigente de la versión más reciente de script_versions (HAND-20-05).
  const sv = snapshot.latestScriptVersion;
  const scriptApproval = sv?.approval_id
    ? approvalsById.get(sv.approval_id) ?? null
    : null;
  if (
    !sv ||
    sv.approval_gate !== "approved" ||
    sv.lifecycle_status !== "approved" ||
    !scriptApproval ||
    !scriptApproval.is_active ||
    scriptApproval.target_sha256 !== sv.content_sha256 ||
    scriptApproval.target_version_number !== sv.version_number
  ) {
    throw new HandoffBuildError(
      "SCRIPT_NOT_APPROVED",
      "No existe una versión de guion vigente aprobada cuyo hash y versión coincidan con editorial_approvals.",
      409,
    );
  }

  // 4. Validar DOC-06 4/4 vigente de TODOS los personajes referenciados (HAND-20-07 / CAST-20-04).
  for (const c of snapshot.characterDoc06) {
    const ready =
      c.is_active &&
      c.initial_governance_complete &&
      (c.active_doc06_areas_count >= 4 || c.approval_gate === "approved");
    if (!ready) {
      throw new HandoffBuildError(
        "CHARACTER_DOC06_INCOMPLETE",
        `El personaje ${c.character_code} (${c.character_version_id}) ya no cuenta con gobernanza DOC-06 4/4 vigente.`,
        409,
      );
    }
  }

  // 5. Validar actualizaciones críticas US-014 y correcciones abiertas (HAND-20-08 / VER-20-05 / VER-20-09).
  if (snapshot.pendingCriticalUpdates.length > 0) {
    throw new HandoffBuildError(
      "PENDING_CRITICAL_UPDATE_PROPOSAL",
      `Existen ${snapshot.pendingCriticalUpdates.length} propuestas de actualización críticas/altas pendientes.`,
      409,
    );
  }
  if (snapshot.openCorrections.length > 0) {
    throw new HandoffBuildError(
      "EVIDENCE_INVALIDATED_OR_CORRECTION_OPEN",
      `Existen ${snapshot.openCorrections.length} correcciones editoriales abiertas.`,
      409,
    );
  }

  // 6. Validar elegibilidad editorial vigente de cada noticia referenciada (HAND-20-14).
  const newsSelById = new Map(
    snapshot.newsSelectionApprovals.map((n) => [n.news_item_id, n]),
  );
  for (const seg of snapshot.segments) {
    if (seg.news_item_id) {
      const sel = newsSelById.get(seg.news_item_id);
      if (
        seg.news_selection_gate !== "approved" ||
        !sel?.is_active ||
        seg.news_lifecycle_status === "discarded" ||
        seg.dossier_editorial_status === "archived"
      ) {
        throw new HandoffBuildError(
          "EDITORIAL_ELIGIBILITY_INVALIDATED",
          `La noticia ${seg.news_item_id} perdió elegibilidad editorial vigente.`,
          409,
        );
      }
      if (
        seg.news_is_tragic &&
        (seg.character_code !== "CAT-01" || seg.cameo_character_version_id !== null)
      ) {
        throw new HandoffBuildError(
          "EDITORIAL_ELIGIBILITY_INVALIDATED",
          `La noticia ${seg.news_item_id} cambió a is_tragic=true con asignación incompatible.`,
          409,
        );
      }
    }
  }

  // 7. Parsear ScriptBodyV1 y validar Capa 4 de sources[].excerpt (H-18 / HAND-20-18).
  const rawBody = sv.script_body as Record<string, unknown> | null;
  if (!rawBody || !Array.isArray(rawBody.segments)) {
    throw new HandoffBuildError(
      "HANDOFF_INCOMPLETE_PAYLOAD",
      "script_body no contiene un arreglo válido de segmentos.",
      422,
    );
  }
  for (const rawSeg of rawBody.segments as Array<Record<string, unknown>>) {
    const rawSources = Array.isArray(rawSeg?.sources)
      ? (rawSeg.sources as Array<Record<string, unknown>>)
      : [];
    for (const rawSrc of rawSources) {
      if (
        typeof rawSrc?.excerpt !== "string" ||
        rawSrc.excerpt.trim().length === 0
      ) {
        throw new HandoffBuildError(
          "MISSING_SOURCE_EXCERPT",
          "HANDOFF_INCOMPLETE_PAYLOAD: script_body.segments[].sources[].excerpt es nulo, vacío o ausente.",
          422,
        );
      }
    }
  }

  const parsedBody = scriptBodyV1Schema.safeParse(sv.script_body);
  if (!parsedBody.success) {
    const first = parsedBody.error.issues[0]?.message ?? "ScriptBodyV1 inválido.";
    const code = first.includes("MISSING_SOURCE_EXCERPT")
      ? "MISSING_SOURCE_EXCERPT"
      : "HANDOFF_INCOMPLETE_PAYLOAD";
    throw new HandoffBuildError(code, first, 422);
  }
  const scriptBody: ScriptBodyV1 = parsedBody.data;

  // 8. Cruzar sources[].excerpt contra snapshot MVCC (HAND-20-18 caso 3) y evidencias (VER-20-09).
  const dbSourcesById = new Map(snapshot.dossierSources.map((s) => [s.id, s]));
  const dbEvidencesById = new Map(
    (snapshot.dossierEvidences ?? []).map((e) => [e.id, e]),
  );
  const sceneryByVersionId = new Map(
    snapshot.sceneryVersions.map((sc) => [sc.scenery_version_id, sc]),
  );
  const verifByDossierId = new Map(
    snapshot.verificationReports.map((v) => [v.dossier_id, v]),
  );
  const scriptSegById = new Map(
    scriptBody.segments.map((s) => [s.rundownSegmentId, s]),
  );

  const timeline = computeCumulativeTimeline(
    snapshot.segments.map((s) => ({
      id: s.id,
      position: s.position,
      slotRole: s.slot_role,
      targetDurationSec: s.target_duration_sec,
    })),
    ed.target_duration_sec,
  );
  const timelineById = new Map(
    timeline.items.map((item) => [item.rundownSegmentId, item]),
  );

  const storageIsProductive = options?.storageIsProductive ?? false;

  const builtSegments: EditionScriptHandoffV1["segments"] = snapshot.segments
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((dbSeg) => {
      const sSeg = scriptSegById.get(dbSeg.id);
      if (!sSeg) {
        throw new HandoffBuildError(
          "HANDOFF_INCOMPLETE_PAYLOAD",
          `El segmento ${dbSeg.id} de la escaleta no existe en script_body.`,
          422,
        );
      }

      // Verificar vigencia del expediente (VER-20-06).
      if (
        dbSeg.dossier_current_version_number !== null &&
        sSeg.editorialRefs.dossierVersionNumber !== null &&
        (sSeg.editorialRefs.dossierVersionNumber !==
          dbSeg.dossier_current_version_number ||
          (dbSeg.dossier_current_version_sha256 !== null &&
            sSeg.editorialRefs.dossierVersionSha256 !==
              dbSeg.dossier_current_version_sha256))
      ) {
        throw new HandoffBuildError(
          "STALE_DOSSIER_VERSION",
          `El segmento ${dbSeg.position} apunta a una versión obsoleta del expediente.`,
          409,
        );
      }

      // Verificar isTragic sincronizado (HAND-20-14).
      if (dbSeg.news_is_tragic !== null && dbSeg.news_is_tragic !== sSeg.editorialRefs.isTragic) {
        throw new HandoffBuildError(
          "EDITORIAL_ELIGIBILITY_INVALIDATED",
          `is_tragic cambió en BD para la noticia del segmento ${dbSeg.position}.`,
          409,
        );
      }

      // Verificar sources[].excerpt exactamente igual al snapshot MVCC (H-18 / HAND-20-18).
      for (const src of sSeg.sources) {
        const dbSrc = dbSourcesById.get(src.sourceId);
        if (!dbSrc || !dbSrc.excerpt || dbSrc.excerpt.trim().length === 0) {
          throw new HandoffBuildError(
            "HANDOFF_SOURCE_EXCERPT_INCONSISTENT",
            `La fuente ${src.sourceId} no tiene excerpt válido en el snapshot MVCC.`,
            409,
          );
        }
        if (src.excerpt.trim() !== dbSrc.excerpt.trim()) {
          throw new HandoffBuildError(
            "HANDOFF_SOURCE_EXCERPT_INCONSISTENT",
            `sources[].excerpt en script_body diverge de editorial_dossier_sources.excerpt para fuente ${src.sourceId}.`,
            409,
          );
        }
      }

      // Verificar que ninguna evidencia usada en bloque fact cambió a contradicts (VER-20-09).
      for (const blk of sSeg.blocks) {
        if (blk.blockKind === "fact") {
          for (const evId of blk.evidenceIds) {
            const dbEv = dbEvidencesById.get(evId);
            if (dbEv && dbEv.review_status === "contradicts") {
              throw new HandoffBuildError(
                "EVIDENCE_INVALIDATED_OR_CORRECTION_OPEN",
                `La evidencia ${evId} cambió a contradicts.`,
                409,
              );
            }
          }
        }
      }

      // Validar voiceProfileSpec estricto (HAND-20-13: anti-secretos y enum).
      const parsedVoice = voiceProfileSpecSchema.safeParse(
        dbSeg.character_voice_profile_spec,
      );
      if (!parsedVoice.success) {
        throw new HandoffBuildError(
          "INVALID_VOICE_PROFILE_SPEC",
          `voiceProfileSpec inválido para ${dbSeg.character_code}: ${parsedVoice.error.issues[0]?.message ?? "inválido"}.`,
          422,
        );
      }

      // Validar escenario aprobado vigente cuando sceneryVersionId está presente (HAND-20-02 / HAND-20-06).
      let sceneryBlock: EditionScriptHandoffV1["segments"][number]["scenery"] = {
        sceneryItemId: null,
        sceneryCode: null,
        sceneryVersionId: null,
        sceneryVersionNumber: null,
        scenerySpecSha256: null,
        sceneryApprovalId: null,
        sceneVisualMediaAssetId: null,
        sceneryModel3dAssetId: null,
        sceneryAdditionalRefAssetIds: [],
        storageIsProductive,
      };
      if (sSeg.sceneryVersionId) {
        const sc = sceneryByVersionId.get(sSeg.sceneryVersionId);
        if (!sc || !sc.is_approval_active || !sc.approval_id) {
          throw new HandoffBuildError(
            "SCENERY_APPROVAL_REVOKED",
            `La versión de escenario ${sSeg.sceneryVersionId} no tiene aprobación vigente.`,
            409,
          );
        }
        sceneryBlock = {
          sceneryItemId: sc.scenery_item_id,
          sceneryCode: sc.scenery_code,
          sceneryVersionId: sc.scenery_version_id,
          sceneryVersionNumber: sc.version_number,
          scenerySpecSha256: sc.spec_sha256,
          sceneryApprovalId: sc.approval_id,
          sceneVisualMediaAssetId: sc.visual_ref_asset_id,
          sceneryModel3dAssetId: sc.model_3d_asset_id,
          sceneryAdditionalRefAssetIds: sc.additional_ref_asset_ids ?? [],
          storageIsProductive,
        };
      }

      const t = timelineById.get(dbSeg.id)!;
      const latestVerif = dbSeg.dossier_id
        ? verifByDossierId.get(dbSeg.dossier_id) ?? null
        : null;

      const segmentPayloadWithoutHashes = {
        rundownSegmentId: dbSeg.id,
        position: dbSeg.position,
        slotRole: dbSeg.slot_role,
        sectionKey: sSeg.sectionKey,
        coverageSectionKey: sSeg.coverageSectionKey,
        coverageMode: sSeg.coverageMode,
        timing: {
          startSec: t.startSec,
          endSec: t.endSec,
          targetDurationSec: dbSeg.target_duration_sec,
          estimatedSpeechDurationSec: sSeg.timing.estimatedSpeechDurationSec,
          visualBufferSec: Math.max(
            0,
            dbSeg.target_duration_sec - sSeg.timing.estimatedSpeechDurationSec,
          ),
        },
        character: {
          characterId: dbSeg.character_id,
          characterCode: dbSeg.character_code,
          characterVersionId: dbSeg.character_version_id,
          characterVersionNumber: dbSeg.character_version_number,
          characterSpecSha256: dbSeg.character_spec_sha256,
          doc06CompleteVerified: true as const,
          visualRefAssetId: dbSeg.character_visual_ref_asset_id,
          model3dAssetId: dbSeg.character_model_3d_asset_id,
          voiceReferenceAssetId: dbSeg.character_voice_ref_asset_id,
          voiceProfileSpec: parsedVoice.data,
          cameoCharacterVersionId: dbSeg.cameo_character_version_id,
        },
        scenery: sceneryBlock,
        editorialLineage: {
          newsItemId: dbSeg.news_item_id,
          dossierId: dbSeg.dossier_id,
          dossierCode: dbSeg.dossier_code,
          dossierVersionId: sSeg.editorialRefs.dossierVersionId,
          dossierVersionNumber:
            dbSeg.dossier_current_version_number ??
            sSeg.editorialRefs.dossierVersionNumber,
          dossierVersionSha256:
            dbSeg.dossier_current_version_sha256 ??
            sSeg.editorialRefs.dossierVersionSha256,
          verificationReportId:
            latestVerif?.id ?? sSeg.editorialRefs.verificationReportId,
          verificationStatus:
            latestVerif?.verification_status ??
            sSeg.editorialRefs.verificationStatus,
          coverageProposalId: sSeg.editorialRefs.coverageProposalId,
          isTragic: dbSeg.news_is_tragic ?? sSeg.editorialRefs.isTragic,
        },
        scriptSegment: {
          headline: sSeg.headline,
          toneDirective: sSeg.toneDirective,
          forbiddenHumor: sSeg.forbiddenHumor,
          blocks: sSeg.blocks,
          sources: sSeg.sources,
          evidences: sSeg.evidences,
          productionNotes: sSeg.productionNotes,
        },
      };

      const segmentSha256 = computeCanonicalJsonSha256(segmentPayloadWithoutHashes);
      const idempotencyKey = `handoff-v1:${ed.id}:sv${sv.version_number}:seg${dbSeg.position}:${segmentSha256.slice(0, 16)}`;

      return {
        ...segmentPayloadWithoutHashes,
        segmentSha256,
        idempotencyKey,
      };
    });

  // Calcular handoffSha256 EXCLUYENDO generatedAt (HASH-20-04 / HAND-20-09 / HAND-20-11).
  const corePayload = {
    contractVersion: "EditionScriptHandoffV1" as const,
    edition: {
      editionId: ed.id,
      editionCode: ed.code,
      title: ed.title,
      editionType: ed.edition_type,
      broadcastDate: ed.broadcast_date,
      targetPublishAt: ed.target_publish_at,
      targetDurationSec: ed.target_duration_sec,
      totalRundownDurationSec: timeline.totalDurationSec,
    },
    approvals: {
      proposalApprovalId: proposalApproval?.id ?? null,
      proposalApprovedAt: proposalApproval?.decided_at ?? null,
      proposalApprovedByAdminId: proposalApproval?.decided_by ?? null,
      rundownApprovalId: rundownApproval.id,
      rundownApprovedAt: rundownApproval.decided_at,
      rundownApprovedByAdminId: rundownApproval.decided_by,
      scriptApprovalId: scriptApproval.id,
      scriptApprovedAt: scriptApproval.decided_at,
      scriptApprovedByAdminId: scriptApproval.decided_by,
    },
    script: {
      scriptVersionId: sv.id,
      versionNumber: sv.version_number,
      contentSha256: sv.content_sha256,
      rundownFingerprintSha256: scriptBody.rundownFingerprintSha256,
      editorialStateFingerprintSha256: scriptBody.editorialStateFingerprintSha256,
    },
    segments: builtSegments,
  };

  const handoffSha256 = computeCanonicalJsonSha256(corePayload);
  const fullHandoff: EditionScriptHandoffV1 = {
    ...corePayload,
    generatedAt: options?.nowIso ?? new Date().toISOString(),
    handoffSha256,
  };

  const validated = editionScriptHandoffV1Schema.safeParse(fullHandoff);
  if (!validated.success) {
    throw new HandoffBuildError(
      "HANDOFF_INCOMPLETE_PAYLOAD",
      `Validación final de EditionScriptHandoffV1 fallida: ${validated.error.issues[0]?.message ?? "inválido"}`,
      422,
    );
  }

  return validated.data;
}
