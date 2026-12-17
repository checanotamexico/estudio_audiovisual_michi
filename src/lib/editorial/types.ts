export type PublicationGate = "awaiting_approval" | "approved" | "rejected";

export type ApprovalDecision =
  | "approved"
  | "rejected"
  | "revoked"
  | "exception_approved";

export type RecordableDecision = "approved" | "rejected" | "exception_approved";

export const EDITORIAL_APPROVAL_SCOPES = [
  "news_selection",
  "edition_proposal",
  "edition_rundown",
  "character_version",
  "script_version",
  "capsule_version",
  "deliverable_final",
  "approval_package",
  "qa_exception",
  "editorial_correction",
  "reply_draft",
] as const;

export type EditorialApprovalScope = (typeof EDITORIAL_APPROVAL_SCOPES)[number];

export const VERSIONED_APPROVAL_SCOPES = [
  "character_version",
  "script_version",
  "capsule_version",
  "deliverable_final",
] as const;

export type VersionedApprovalScope = (typeof VERSIONED_APPROVAL_SCOPES)[number];

export const HASH_BOUND_APPROVAL_SCOPES = [
  ...VERSIONED_APPROVAL_SCOPES,
  "approval_package",
] as const;

export type DeliverableKind = "assembled_newscast" | "channel_adaptation";

export type PlatformChannel =
  | "web"
  | "facebook"
  | "tiktok"
  | "youtube"
  | "instagram";

export type QaStatus =
  | "pending"
  | "passed"
  | "passed_with_warnings"
  | "failed_blocking"
  | "exception_approved";

export type EditionType =
  | "daily_regular"
  | "festive_special"
  | "extraordinary_special";

export type ProposalGate =
  | "not_required"
  | "awaiting_approval"
  | "approved"
  | "rejected";

export type PublicationStatus =
  | "prepared"
  | "authorized"
  | "dispatch_claimed"
  | "dispatching_http"
  | "reconciliation_required"
  | "published"
  | "published_after_revocation"
  | "retrying"
  | "error"
  | "cancelled";

export type EditorialActor =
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

export interface ApprovalPackageItemSnapshot {
  id: string;
  packageId: string;
  capsuleVersionId: string | null;
  deliverableVersionId: string | null;
  itemVersionNumber: number;
  itemSha256: string;
}

export interface ApprovalLedgerEntry {
  id: string;
  approvalScope: EditorialApprovalScope;
  targetEntityId: string;
  targetVersionNumber: number | null;
  targetSha256: string | null;
  decision: ApprovalDecision;
  decidedBy: string;
  decidedByName: string;
  decidedAt: string;
  rationale: string | null;
  revokesApprovalId: string | null;
  isActive: boolean;
  revokedByApprovalId: string | null;
  revokedAt: string | null;
  revocationRationale: string | null;
  enqueuedJobId?: string | null;
  enqueuedJobType?: "capsule_render" | "newscast_assemble" | null;
  regenerationMode?: "targeted" | "full" | null;
  enqueuedJobWarning?: string | null;
}

export interface QaCheckSummary {
  id: string;
  deliverableVersionId: string | null;
  checkCode: string;
  severity: "blocking" | "warning";
  result: "passed" | "failed" | "error";
  exceptionApprovalId: string | null;
  exceptionActive: boolean;
  executedAt: string;
}

export interface PublicationSummary {
  id: string;
  deliverableVersionId: string;
  targetId: string;
  channelCode: string;
  targetDisplayName: string;
  finalApprovalId: string;
  revocationApprovalId: string | null;
  status: PublicationStatus;
  postPublishRevocation: boolean;
  scheduledFor: string | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface PublicationTargetOption {
  id: string;
  channelCode: string;
  platform: PlatformChannel;
  displayName: string;
  formatContract: string;
  integrationStage: "designed" | "configured" | "tested" | "production";
  isActive: boolean;
}

export type EffectiveReviewStatus =
  | "pending"
  | "approved_active"
  | "rejected"
  | "revoked"
  | "superseded";

export type PublicationBlockCode =
  | "UNAUTHORIZED_ACTOR"
  | "WORKER_APPROVAL_FORBIDDEN"
  | "MISSING_FINAL_APPROVAL"
  | "VERSION_REJECTED"
  | "APPROVAL_REVOKED"
  | "APPROVAL_VERSION_MISMATCH"
  | "APPROVAL_HASH_MISMATCH"
  | "SUPERSEDED_BY_NEW_VERSION"
  | "INVALID_APPROVAL_SCOPE"
  | "BLOCKING_QA_UNRESOLVED"
  | "SPECIAL_PROPOSAL_UNAPPROVED"
  | "DOC06_GOVERNANCE_INVALID"
  | "INVALID_IDEMPOTENCY_KEY";

export type PublicationGateEvaluation =
  | {
      allowed: true;
      approvalId: string;
      deliverableVersionId: string;
      versionNumber: number;
      contentSha256: string;
      decidedBy: string;
      decidedAt: string;
    }
  | {
      allowed: false;
      code: PublicationBlockCode;
      reason: string;
      details?: Record<string, unknown>;
    };

export interface DeliverableVersionBase {
  id: string;
  editionId: string;
  editionCode: string;
  editionTitle: string;
  editionType: EditionType;
  broadcastDate: string;
  editionStatus: string;
  proposalGate: ProposalGate;
  deliverableKind: DeliverableKind;
  platformChannel: PlatformChannel | null;
  formatContract: string;
  versionNumber: number;
  parentVersionId: string | null;
  contentSha256: string;
  qaStatus: QaStatus;
  approvalGate: PublicationGate;
  finalApprovalId: string | null;
  createdAt: string;
}

export interface DeliverableActionEligibility {
  canApprove: boolean;
  approveBlockedReason: string | null;
  canReject: boolean;
  rejectBlockedReason: string | null;
  canRevoke: boolean;
  revokeBlockedReason: string | null;
}

export interface DeliverableReviewItem extends DeliverableVersionBase {
  streamKey: string;
  latestVersionId: string;
  latestVersionNumber: number;
  isLatestVersion: boolean;
  isSuperseded: boolean;
  supersededByVersionId: string | null;
  supersededByVersionNumber: number | null;
  activeApproval: ApprovalLedgerEntry | null;
  latestDecision: ApprovalLedgerEntry | null;
  decisionHistory: ApprovalLedgerEntry[];
  qaChecks: QaCheckSummary[];
  unresolvedBlockingQaCount: number;
  doc06Valid: boolean;
  publications: PublicationSummary[];
  effectiveReviewStatus: EffectiveReviewStatus;
  publicationGate: PublicationGateEvaluation;
  actions: DeliverableActionEligibility;
}

export interface ApprovalPackageReviewItem {
  id: string;
  editionId: string;
  editionCode: string;
  editionTitle: string;
  packageSha256: string | null;
  sealedAt: string | null;
  approvalGate: PublicationGate;
  approvalId: string | null;
  createdAt: string;
  items: ApprovalPackageItemSnapshot[];
  activeApproval: ApprovalLedgerEntry | null;
  latestDecision: ApprovalLedgerEntry | null;
}

export interface EditorialAuditEventItem {
  id: number;
  occurredAt: string;
  actorType: "admin" | "worker" | "system";
  actorId: string | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  versionRef: string | null;
  afterState: Record<string, unknown> | null;
  reason: string | null;
}

export interface ApprovalDashboardCounts {
  pendingDeliverables: number;
  approvedReadyToPublish: number;
  supersededVersions: number;
  rejectedOrRevoked: number;
  pendingPackages: number;
  totalDecisions: number;
}

export interface ApprovalDashboardSnapshot {
  status: "ready" | "error";
  errorMessage?: string;
  counts: ApprovalDashboardCounts;
  deliverables: DeliverableReviewItem[];
  packages: ApprovalPackageReviewItem[];
  ledger: ApprovalLedgerEntry[];
  auditEvents: EditorialAuditEventItem[];
  publicationTargets: PublicationTargetOption[];
}
