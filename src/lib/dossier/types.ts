import type {
  EditorialUpdateProposalRecord,
  UpdateMonitorPolicyRecord,
} from "@/lib/dossier/updates";
import type {
  DossierVerificationReportRecord,
  VerificationPolicyRecord,
} from "@/lib/dossier/verification";

export const REGION_SCOPES = [
  "mexico",
  "queretaro",
  "cdmx",
  "edomex",
  "internacional",
] as const;
export type RegionScope = (typeof REGION_SCOPES)[number];

export const DOSSIER_EDITORIAL_STATUSES = [
  "open",
  "in_verification",
  "verified_for_desk",
  "in_production",
  "corrected",
  "archived",
] as const;
export type DossierEditorialStatus = (typeof DOSSIER_EDITORIAL_STATUSES)[number];

export const DOSSIER_SOURCE_TYPES = [
  "official",
  "agency",
  "press",
  "rss",
  "web",
  "document",
  "testimony",
  "manual",
] as const;
export type DossierSourceType = (typeof DOSSIER_SOURCE_TYPES)[number];

export const SOURCE_RELIABILITY_TIERS = [
  "high",
  "standard",
  "requires_corroboration",
] as const;
export type SourceReliabilityTier = (typeof SOURCE_RELIABILITY_TIERS)[number];

export const SOURCE_AVAILABILITY_STATUSES = [
  "available",
  "changed",
  "unavailable",
  "archived",
] as const;
export type SourceAvailabilityStatus =
  (typeof SOURCE_AVAILABILITY_STATUSES)[number];

export const CLAIM_CLASSIFICATIONS = [
  "fact",
  "statement",
  "version",
  "opinion",
  "pending_verification",
] as const;
export type ClaimClassification = (typeof CLAIM_CLASSIFICATIONS)[number];

export const CLAIM_VERIFICATION_STATUSES = [
  "pending",
  "supported",
  "contradicted",
  "unconfirmed",
] as const;
export type ClaimVerificationStatus =
  (typeof CLAIM_VERIFICATION_STATUSES)[number];

export const EVIDENCE_TYPES = [
  "document",
  "official_release",
  "quote",
  "data_point",
  "media_clip",
  "web_capture",
  "other",
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

export const EVIDENCE_REVIEW_STATUSES = [
  "pending_review",
  "supports",
  "partial",
  "contradicts",
  "insufficient",
] as const;
export type EvidenceReviewStatus = (typeof EVIDENCE_REVIEW_STATUSES)[number];

export const VERIFICATION_RESULTS = [
  "corroborated",
  "unconfirmed",
  "contradicted",
] as const;
export type VerificationResult = (typeof VERIFICATION_RESULTS)[number];

export type DossierActor =
  | {
      kind: "human_admin";
      adminProfileId: string;
      authUserId: string;
      displayName: string;
      role: "admin";
      isActive: boolean;
    }
  | {
      kind: "worker" | "ai" | "system" | "service_role" | "anonymous";
      identifier?: string;
    }
  | {
      kind: "authenticated_non_admin";
      authUserId: string;
      role?: string;
      isActive?: boolean;
    };

export interface DossierSourceRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  editorialSourceId: string | null;
  sourceName: string;
  sourceUrl: string | null;
  sourceType: DossierSourceType;
  authorOrEntity: string | null;
  publishedAt: string | null;
  consultedAt: string;
  excerpt: string;
  reliabilityTier: SourceReliabilityTier;
  availabilityStatus: SourceAvailabilityStatus;
  editorNotes: string | null;
  recordedByAdminId: string | null;
  recordedByJobId: string | null;
  recordedByLabel: string;
  createdAt: string;
  updatedAt: string;
}

export interface DossierEvidenceRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  sourceId: string;
  sourceName: string;
  sourceUrl: string | null;
  claimId: string | null;
  evidenceType: EvidenceType;
  excerptOrData: string;
  mediaAssetId: string | null;
  reviewStatus: EvidenceReviewStatus;
  observations: string | null;
  reviewedByAdminId: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  recordedByJobId: string | null;
  createdAt: string;
}

export interface DossierClaimRecord {
  id: string;
  dossierId: string;
  newsItemId: string;
  claimText: string;
  classification: ClaimClassification;
  attribution: string | null;
  verificationStatus: ClaimVerificationStatus;
  editorNotes: string | null;
  createdByAdminId: string | null;
  createdByJobId: string | null;
  createdAt: string;
  updatedAt: string;
  linkedEvidenceCount: number;
  supportingEvidenceCount: number;
  contradictingEvidenceCount: number;
  hasVerifiedSupport: boolean;
  requiresEditorialReview: boolean;
}

export interface DossierVerificationRecord {
  id: string;
  newsItemId: string;
  dossierId: string | null;
  claimId: string | null;
  sourceId: string | null;
  sourceUrl: string;
  consultedAt: string;
  claimType: ClaimClassification;
  excerptSummary: string;
  verificationResult: VerificationResult;
  contrastedSourceIds: string[];
  agreementsSummary: string | null;
  contradictionsSummary: string | null;
  editorialCriteria: string | null;
  pendingItems: string | null;
  verifiedByJobId: string | null;
  verifiedByAdminId: string | null;
  reviewerLabel: string;
  isHumanReviewed: boolean;
  createdAt: string;
}

export interface DossierVersionRecord {
  id: string;
  dossierId: string;
  versionNumber: number;
  parentVersionId: string | null;
  title: string;
  summary: string;
  contextNotes: string | null;
  editorialStatus: DossierEditorialStatus;
  contentSha256: string;
  changeReason: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  isCurrent: boolean;
}

export interface DossierCorrectionRecord {
  id: string;
  newsItemId: string;
  dossierId: string | null;
  affectedPublicationId: string | null;
  correctedField: string | null;
  previousVersionId: string | null;
  previousVersionNumber: number | null;
  correctedVersionId: string | null;
  correctedVersionNumber: number | null;
  detectedUpdateSummary: string;
  proposedAction: string;
  correctionReason: string | null;
  status: "proposed" | "approved" | "applied" | "dismissed";
  approvalGate: "awaiting_approval" | "approved" | "rejected";
  approvalId: string | null;
  affectedEditionIds: string[];
  affectedCapsuleIds: string[];
  recordedBy: string | null;
  recordedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface DossierProductionEditionLink {
  editionId: string;
  editionCode: string;
  editionTitle: string;
  broadcastDate: string;
  editionStatus: string;
  segments: Array<{
    segmentId: string;
    position: number;
    sectionKey: string;
    slotRole: string;
    characterCode: string;
    characterName: string;
  }>;
  scripts: Array<{
    scriptVersionId: string;
    versionNumber: number;
    lifecycleStatus: string;
    approvalGate: string;
  }>;
  capsules: Array<{
    capsuleId: string;
    status: string;
    versions: Array<{
      capsuleVersionId: string;
      versionNumber: number;
      qaStatus: string;
      approvalGate: string;
    }>;
  }>;
  deliverables: Array<{
    deliverableVersionId: string;
    deliverableKind: string;
    platformChannel: string | null;
    versionNumber: number;
    approvalGate: string;
    finalApprovalId: string | null;
  }>;
  publications: Array<{
    publicationId: string;
    channelCode: string;
    status: string;
    publishedAt: string | null;
  }>;
}

export interface DossierAuditEvent {
  id: number;
  occurredAt: string;
  actorType: "admin" | "worker" | "system";
  actorId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  versionRef: string | null;
  reason: string | null;
}

export interface DossierIntegritySummary {
  totalSources: number;
  sourcesWithUrl: number;
  totalEvidences: number;
  pendingReviewEvidencesCount: number;
  totalClaims: number;
  factsCount: number;
  statementsCount: number;
  versionsCount: number;
  opinionsCount: number;
  pendingClaimsCount: number;
  supportedClaimsCount: number;
  contradictedClaimsCount: number;
  totalVerifications: number;
  contradictionsCount: number;
  pendingVerificationsCount: number;
  totalVersions: number;
  totalCorrections: number;
  hasPendingVerifications: boolean;
  hasContradictions: boolean;
  warnings: string[];
  /** Regla de negocio #10: el expediente nunca publica directamente (delegado a US-008). */
  canPublishDirectly: false;
}

export interface DossierCore {
  id: string;
  newsItemId: string;
  dossierCode: string;
  title: string;
  summary: string;
  category: string;
  regionScope: RegionScope;
  editorialStatus: DossierEditorialStatus;
  contextNotes: string | null;
  currentVersionNumber: number;
  currentVersionSha256: string;
  ownerAdminId: string;
  ownerAdminName: string;
  newsLifecycleStatus: string;
  newsSelectionGate: "awaiting_approval" | "approved" | "rejected";
  newsSelectionApprovalId: string | null;
  isTragic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DossierSummaryItem extends DossierCore {
  counts: {
    sources: number;
    evidences: number;
    claims: number;
    pendingClaims: number;
    contradictions: number;
    corrections: number;
    linkedEditions: number;
  };
  hasPendingVerifications: boolean;
  hasContradictions: boolean;
}

export interface UnassignedNewsOption {
  id: string;
  title: string;
  summary: string;
  regionScope: RegionScope;
  suggestedSectionKey: string | null;
  lifecycleStatus: string;
  createdAt: string;
}

export interface DossierListSnapshot {
  status: "ready" | "error";
  errorMessage?: string;
  dossiers: DossierSummaryItem[];
  unassignedNews: UnassignedNewsOption[];
  totals: {
    totalDossiers: number;
    withPendingVerifications: number;
    withContradictions: number;
    correctedDossiers: number;
    linkedToProduction: number;
  };
}

export interface DossierDetailSnapshot {
  status: "ready" | "not_found" | "error";
  errorMessage?: string;
  dossier: DossierCore | null;
  sources: DossierSourceRecord[];
  claims: DossierClaimRecord[];
  evidences: DossierEvidenceRecord[];
  verifications: DossierVerificationRecord[];
  verificationReports?: DossierVerificationReportRecord[];
  activeVerificationPolicy?: VerificationPolicyRecord | null;
  verificationPolicyHistory?: VerificationPolicyRecord[];
  updateProposals?: EditorialUpdateProposalRecord[];
  activeUpdatePolicy?: UpdateMonitorPolicyRecord | null;
  updatePolicyHistory?: UpdateMonitorPolicyRecord[];
  versions: DossierVersionRecord[];
  corrections: DossierCorrectionRecord[];
  productionEditions: DossierProductionEditionLink[];
  auditEvents: DossierAuditEvent[];
  integrity: DossierIntegritySummary | null;
}
