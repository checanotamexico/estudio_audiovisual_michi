import type { VoiceProfileSpec } from "@/lib/providers/voice";
import type { RundownSectionKey } from "@/lib/rundown/coverage";
import {
  OFFICIAL_CHARACTER_CODES,
  type OfficialCharacterCode,
} from "@/lib/studio/types";

export { OFFICIAL_CHARACTER_CODES };
export type { OfficialCharacterCode };

export const CANONICAL_CHARACTER_SECTION_KEYS = [
  "conduccion_central",
  "calle_vida_urbana",
  "analisis_politico",
  "espectaculos_tendencias",
  "costumbres_vida_local",
  "verificacion_neta_o_fake",
  "clima_horoscopo",
  "deportes",
] as const;

export type CanonicalCharacterSectionKey =
  (typeof CANONICAL_CHARACTER_SECTION_KEYS)[number];

export const SCRIPT_BLOCK_KINDS = [
  "fact",
  "statement",
  "context",
  "opinion",
  "transition",
  "public_service",
] as const;

export type ScriptBlockKind = (typeof SCRIPT_BLOCK_KINDS)[number];

export const STATEMENT_BASES = ["evidence_ref", "source_excerpt"] as const;
export type StatementBasis = (typeof STATEMENT_BASES)[number];

export const TONE_DIRECTIVES = [
  "serious_sober",
  "informative",
  "analytical",
  "warm_local",
  "dynamic",
] as const;

export type ToneDirective = (typeof TONE_DIRECTIVES)[number];

export const COVERAGE_MODES = [
  "news",
  "context",
  "follow_up",
  "public_service",
  "institutional",
] as const;

export type CoverageMode = (typeof COVERAGE_MODES)[number];

export const SLOT_ROLES = ["opening", "section", "closing"] as const;
export type SlotRole = (typeof SLOT_ROLES)[number];

export const EDITION_TYPES = [
  "daily_regular",
  "festive_special",
  "extraordinary_special",
] as const;
export type ScriptEditionType = (typeof EDITION_TYPES)[number];

export const SCRIPT_GENERATED_MODES = [
  "deterministic_assisted",
  "human_edited",
  "llm_assisted_validated",
] as const;
export type ScriptGeneratedMode = (typeof SCRIPT_GENERATED_MODES)[number];

export const VERIFICATION_STATUSES = [
  "verificado",
  "con_inconsistencias",
  "verificacion_insuficiente",
  "pendiente",
] as const;
export type ScriptVerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const EVIDENCE_TYPES = [
  "document",
  "official_release",
  "quote",
  "data_point",
  "media_clip",
  "web_capture",
  "other",
] as const;
export type ScriptEvidenceType = (typeof EVIDENCE_TYPES)[number];

export const EVIDENCE_REVIEW_STATUSES = [
  "pending_review",
  "supports",
  "partial",
  "contradicts",
  "insufficient",
] as const;
export type ScriptEvidenceReviewStatus =
  (typeof EVIDENCE_REVIEW_STATUSES)[number];

export const SOURCE_RELIABILITY_TIERS = [
  "high",
  "standard",
  "requires_corroboration",
] as const;
export type SourceReliabilityTier = (typeof SOURCE_RELIABILITY_TIERS)[number];

export interface ScriptBlockV1 {
  blockId: string;
  order: number;
  speakerCharacterCode: OfficialCharacterCode;
  blockKind: ScriptBlockKind;
  text: string;
  attribution: string | null;
  verificationCaveat: string | null;
  statementBasis: StatementBasis | null;
  claimIds: string[];
  sourceIds: string[];
  evidenceIds: string[];
  estimatedSpeechSec: number;
}

export interface ScriptSourceRefV1 {
  sourceId: string;
  sourceName: string;
  sourceUrl: string | null;
  consultedAt: string;
  excerpt: string;
  reliabilityTier: SourceReliabilityTier;
}

export interface ScriptEvidenceRefV1 {
  evidenceId: string;
  sourceId: string;
  claimId: string | null;
  evidenceType: ScriptEvidenceType;
  excerptOrData: string;
  reviewStatus: ScriptEvidenceReviewStatus;
  mediaAssetId: string | null;
}

export interface ScriptSegmentV1 {
  rundownSegmentId: string;
  position: number;
  slotRole: SlotRole;
  sectionKey: CanonicalCharacterSectionKey;
  coverageSectionKey: RundownSectionKey | null;
  coverageMode: CoverageMode;
  characterCode: OfficialCharacterCode;
  characterVersionId: string;
  cameoCharacterVersionId: string | null;
  assignmentOverrideReason: string | null;
  sceneryItemId: string | null;
  sceneryVersionId: string | null;
  timing: {
    startSec: number;
    endSec: number;
    segmentAudiovisualDurationSec: number;
    estimatedSpeechDurationSec: number;
    visualBufferSec: number;
  };
  editorialRefs: {
    newsItemId: string | null;
    dossierId: string | null;
    dossierVersionId: string | null;
    dossierVersionNumber: number | null;
    dossierVersionSha256: string | null;
    verificationReportId: string | null;
    verificationStatus: ScriptVerificationStatus | null;
    evaluationId: string | null;
    coverageProposalId: string | null;
    pendingUpdateProposalIds: string[];
    isTragic: boolean;
  };
  headline: string;
  toneDirective: ToneDirective;
  forbiddenHumor: boolean;
  blocks: ScriptBlockV1[];
  sources: ScriptSourceRefV1[];
  evidences: ScriptEvidenceRefV1[];
  productionNotes: {
    lowerThirdText: string | null;
    cameraFramingHint: string | null;
    visualCues: string[];
  };
}

export interface ScriptBodyV1 {
  schemaVersion: "script-body-v1";
  editionId: string;
  editionCode: string;
  editionType: ScriptEditionType;
  targetDurationSec: number;
  rundownFingerprintSha256: string;
  editorialStateFingerprintSha256: string;
  generatedMode: ScriptGeneratedMode;
  changeReason: string;
  segments: ScriptSegmentV1[];
}

export interface EditionScriptHandoffV1 {
  contractVersion: "EditionScriptHandoffV1";
  generatedAt: string;
  handoffSha256: string;
  edition: {
    editionId: string;
    editionCode: string;
    title: string;
    editionType: ScriptEditionType;
    broadcastDate: string;
    targetPublishAt: string;
    targetDurationSec: number;
    totalRundownDurationSec: number;
  };
  approvals: {
    proposalApprovalId: string | null;
    proposalApprovedAt: string | null;
    proposalApprovedByAdminId: string | null;
    rundownApprovalId: string;
    rundownApprovedAt: string;
    rundownApprovedByAdminId: string;
    scriptApprovalId: string;
    scriptApprovedAt: string;
    scriptApprovedByAdminId: string;
  };
  script: {
    scriptVersionId: string;
    versionNumber: number;
    contentSha256: string;
    rundownFingerprintSha256: string;
    editorialStateFingerprintSha256: string;
  };
  segments: Array<{
    rundownSegmentId: string;
    position: number;
    slotRole: SlotRole;
    sectionKey: CanonicalCharacterSectionKey;
    coverageSectionKey: RundownSectionKey | null;
    coverageMode: CoverageMode;
    timing: {
      startSec: number;
      endSec: number;
      targetDurationSec: number;
      estimatedSpeechDurationSec: number;
      visualBufferSec: number;
    };
    character: {
      characterId: string;
      characterCode: OfficialCharacterCode;
      characterVersionId: string;
      characterVersionNumber: number;
      characterSpecSha256: string;
      doc06CompleteVerified: true;
      visualRefAssetId: string;
      model3dAssetId: string | null;
      voiceReferenceAssetId: string | null;
      voiceProfileSpec: VoiceProfileSpec;
      cameoCharacterVersionId: string | null;
    };
    scenery: {
      sceneryItemId: string | null;
      sceneryCode: string | null;
      sceneryVersionId: string | null;
      sceneryVersionNumber: number | null;
      scenerySpecSha256: string | null;
      sceneryApprovalId: string | null;
      sceneVisualMediaAssetId: string | null;
      sceneryModel3dAssetId: string | null;
      sceneryAdditionalRefAssetIds: string[];
      storageIsProductive: boolean;
    };
    editorialLineage: {
      newsItemId: string | null;
      dossierId: string | null;
      dossierCode: string | null;
      dossierVersionId: string | null;
      dossierVersionNumber: number | null;
      dossierVersionSha256: string | null;
      verificationReportId: string | null;
      verificationStatus: ScriptVerificationStatus | null;
      coverageProposalId: string | null;
      isTragic: boolean;
    };
    scriptSegment: {
      headline: string;
      toneDirective: ToneDirective;
      forbiddenHumor: boolean;
      blocks: ScriptBlockV1[];
      sources: ScriptSourceRefV1[];
      evidences: ScriptEvidenceRefV1[];
      productionNotes: {
        lowerThirdText: string | null;
        cameraFramingHint: string | null;
        visualCues: string[];
      };
    };
    segmentSha256: string;
    idempotencyKey: string;
  }>;
}

export interface RundownSegmentTimelineItem {
  rundownSegmentId: string;
  position: number;
  slotRole: SlotRole;
  targetDurationSec: number;
  startSec: number;
  endSec: number;
}

export interface RundownTimelineResult {
  items: RundownSegmentTimelineItem[];
  totalDurationSec: number;
  targetDurationSec: number;
  deltaSec: number;
  hasGaps: boolean;
  hasOverlaps: boolean;
  isExactTargetDuration: boolean;
  isApprovalReady: boolean;
}

export interface ScriptValidationIssue {
  code: string;
  severity: "error" | "warning";
  message: string;
  segmentId?: string;
  blockId?: string;
  httpStatus?: 409 | 422;
}

export interface ScriptValidationResult {
  valid: boolean;
  errors: ScriptValidationIssue[];
  warnings: ScriptValidationIssue[];
}

export interface EditionRecord {
  id: string;
  code: string;
  title: string;
  editionType: ScriptEditionType;
  broadcastDate: string;
  targetPublishAt: string;
  targetDurationSec: number;
  approvedCharacterCodes: OfficialCharacterCode[] | null;
  proposalGate: "not_required" | "awaiting_approval" | "approved" | "rejected";
  proposalApprovalId: string | null;
  rundownGate: "awaiting_approval" | "approved" | "rejected";
  rundownApprovalId: string | null;
  status: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RundownSegmentRecord {
  id: string;
  editionId: string;
  position: number;
  slotRole: SlotRole;
  sectionKey: string;
  coverageSectionKey: RundownSectionKey | null;
  coverageMode: CoverageMode;
  newsItemId: string | null;
  characterVersionId: string;
  characterCode?: OfficialCharacterCode;
  characterName?: string;
  cameoCharacterVersionId: string | null;
  targetDurationSec: number;
  editorialNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptVersionRecord {
  id: string;
  editionId: string;
  versionNumber: number;
  parentVersionId: string | null;
  scriptBody: ScriptBodyV1;
  contentSha256: string;
  lifecycleStatus:
    | "draft"
    | "awaiting_approval"
    | "approved"
    | "correction_requested"
    | "superseded";
  approvalGate: "awaiting_approval" | "approved" | "rejected";
  approvalId: string | null;
  createdBy: string | null;
  createdAt: string;
}
