import "server-only";
import { createHash } from "node:crypto";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  assertHumanDossierEditor,
  buildDossierCode,
  evaluateClaimSupport,
  evaluateDossierIntegritySummary,
} from "@/lib/dossier/rules";
import type {
  ClaimClassification,
  ClaimVerificationStatus,
  DossierActor,
  DossierAuditEvent,
  DossierClaimRecord,
  DossierCore,
  DossierCorrectionRecord,
  DossierDetailSnapshot,
  DossierEditorialStatus,
  DossierEvidenceRecord,
  DossierListSnapshot,
  DossierProductionEditionLink,
  DossierSourceRecord,
  DossierSourceType,
  DossierSummaryItem,
  DossierVerificationRecord,
  DossierVersionRecord,
  EvidenceReviewStatus,
  EvidenceType,
  RegionScope,
  SourceAvailabilityStatus,
  SourceReliabilityTier,
  UnassignedNewsOption,
  VerificationResult,
} from "@/lib/dossier/types";
import {
  addDossierClaimSchema,
  addDossierEvidenceSchema,
  addDossierSourceSchema,
  addDossierVerificationSchema,
  createDossierCorrectionSchema,
  createDossierSchema,
  createDossierVersionSchema,
  mapDossierDbError,
  type AddDossierClaimInput,
  type AddDossierEvidenceInput,
  type AddDossierSourceInput,
  type AddDossierVerificationInput,
  type CreateDossierCorrectionInput,
  type CreateDossierInput,
  type CreateDossierVersionInput,
  type PostgresLikeError,
} from "@/lib/dossier/validation";
import { assertServerEnvironment } from "@/lib/env.server";
import {
  mapUpdateMonitorPolicyRow,
  mapUpdateProposalRow,
  type DbEditorialUpdateProposalRow,
  type DbUpdateMonitorPolicyRow,
} from "@/lib/dossier/updates-server";
import {
  mapVerificationPolicyRow,
  mapVerificationReportRow,
  type DbDossierVerificationReportRow,
  type DbVerificationPolicyRow,
} from "@/lib/dossier/verification-server";

// =============================================================================
// Tipos de filas PostgreSQL (esquema public, migraciones 0001-0013)
// =============================================================================

export interface DbNewsItemRow {
  id: string;
  title: string;
  summary: string;
  region_scope: RegionScope;
  suggested_section_key: string | null;
  is_tragic: boolean;
  lifecycle_status: string;
  selection_gate: "awaiting_approval" | "approved" | "rejected";
  selection_approval_id: string | null;
  content_sha256: string;
  created_at: string;
}

export interface DbEditorialDossierRow {
  id: string;
  news_item_id: string;
  dossier_code: string;
  title: string;
  summary: string;
  category: string;
  region_scope: RegionScope;
  editorial_status: DossierEditorialStatus;
  context_notes: string | null;
  current_version_number: number;
  current_version_sha256: string;
  owner_admin_id: string;
  created_at: string;
  updated_at: string;
}

export interface DbDossierVersionRow {
  id: string;
  dossier_id: string;
  version_number: number;
  parent_version_id: string | null;
  title: string;
  summary: string;
  context_notes: string | null;
  editorial_status: DossierEditorialStatus;
  snapshot_payload: Record<string, unknown>;
  content_sha256: string;
  change_reason: string;
  created_by: string;
  created_at: string;
}

export interface DbDossierSourceRow {
  id: string;
  dossier_id: string;
  news_item_id: string;
  editorial_source_id: string | null;
  source_name: string;
  source_url: string | null;
  source_type: DossierSourceType;
  author_or_entity: string | null;
  published_at: string | null;
  consulted_at: string;
  excerpt: string;
  reliability_tier: SourceReliabilityTier;
  availability_status: SourceAvailabilityStatus;
  editor_notes: string | null;
  recorded_by_admin_id: string | null;
  recorded_by_job_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbDossierClaimRow {
  id: string;
  dossier_id: string;
  news_item_id: string;
  claim_text: string;
  classification: ClaimClassification;
  attribution: string | null;
  verification_status: ClaimVerificationStatus;
  editor_notes: string | null;
  created_by_admin_id: string | null;
  created_by_job_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbDossierEvidenceRow {
  id: string;
  dossier_id: string;
  news_item_id: string;
  source_id: string;
  claim_id: string | null;
  evidence_type: EvidenceType;
  excerpt_or_data: string;
  media_asset_id: string | null;
  review_status: EvidenceReviewStatus;
  observations: string | null;
  reviewed_by_admin_id: string | null;
  reviewed_at: string | null;
  recorded_by_job_id: string | null;
  created_at: string;
}

export interface DbNewsVerificationRow {
  id: string;
  news_item_id: string;
  dossier_id: string | null;
  claim_id: string | null;
  source_id: string | null;
  source_url: string;
  consulted_at: string;
  claim_type: ClaimClassification;
  excerpt_summary: string;
  verification_result: VerificationResult;
  contrasted_source_ids: string[] | null;
  agreements_summary: string | null;
  contradictions_summary: string | null;
  editorial_criteria: string | null;
  pending_items: string | null;
  verified_by_job_id: string | null;
  verified_by_admin_id: string | null;
  created_at: string;
}

export interface DbEditorialCorrectionRow {
  id: string;
  news_item_id: string;
  dossier_id: string | null;
  affected_publication_id: string | null;
  corrected_field: string | null;
  previous_version_id: string | null;
  corrected_version_id: string | null;
  detected_update_summary: string;
  proposed_action: string;
  correction_reason: string | null;
  status: "proposed" | "approved" | "applied" | "dismissed";
  approval_gate: "awaiting_approval" | "approved" | "rejected";
  approval_id: string | null;
  affected_edition_ids: string[] | null;
  affected_capsule_ids: string[] | null;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbRundownSegmentRow {
  id: string;
  edition_id: string;
  position: number;
  slot_role: string;
  section_key: string;
  news_item_id: string | null;
  character_version_id: string;
}

export interface DbEditionMinimalRow {
  id: string;
  code: string;
  title: string;
  broadcast_date: string;
  status: string;
}

export interface DbCharacterVersionMinimalRow {
  id: string;
  character_id: string;
}

export interface DbCharacterMinimalRow {
  id: string;
  code: string;
  name: string;
}

export interface DbScriptVersionMinimalRow {
  id: string;
  edition_id: string;
  version_number: number;
  lifecycle_status: string;
  approval_gate: string;
}

export interface DbCapsuleMinimalRow {
  id: string;
  edition_id: string;
  rundown_segment_id: string;
  status: string;
}

export interface DbCapsuleVersionMinimalRow {
  id: string;
  capsule_id: string;
  version_number: number;
  qa_status: string;
  approval_gate: string;
}

export interface DbDeliverableMinimalRow {
  id: string;
  edition_id: string;
  deliverable_kind: string;
  platform_channel: string | null;
  version_number: number;
  approval_gate: string;
  final_approval_id: string | null;
}

export interface DbPublicationMinimalRow {
  id: string;
  deliverable_version_id: string;
  target_id: string;
  status: string;
  published_at: string | null;
}

export interface DbPublicationTargetMinimalRow {
  id: string;
  channel_code: string;
}

export interface DbAdminProfileMinimalRow {
  id: string;
  display_name: string;
}

export interface DbAuditEventMinimalRow {
  id: number;
  occurred_at: string;
  actor_type: "admin" | "worker" | "system";
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  version_ref: string | null;
  reason: string | null;
}

interface QueryResult<T> {
  data: T | null;
  error: PostgresLikeError | null;
}

interface SelectChain<T> extends PromiseLike<QueryResult<T[]>> {
  eq(column: string, value: unknown): SelectChain<T>;
  in(column: string, values: unknown[]): SelectChain<T>;
  order(column: string, options?: { ascending?: boolean }): SelectChain<T>;
  limit(count: number): SelectChain<T>;
  maybeSingle(): PromiseLike<QueryResult<T>>;
}

interface InsertChain<T> extends PromiseLike<QueryResult<T>> {
  select(columns?: string): {
    single(): PromiseLike<QueryResult<T>>;
    maybeSingle(): PromiseLike<QueryResult<T>>;
  };
}

interface UpdateChain<T> extends PromiseLike<QueryResult<T>> {
  eq(column: string, value: unknown): UpdateChain<T>;
  select(columns?: string): {
    single(): PromiseLike<QueryResult<T>>;
    maybeSingle(): PromiseLike<QueryResult<T>>;
  };
}

export interface DossierSupabaseClient {
  from(table: string): {
    select(columns: string): SelectChain<unknown>;
    insert(values: Record<string, unknown>): InsertChain<unknown>;
    update(values: Record<string, unknown>): UpdateChain<unknown>;
  };
}

export type DossierServiceResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      statusCode: number;
      code: string;
      message: string;
    };

export function toHumanDossierActor(
  session: AuthenticatedAdminSession,
): DossierActor {
  return {
    kind: "human_admin",
    adminProfileId: session.profile.id,
    authUserId: session.userId,
    displayName: session.profile.displayName,
    role: session.profile.role,
    isActive: session.profile.isActive,
  };
}

const FORBIDDEN_AUTOMATION_HEADERS = [
  "x-worker-id",
  "x-ai-agent",
  "x-service-role",
  "x-supabase-service-role",
] as const;

export function detectForbiddenDossierAutomationHeaders(headers: Headers): {
  forbidden: boolean;
  reason: string | null;
} {
  for (const headerName of FORBIDDEN_AUTOMATION_HEADERS) {
    const val = headers.get(headerName);
    if (val && val.trim().length > 0) {
      return {
        forbidden: true,
        reason:
          "Los procesos automáticos, workers o agentes de IA no pueden operar expedientes como administrador humano.",
      };
    }
  }

  const declaredActor = headers.get("x-actor-type")?.trim().toLowerCase();
  if (
    declaredActor &&
    (declaredActor === "worker" ||
      declaredActor === "ai" ||
      declaredActor === "system" ||
      declaredActor === "service_role")
  ) {
    return {
      forbidden: true,
      reason:
        "Un worker o proceso de IA no puede registrar decisiones humanas ni suplantar al administrador editorial.",
    };
  }

  return { forbidden: false, reason: null };
}

export function computeDossierSnapshotSha256(payload: Record<string, unknown>): string {
  const orderedKeys = Object.keys(payload).sort();
  const canonical: Record<string, unknown> = {};
  for (const key of orderedKeys) {
    canonical[key] = payload[key] ?? null;
  }
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

async function recordDossierAuditBestEffort(
  client: DossierSupabaseClient,
  params: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    versionRef?: string | null;
    afterState?: Record<string, unknown> | null;
    reason: string;
  },
): Promise<void> {
  try {
    await client.from("audit_events").insert({
      actor_type: "admin",
      actor_id: params.actorId,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId,
      version_ref: params.versionRef ?? null,
      after_state: params.afterState ?? null,
      reason: params.reason,
    });
  } catch {
    // No ocultar el resultado principal si falla la bitácora complementaria.
  }
}

/**
 * Consulta la lista de expedientes editoriales y noticias aún sin expediente asignado.
 */
export async function listEditorialDossiers(
  client: DossierSupabaseClient,
): Promise<DossierListSnapshot> {
  assertServerEnvironment("listEditorialDossiers");

  try {
    const [
      dossiersRes,
      newsRes,
      sourcesRes,
      evidencesRes,
      claimsRes,
      verificationsRes,
      correctionsRes,
      segmentsRes,
      adminsRes,
    ] = await Promise.all([
      client
        .from("editorial_dossiers")
        .select(
          "id, news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256, owner_admin_id, created_at, updated_at",
        )
        .order("updated_at", { ascending: false })
        .limit(100),
      client
        .from("news_items")
        .select(
          "id, title, summary, region_scope, suggested_section_key, is_tragic, lifecycle_status, selection_gate, selection_approval_id, content_sha256, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(100),
      client
        .from("editorial_dossier_sources")
        .select("id, dossier_id")
        .limit(500),
      client
        .from("editorial_dossier_evidences")
        .select("id, dossier_id, claim_id, review_status, reviewed_by_admin_id")
        .limit(500),
      client
        .from("editorial_dossier_claims")
        .select("id, dossier_id, classification, verification_status")
        .limit(500),
      client
        .from("news_verifications")
        .select(
          "id, news_item_id, dossier_id, claim_id, verification_result, contradictions_summary, verified_by_admin_id, pending_items",
        )
        .limit(500),
      client
        .from("editorial_corrections")
        .select("id, news_item_id, dossier_id")
        .limit(500),
      client
        .from("rundown_segments")
        .select("id, edition_id, news_item_id")
        .limit(500),
      client.from("admin_profiles").select("id, display_name").limit(10),
    ]);

    const firstError =
      dossiersRes.error ??
      newsRes.error ??
      sourcesRes.error ??
      evidencesRes.error ??
      claimsRes.error ??
      verificationsRes.error ??
      correctionsRes.error ??
      segmentsRes.error ??
      adminsRes.error;

    if (firstError) {
      return {
        status: "error",
        errorMessage: mapDossierDbError(firstError).message,
        dossiers: [],
        unassignedNews: [],
        totals: {
          totalDossiers: 0,
          withPendingVerifications: 0,
          withContradictions: 0,
          correctedDossiers: 0,
          linkedToProduction: 0,
        },
      };
    }

    const dbDossiers = (dossiersRes.data ?? []) as DbEditorialDossierRow[];
    const dbNews = (newsRes.data ?? []) as DbNewsItemRow[];
    const dbSources = (sourcesRes.data ?? []) as Array<{ id: string; dossier_id: string }>;
    const dbEvidences = (evidencesRes.data ?? []) as Array<{
      id: string;
      dossier_id: string;
      claim_id: string | null;
      review_status: EvidenceReviewStatus;
      reviewed_by_admin_id: string | null;
    }>;
    const dbClaims = (claimsRes.data ?? []) as Array<{
      id: string;
      dossier_id: string;
      classification: ClaimClassification;
      verification_status: ClaimVerificationStatus;
    }>;
    const dbVerifications = (verificationsRes.data ?? []) as Array<{
      id: string;
      news_item_id: string;
      dossier_id: string | null;
      claim_id: string | null;
      verification_result: VerificationResult;
      contradictions_summary: string | null;
      verified_by_admin_id: string | null;
      pending_items: string | null;
    }>;
    const dbCorrections = (correctionsRes.data ?? []) as Array<{
      id: string;
      news_item_id: string;
      dossier_id: string | null;
    }>;
    const dbSegments = (segmentsRes.data ?? []) as Array<{
      id: string;
      edition_id: string;
      news_item_id: string | null;
    }>;
    const dbAdmins = (adminsRes.data ?? []) as DbAdminProfileMinimalRow[];

    const adminNameById = new Map(dbAdmins.map((a) => [a.id, a.display_name]));
    const newsById = new Map(dbNews.map((n) => [n.id, n]));
    const assignedNewsIds = new Set(dbDossiers.map((d) => d.news_item_id));

    const dossiers: DossierSummaryItem[] = dbDossiers.map((row) => {
      const news = newsById.get(row.news_item_id);
      const sources = dbSources.filter((s) => s.dossier_id === row.id);
      const evidences = dbEvidences.filter((e) => e.dossier_id === row.id);
      const claims = dbClaims.filter((c) => c.dossier_id === row.id);
      const verifications = dbVerifications.filter(
        (v) => v.dossier_id === row.id || v.news_item_id === row.news_item_id,
      );
      const corrections = dbCorrections.filter(
        (c) => c.dossier_id === row.id || c.news_item_id === row.news_item_id,
      );
      const linkedEditionIds = new Set(
        dbSegments
          .filter((seg) => seg.news_item_id === row.news_item_id)
          .map((seg) => seg.edition_id),
      );

      const pendingClaims = claims.filter((c) => {
        const support = evaluateClaimSupport(
          {
            id: c.id,
            classification: c.classification,
            verificationStatus: c.verification_status,
          },
          evidences.map((e) => ({
            claimId: e.claim_id,
            reviewStatus: e.review_status,
            reviewedByAdminId: e.reviewed_by_admin_id,
          })),
          verifications.map((v) => ({
            claimId: v.claim_id,
            verificationResult: v.verification_result,
            verifiedByAdminId: v.verified_by_admin_id,
          })),
        );
        return support.requiresEditorialReview;
      }).length;

      const contradictions =
        verifications.filter(
          (v) =>
            v.verification_result === "contradicted" ||
            Boolean(v.contradictions_summary?.trim()),
        ).length +
        evidences.filter((e) => e.review_status === "contradicts").length;

      const hasPendingVerifications =
        sources.length === 0 ||
        pendingClaims > 0 ||
        evidences.some((e) => e.review_status === "pending_review") ||
        verifications.some(
          (v) =>
            v.verification_result === "unconfirmed" ||
            v.verified_by_admin_id === null ||
            Boolean(v.pending_items?.trim()),
        );

      return {
        id: row.id,
        newsItemId: row.news_item_id,
        dossierCode: row.dossier_code,
        title: row.title,
        summary: row.summary,
        category: row.category,
        regionScope: row.region_scope,
        editorialStatus: row.editorial_status,
        contextNotes: row.context_notes,
        currentVersionNumber: row.current_version_number,
        currentVersionSha256: row.current_version_sha256,
        ownerAdminId: row.owner_admin_id,
        ownerAdminName: adminNameById.get(row.owner_admin_id) ?? "Administrador editorial",
        newsLifecycleStatus: news?.lifecycle_status ?? "detected",
        newsSelectionGate: news?.selection_gate ?? "awaiting_approval",
        newsSelectionApprovalId: news?.selection_approval_id ?? null,
        isTragic: news?.is_tragic ?? false,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        counts: {
          sources: sources.length,
          evidences: evidences.length,
          claims: claims.length,
          pendingClaims,
          contradictions,
          corrections: corrections.length,
          linkedEditions: linkedEditionIds.size,
        },
        hasPendingVerifications,
        hasContradictions: contradictions > 0,
      };
    });

    const unassignedNews: UnassignedNewsOption[] = dbNews
      .filter((n) => !assignedNewsIds.has(n.id))
      .map((n) => ({
        id: n.id,
        title: n.title,
        summary: n.summary,
        regionScope: n.region_scope,
        suggestedSectionKey: n.suggested_section_key,
        lifecycleStatus: n.lifecycle_status,
        createdAt: n.created_at,
      }));

    return {
      status: "ready",
      dossiers,
      unassignedNews,
      totals: {
        totalDossiers: dossiers.length,
        withPendingVerifications: dossiers.filter((d) => d.hasPendingVerifications).length,
        withContradictions: dossiers.filter((d) => d.hasContradictions).length,
        correctedDossiers: dossiers.filter(
          (d) => d.editorialStatus === "corrected" || d.counts.corrections > 0,
        ).length,
        linkedToProduction: dossiers.filter((d) => d.counts.linkedEditions > 0).length,
      },
    };
  } catch {
    return {
      status: "error",
      errorMessage: "No fue posible consultar los expedientes editoriales desde Supabase.",
      dossiers: [],
      unassignedNews: [],
      totals: {
        totalDossiers: 0,
        withPendingVerifications: 0,
        withContradictions: 0,
        correctedDossiers: 0,
        linkedToProduction: 0,
      },
    };
  }
}

/**
 * Carga el detalle integral del expediente editorial, incluyendo fuentes, afirmaciones,
 * evidencias, verificaciones, versiones, correcciones, trazabilidad audiovisual y auditoría.
 */
export async function getEditorialDossierDetail(
  client: DossierSupabaseClient,
  dossierId: string,
): Promise<DossierDetailSnapshot> {
  assertServerEnvironment("getEditorialDossierDetail");

  try {
    const dossierRes = await client
      .from("editorial_dossiers")
      .select(
        "id, news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256, owner_admin_id, created_at, updated_at",
      )
      .eq("id", dossierId)
      .maybeSingle();

    if (dossierRes.error) {
      return {
        status: "error",
        errorMessage: mapDossierDbError(dossierRes.error).message,
        dossier: null,
        sources: [],
        claims: [],
        evidences: [],
        verifications: [],
        versions: [],
        corrections: [],
        productionEditions: [],
        auditEvents: [],
        integrity: null,
      };
    }

    const dossierRow = dossierRes.data as DbEditorialDossierRow | null;
    if (!dossierRow) {
      return {
        status: "not_found",
        dossier: null,
        sources: [],
        claims: [],
        evidences: [],
        verifications: [],
        versions: [],
        corrections: [],
        productionEditions: [],
        auditEvents: [],
        integrity: null,
      };
    }

    const [
      newsRes,
      sourcesRes,
      claimsRes,
      evidencesRes,
      verificationsRes,
      versionsRes,
      correctionsRes,
      segmentsRes,
      adminsRes,
      auditRes,
      verificationReportsRes,
      verificationPoliciesRes,
      updateProposalsRes,
      updatePoliciesRes,
    ] = await Promise.all([
      client
        .from("news_items")
        .select(
          "id, title, summary, region_scope, suggested_section_key, is_tragic, lifecycle_status, selection_gate, selection_approval_id, content_sha256, created_at",
        )
        .eq("id", dossierRow.news_item_id)
        .maybeSingle(),
      client
        .from("editorial_dossier_sources")
        .select(
          "id, dossier_id, news_item_id, editorial_source_id, source_name, source_url, source_type, author_or_entity, published_at, consulted_at, excerpt, reliability_tier, availability_status, editor_notes, recorded_by_admin_id, recorded_by_job_id, created_at, updated_at",
        )
        .eq("dossier_id", dossierRow.id)
        .order("consulted_at", { ascending: false }),
      client
        .from("editorial_dossier_claims")
        .select(
          "id, dossier_id, news_item_id, claim_text, classification, attribution, verification_status, editor_notes, created_by_admin_id, created_by_job_id, created_at, updated_at",
        )
        .eq("dossier_id", dossierRow.id)
        .order("created_at", { ascending: false }),
      client
        .from("editorial_dossier_evidences")
        .select(
          "id, dossier_id, news_item_id, source_id, claim_id, evidence_type, excerpt_or_data, media_asset_id, review_status, observations, reviewed_by_admin_id, reviewed_at, recorded_by_job_id, created_at",
        )
        .eq("dossier_id", dossierRow.id)
        .order("created_at", { ascending: false }),
      client
        .from("news_verifications")
        .select(
          "id, news_item_id, dossier_id, claim_id, source_id, source_url, consulted_at, claim_type, excerpt_summary, verification_result, contrasted_source_ids, agreements_summary, contradictions_summary, editorial_criteria, pending_items, verified_by_job_id, verified_by_admin_id, created_at",
        )
        .eq("news_item_id", dossierRow.news_item_id)
        .order("consulted_at", { ascending: false }),
      client
        .from("editorial_dossier_versions")
        .select(
          "id, dossier_id, version_number, parent_version_id, title, summary, context_notes, editorial_status, snapshot_payload, content_sha256, change_reason, created_by, created_at",
        )
        .eq("dossier_id", dossierRow.id)
        .order("version_number", { ascending: false }),
      client
        .from("editorial_corrections")
        .select(
          "id, news_item_id, dossier_id, affected_publication_id, corrected_field, previous_version_id, corrected_version_id, detected_update_summary, proposed_action, correction_reason, status, approval_gate, approval_id, affected_edition_ids, affected_capsule_ids, recorded_by, created_at, updated_at",
        )
        .eq("news_item_id", dossierRow.news_item_id)
        .order("created_at", { ascending: false }),
      client
        .from("rundown_segments")
        .select(
          "id, edition_id, position, slot_role, section_key, news_item_id, character_version_id",
        )
        .eq("news_item_id", dossierRow.news_item_id)
        .order("position", { ascending: true }),
      client.from("admin_profiles").select("id, display_name").limit(10),
      client
        .from("audit_events")
        .select(
          "id, occurred_at, actor_type, actor_id, action, entity_type, entity_id, version_ref, reason",
        )
        .in("entity_id", [dossierRow.id, dossierRow.news_item_id])
        .order("occurred_at", { ascending: false })
        .limit(60),
      client
        .from("dossier_verification_reports")
        .select(
          "id, dossier_id, news_item_id, report_version, parent_report_id, trigger_mode, policy_id, policy_version, news_content_sha256, verification_status, independent_sources_count, minimum_sources_required, sources_consulted, claims_report, inconsistencies, summary, insufficient_reason, report_payload, provider_config_id, provider_code, model_name, cost_usd, generated_by_actor_type, generated_by_admin_id, generated_by_job_id, created_at",
        )
        .eq("dossier_id", dossierRow.id)
        .order("report_version", { ascending: false })
        .limit(30),
      client
        .from("editorial_verification_policies")
        .select(
          "id, version_number, is_active, min_composite_priority, min_social_impact, min_independent_sources, require_url_resolution, change_reason, created_by, created_at",
        )
        .order("version_number", { ascending: false })
        .limit(20),
      client
        .from("editorial_update_proposals")
        .select(
          "id, dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status, update_kind, impact_level, relevance_score, proposal_status, dismissal_reason, source_name, source_url, consulted_at, is_original_source_correction, before_snapshot, proposed_after_snapshot, diff_entries, affected_publications, affected_versions_summary, proposal_payload, provider_config_id, provider_code, model_name, cost_usd, detected_by_actor_type, detected_by_admin_id, detected_by_job_id, decision_notes, decided_by_admin_id, decided_at, applied_version_id, editorial_correction_id, created_at, updated_at",
        )
        .eq("dossier_id", dossierRow.id)
        .order("created_at", { ascending: false })
        .limit(30),
      client
        .from("editorial_update_monitor_policies")
        .select(
          "id, version_number, is_active, min_relevance_score, monitored_lifecycle_statuses, auto_flag_source_corrections, change_reason, created_by, created_at",
        )
        .order("version_number", { ascending: false })
        .limit(20),
    ]);

    const queryError =
      newsRes.error ??
      sourcesRes.error ??
      claimsRes.error ??
      evidencesRes.error ??
      verificationsRes.error ??
      versionsRes.error ??
      correctionsRes.error ??
      segmentsRes.error ??
      adminsRes.error ??
      auditRes.error;

    if (queryError) {
      return {
        status: "error",
        errorMessage: mapDossierDbError(queryError).message,
        dossier: null,
        sources: [],
        claims: [],
        evidences: [],
        verifications: [],
        versions: [],
        corrections: [],
        productionEditions: [],
        auditEvents: [],
        integrity: null,
      };
    }

    const newsRow = newsRes.data as DbNewsItemRow | null;
    const dbSources = (sourcesRes.data ?? []) as DbDossierSourceRow[];
    const dbClaims = (claimsRes.data ?? []) as DbDossierClaimRow[];
    const dbEvidences = (evidencesRes.data ?? []) as DbDossierEvidenceRow[];
    const dbVerifications = (verificationsRes.data ?? []) as DbNewsVerificationRow[];
    const dbVersions = (versionsRes.data ?? []) as DbDossierVersionRow[];
    const dbCorrections = (correctionsRes.data ?? []) as DbEditorialCorrectionRow[];
    const dbSegments = (segmentsRes.data ?? []) as DbRundownSegmentRow[];
    const dbAdmins = (adminsRes.data ?? []) as DbAdminProfileMinimalRow[];
    const dbAudit = (auditRes.data ?? []) as DbAuditEventMinimalRow[];

    const adminNameById = new Map(dbAdmins.map((a) => [a.id, a.display_name]));

    const dossier: DossierCore = {
      id: dossierRow.id,
      newsItemId: dossierRow.news_item_id,
      dossierCode: dossierRow.dossier_code,
      title: dossierRow.title,
      summary: dossierRow.summary,
      category: dossierRow.category,
      regionScope: dossierRow.region_scope,
      editorialStatus: dossierRow.editorial_status,
      contextNotes: dossierRow.context_notes,
      currentVersionNumber: dossierRow.current_version_number,
      currentVersionSha256: dossierRow.current_version_sha256,
      ownerAdminId: dossierRow.owner_admin_id,
      ownerAdminName:
        adminNameById.get(dossierRow.owner_admin_id) ?? "Administrador editorial",
      newsLifecycleStatus: newsRow?.lifecycle_status ?? "detected",
      newsSelectionGate: newsRow?.selection_gate ?? "awaiting_approval",
      newsSelectionApprovalId: newsRow?.selection_approval_id ?? null,
      isTragic: newsRow?.is_tragic ?? false,
      createdAt: dossierRow.created_at,
      updatedAt: dossierRow.updated_at,
    };

    const sources: DossierSourceRecord[] = dbSources.map((s) => ({
      id: s.id,
      dossierId: s.dossier_id,
      newsItemId: s.news_item_id,
      editorialSourceId: s.editorial_source_id,
      sourceName: s.source_name,
      sourceUrl: s.source_url,
      sourceType: s.source_type,
      authorOrEntity: s.author_or_entity,
      publishedAt: s.published_at,
      consultedAt: s.consulted_at,
      excerpt: s.excerpt,
      reliabilityTier: s.reliability_tier,
      availabilityStatus: s.availability_status,
      editorNotes: s.editor_notes,
      recordedByAdminId: s.recorded_by_admin_id,
      recordedByJobId: s.recorded_by_job_id,
      recordedByLabel: s.recorded_by_admin_id
        ? adminNameById.get(s.recorded_by_admin_id) ?? "Administrador editorial"
        : s.recorded_by_job_id
          ? "Propuesta automatizada (worker)"
          : "Registro editorial",
      createdAt: s.created_at,
      updatedAt: s.updated_at,
    }));

    const sourceById = new Map(sources.map((s) => [s.id, s]));

    const evidences: DossierEvidenceRecord[] = dbEvidences.map((e) => {
      const src = sourceById.get(e.source_id);
      return {
        id: e.id,
        dossierId: e.dossier_id,
        newsItemId: e.news_item_id,
        sourceId: e.source_id,
        sourceName: src?.sourceName ?? "Fuente registrada",
        sourceUrl: src?.sourceUrl ?? null,
        claimId: e.claim_id,
        evidenceType: e.evidence_type,
        excerptOrData: e.excerpt_or_data,
        mediaAssetId: e.media_asset_id,
        reviewStatus: e.review_status,
        observations: e.observations,
        reviewedByAdminId: e.reviewed_by_admin_id,
        reviewedByName: e.reviewed_by_admin_id
          ? adminNameById.get(e.reviewed_by_admin_id) ?? "Administrador editorial"
          : null,
        reviewedAt: e.reviewed_at,
        recordedByJobId: e.recorded_by_job_id,
        createdAt: e.created_at,
      };
    });

    const verifications: DossierVerificationRecord[] = dbVerifications.map((v) => ({
      id: v.id,
      newsItemId: v.news_item_id,
      dossierId: v.dossier_id,
      claimId: v.claim_id,
      sourceId: v.source_id,
      sourceUrl: v.source_url,
      consultedAt: v.consulted_at,
      claimType: v.claim_type,
      excerptSummary: v.excerpt_summary,
      verificationResult: v.verification_result,
      contrastedSourceIds: v.contrasted_source_ids ?? [],
      agreementsSummary: v.agreements_summary,
      contradictionsSummary: v.contradictions_summary,
      editorialCriteria: v.editorial_criteria,
      pendingItems: v.pending_items,
      verifiedByJobId: v.verified_by_job_id,
      verifiedByAdminId: v.verified_by_admin_id,
      reviewerLabel: v.verified_by_admin_id
        ? adminNameById.get(v.verified_by_admin_id) ?? "Administrador editorial"
        : v.verified_by_job_id
          ? "Propuesta IA / worker (pendiente validación humana)"
          : "Sin revisor asignado",
      isHumanReviewed: v.verified_by_admin_id !== null,
      createdAt: v.created_at,
    }));

    const claims: DossierClaimRecord[] = dbClaims.map((c) => {
      const support = evaluateClaimSupport(
        {
          id: c.id,
          classification: c.classification,
          verificationStatus: c.verification_status,
        },
        evidences,
        verifications,
      );
      return {
        id: c.id,
        dossierId: c.dossier_id,
        newsItemId: c.news_item_id,
        claimText: c.claim_text,
        classification: c.classification,
        attribution: c.attribution,
        verificationStatus: c.verification_status,
        editorNotes: c.editor_notes,
        createdByAdminId: c.created_by_admin_id,
        createdByJobId: c.created_by_job_id,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        ...support,
      };
    });

    const versions: DossierVersionRecord[] = dbVersions.map((v) => ({
      id: v.id,
      dossierId: v.dossier_id,
      versionNumber: v.version_number,
      parentVersionId: v.parent_version_id,
      title: v.title,
      summary: v.summary,
      contextNotes: v.context_notes,
      editorialStatus: v.editorial_status,
      contentSha256: v.content_sha256,
      changeReason: v.change_reason,
      createdBy: v.created_by,
      createdByName: adminNameById.get(v.created_by) ?? "Administrador editorial",
      createdAt: v.created_at,
      isCurrent: v.version_number === dossierRow.current_version_number,
    }));

    const versionNumberById = new Map(versions.map((v) => [v.id, v.versionNumber]));

    const corrections: DossierCorrectionRecord[] = dbCorrections.map((corr) => ({
      id: corr.id,
      newsItemId: corr.news_item_id,
      dossierId: corr.dossier_id,
      affectedPublicationId: corr.affected_publication_id,
      correctedField: corr.corrected_field,
      previousVersionId: corr.previous_version_id,
      previousVersionNumber: corr.previous_version_id
        ? versionNumberById.get(corr.previous_version_id) ?? null
        : null,
      correctedVersionId: corr.corrected_version_id,
      correctedVersionNumber: corr.corrected_version_id
        ? versionNumberById.get(corr.corrected_version_id) ?? null
        : null,
      detectedUpdateSummary: corr.detected_update_summary,
      proposedAction: corr.proposed_action,
      correctionReason: corr.correction_reason,
      status: corr.status,
      approvalGate: corr.approval_gate,
      approvalId: corr.approval_id,
      affectedEditionIds: corr.affected_edition_ids ?? [],
      affectedCapsuleIds: corr.affected_capsule_ids ?? [],
      recordedBy: corr.recorded_by,
      recordedByName: corr.recorded_by
        ? adminNameById.get(corr.recorded_by) ?? "Administrador editorial"
        : "Sistema / propuesta",
      createdAt: corr.created_at,
      updatedAt: corr.updated_at,
    }));

    // Trazabilidad audiovisual (US-007.8): news_items -> rundown_segments -> editions/scripts/capsules/deliverables/publications
    const productionEditions = await loadProductionLineage(client, dbSegments);

    const auditEvents: DossierAuditEvent[] = dbAudit.map((evt) => ({
      id: evt.id,
      occurredAt: evt.occurred_at,
      actorType: evt.actor_type,
      actorId: evt.actor_id,
      actorName:
        evt.actor_type === "admin"
          ? (evt.actor_id ? adminNameById.get(evt.actor_id) : null) ??
            "Administrador editorial"
          : evt.actor_type === "worker"
            ? "Worker automatizado"
            : "Sistema",
      action: evt.action,
      entityType: evt.entity_type,
      entityId: evt.entity_id,
      versionRef: evt.version_ref,
      reason: evt.reason,
    }));

    const integrity = evaluateDossierIntegritySummary({
      sources,
      claims,
      evidences,
      verifications,
      versions,
      corrections,
    });

    const verificationReports = (
      (verificationReportsRes.data ?? []) as DbDossierVerificationReportRow[]
    )
      .map((row) => mapVerificationReportRow(row, adminNameById))
      .sort((a, b) => b.reportVersion - a.reportVersion);

    const verificationPolicyHistory = (
      (verificationPoliciesRes.data ?? []) as DbVerificationPolicyRow[]
    )
      .map(mapVerificationPolicyRow)
      .sort((a, b) => b.versionNumber - a.versionNumber);

    const activeVerificationPolicy =
      verificationPolicyHistory.find((p) => p.isActive) ??
      verificationPolicyHistory[0] ??
      null;

    const updateProposals = (
      (updateProposalsRes.data ?? []) as DbEditorialUpdateProposalRow[]
    ).map((row) => mapUpdateProposalRow(row, adminNameById, versionNumberById));

    const updatePolicyHistory = (
      (updatePoliciesRes.data ?? []) as DbUpdateMonitorPolicyRow[]
    )
      .map(mapUpdateMonitorPolicyRow)
      .sort((a, b) => b.versionNumber - a.versionNumber);

    const activeUpdatePolicy =
      updatePolicyHistory.find((p) => p.isActive) ?? updatePolicyHistory[0] ?? null;

    return {
      status: "ready",
      dossier,
      sources,
      claims,
      evidences,
      verifications,
      verificationReports,
      activeVerificationPolicy,
      verificationPolicyHistory,
      updateProposals,
      activeUpdatePolicy,
      updatePolicyHistory,
      versions,
      corrections,
      productionEditions,
      auditEvents,
      integrity,
    };
  } catch {
    return {
      status: "error",
      errorMessage: "No fue posible cargar el expediente editorial desde Supabase.",
      dossier: null,
      sources: [],
      claims: [],
      evidences: [],
      verifications: [],
      versions: [],
      corrections: [],
      productionEditions: [],
      auditEvents: [],
      integrity: null,
    };
  }
}

async function loadProductionLineage(
  client: DossierSupabaseClient,
  segments: ReadonlyArray<DbRundownSegmentRow>,
): Promise<DossierProductionEditionLink[]> {
  if (segments.length === 0) {
    return [];
  }

  const editionIds = Array.from(new Set(segments.map((s) => s.edition_id)));
  const segmentIds = segments.map((s) => s.id);
  const charVersionIds = Array.from(new Set(segments.map((s) => s.character_version_id)));

  const [
    editionsRes,
    charVersionsRes,
    scriptsRes,
    capsulesRes,
    deliverablesRes,
    targetsRes,
  ] = await Promise.all([
    client
      .from("editions")
      .select("id, code, title, broadcast_date, status")
      .in("id", editionIds),
    client
      .from("character_versions")
      .select("id, character_id")
      .in("id", charVersionIds),
    client
      .from("script_versions")
      .select("id, edition_id, version_number, lifecycle_status, approval_gate")
      .in("edition_id", editionIds)
      .order("version_number", { ascending: false }),
    client
      .from("capsules")
      .select("id, edition_id, rundown_segment_id, status")
      .in("rundown_segment_id", segmentIds),
    client
      .from("deliverable_versions")
      .select(
        "id, edition_id, deliverable_kind, platform_channel, version_number, approval_gate, final_approval_id",
      )
      .in("edition_id", editionIds)
      .order("version_number", { ascending: false }),
    client.from("publication_targets").select("id, channel_code").limit(20),
  ]);

  const editions = (editionsRes.data ?? []) as DbEditionMinimalRow[];
  const charVersions = (charVersionsRes.data ?? []) as DbCharacterVersionMinimalRow[];
  const scripts = (scriptsRes.data ?? []) as DbScriptVersionMinimalRow[];
  const capsules = (capsulesRes.data ?? []) as DbCapsuleMinimalRow[];
  const deliverables = (deliverablesRes.data ?? []) as DbDeliverableMinimalRow[];
  const targets = (targetsRes.data ?? []) as DbPublicationTargetMinimalRow[];

  const charIds = Array.from(new Set(charVersions.map((cv) => cv.character_id)));
  const capsuleIds = capsules.map((c) => c.id);
  const deliverableIds = deliverables.map((d) => d.id);

  const [charsRes, capVersionsRes, pubsRes] = await Promise.all([
    charIds.length > 0
      ? client.from("characters").select("id, code, name").in("id", charIds)
      : Promise.resolve({ data: [], error: null }),
    capsuleIds.length > 0
      ? client
          .from("capsule_versions")
          .select("id, capsule_id, version_number, qa_status, approval_gate")
          .in("capsule_id", capsuleIds)
          .order("version_number", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    deliverableIds.length > 0
      ? client
          .from("publications")
          .select("id, deliverable_version_id, target_id, status, published_at")
          .in("deliverable_version_id", deliverableIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const characters = (charsRes.data ?? []) as DbCharacterMinimalRow[];
  const capsuleVersions = (capVersionsRes.data ?? []) as DbCapsuleVersionMinimalRow[];
  const publications = (pubsRes.data ?? []) as DbPublicationMinimalRow[];

  const charById = new Map(characters.map((c) => [c.id, c]));
  const charByVersionId = new Map(
    charVersions.map((cv) => [cv.id, charById.get(cv.character_id)]),
  );
  const targetCodeById = new Map(targets.map((t) => [t.id, t.channel_code]));

  return editions.map((ed) => {
    const edSegments = segments.filter((s) => s.edition_id === ed.id);
    const edScripts = scripts.filter((s) => s.edition_id === ed.id);
    const edCapsules = capsules.filter((c) => c.edition_id === ed.id);
    const edDeliverables = deliverables.filter((d) => d.edition_id === ed.id);
    const edDeliverableIds = new Set(edDeliverables.map((d) => d.id));
    const edPublications = publications.filter((p) =>
      edDeliverableIds.has(p.deliverable_version_id),
    );

    return {
      editionId: ed.id,
      editionCode: ed.code,
      editionTitle: ed.title,
      broadcastDate: ed.broadcast_date,
      editionStatus: ed.status,
      segments: edSegments.map((seg) => {
        const ch = charByVersionId.get(seg.character_version_id);
        return {
          segmentId: seg.id,
          position: seg.position,
          sectionKey: seg.section_key,
          slotRole: seg.slot_role,
          characterCode: ch?.code ?? "CAT-??",
          characterName: ch?.name ?? "Personaje asignado",
        };
      }),
      scripts: edScripts.map((sc) => ({
        scriptVersionId: sc.id,
        versionNumber: sc.version_number,
        lifecycleStatus: sc.lifecycle_status,
        approvalGate: sc.approval_gate,
      })),
      capsules: edCapsules.map((cap) => ({
        capsuleId: cap.id,
        status: cap.status,
        versions: capsuleVersions
          .filter((cv) => cv.capsule_id === cap.id)
          .map((cv) => ({
            capsuleVersionId: cv.id,
            versionNumber: cv.version_number,
            qaStatus: cv.qa_status,
            approvalGate: cv.approval_gate,
          })),
      })),
      deliverables: edDeliverables.map((dv) => ({
        deliverableVersionId: dv.id,
        deliverableKind: dv.deliverable_kind,
        platformChannel: dv.platform_channel,
        versionNumber: dv.version_number,
        approvalGate: dv.approval_gate,
        finalApprovalId: dv.final_approval_id,
      })),
      publications: edPublications.map((pub) => ({
        publicationId: pub.id,
        channelCode: targetCodeById.get(pub.target_id) ?? "canal",
        status: pub.status,
        publishedAt: pub.published_at,
      })),
    };
  });
}

// =============================================================================
// Comandos de escritura (exclusivos del administrador humano activo)
// =============================================================================

export async function createEditorialDossier(
  client: DossierSupabaseClient,
  actor: DossierActor,
  rawInput: CreateDossierInput,
): Promise<DossierServiceResult<DbEditorialDossierRow>> {
  assertServerEnvironment("createEditorialDossier");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = createDossierSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos inválidos para crear expediente.",
    };
  }

  const input = parsed.data;
  const contentSha256 = computeDossierSnapshotSha256({
    title: input.title,
    summary: input.summary,
    category: input.category,
    regionScope: input.regionScope,
    editorialStatus: input.editorialStatus,
    contextNotes: input.contextNotes,
    versionNumber: 1,
  });

  let newsItemId = input.newsItemId;

  if (newsItemId) {
    const existingNewsRes = await client
      .from("news_items")
      .select("id")
      .eq("id", newsItemId)
      .maybeSingle();

    if (existingNewsRes.error) {
      return { ok: false, ...mapDossierDbError(existingNewsRes.error) };
    }
    if (!existingNewsRes.data) {
      return {
        ok: false,
        statusCode: 404,
        code: "NOT_FOUND",
        message: "La noticia seleccionada no existe.",
      };
    }

    const dupCheckRes = await client
      .from("editorial_dossiers")
      .select("id, dossier_code")
      .eq("news_item_id", newsItemId)
      .maybeSingle();

    if (dupCheckRes.error) {
      return { ok: false, ...mapDossierDbError(dupCheckRes.error) };
    }
    if (dupCheckRes.data) {
      return {
        ok: false,
        statusCode: 409,
        code: "DUPLICATE_DOSSIER",
        message: "Ya existe un expediente editorial registrado para esta noticia.",
      };
    }
  } else {
    const createdNewsRes = await client
      .from("news_items")
      .insert({
        title: input.title,
        summary: input.summary,
        region_scope: input.regionScope,
        suggested_section_key: input.category,
        is_tragic: input.isTragic,
        lifecycle_status: "detected",
        content_sha256: contentSha256,
      })
      .select("id")
      .single();

    if (createdNewsRes.error || !createdNewsRes.data) {
      return { ok: false, ...mapDossierDbError(createdNewsRes.error) };
    }

    newsItemId = (createdNewsRes.data as { id: string }).id;
  }

  const dossierCode = buildDossierCode(new Date().toISOString(), newsItemId);

  const dossierRes = await client
    .from("editorial_dossiers")
    .insert({
      news_item_id: newsItemId,
      dossier_code: dossierCode,
      title: input.title,
      summary: input.summary,
      category: input.category,
      region_scope: input.regionScope,
      editorial_status: input.editorialStatus,
      context_notes: input.contextNotes,
      current_version_number: 1,
      current_version_sha256: contentSha256,
      owner_admin_id: actorCheck.adminProfileId,
    })
    .select(
      "id, news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256, owner_admin_id, created_at, updated_at",
    )
    .single();

  if (dossierRes.error || !dossierRes.data) {
    return { ok: false, ...mapDossierDbError(dossierRes.error) };
  }

  const createdDossier = dossierRes.data as DbEditorialDossierRow;

  const versionRes = await client
    .from("editorial_dossier_versions")
    .insert({
      dossier_id: createdDossier.id,
      version_number: 1,
      parent_version_id: null,
      title: createdDossier.title,
      summary: createdDossier.summary,
      context_notes: createdDossier.context_notes,
      editorial_status: createdDossier.editorial_status,
      snapshot_payload: {
        category: createdDossier.category,
        regionScope: createdDossier.region_scope,
      },
      content_sha256: contentSha256,
      change_reason: "Creación inicial del expediente editorial",
      created_by: actorCheck.adminProfileId,
    })
    .select("id")
    .single();

  if (versionRes.error) {
    return { ok: false, ...mapDossierDbError(versionRes.error) };
  }

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_created",
    entityType: "editorial_dossiers",
    entityId: createdDossier.id,
    versionRef: contentSha256,
    afterState: {
      dossierCode: createdDossier.dossier_code,
      newsItemId: createdDossier.news_item_id,
      versionNumber: 1,
    },
    reason: `Expediente ${createdDossier.dossier_code} creado para trazabilidad editorial.`,
  });

  return { ok: true, data: createdDossier };
}

async function fetchDossierOrNotFound(
  client: DossierSupabaseClient,
  dossierId: string,
): Promise<DossierServiceResult<DbEditorialDossierRow>> {
  const res = await client
    .from("editorial_dossiers")
    .select(
      "id, news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256, owner_admin_id, created_at, updated_at",
    )
    .eq("id", dossierId)
    .maybeSingle();

  if (res.error) {
    return { ok: false, ...mapDossierDbError(res.error) };
  }
  if (!res.data) {
    return {
      ok: false,
      statusCode: 404,
      code: "NOT_FOUND",
      message: "El expediente editorial indicado no existe.",
    };
  }
  return { ok: true, data: res.data as DbEditorialDossierRow };
}

export async function addDossierSource(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: AddDossierSourceInput,
): Promise<DossierServiceResult<DbDossierSourceRow>> {
  assertServerEnvironment("addDossierSource");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return { ok: false, statusCode: 403, code: actorCheck.code, message: actorCheck.message };
  }

  const parsed = addDossierSourceSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de fuente inválidos.",
    };
  }

  const dossierRes = await fetchDossierOrNotFound(client, dossierId);
  if (!dossierRes.ok) return dossierRes;
  const dossier = dossierRes.data;
  const input = parsed.data;

  const insertRes = await client
    .from("editorial_dossier_sources")
    .insert({
      dossier_id: dossier.id,
      news_item_id: dossier.news_item_id,
      editorial_source_id: input.editorialSourceId,
      source_name: input.sourceName,
      source_url: input.sourceUrl,
      source_type: input.sourceType,
      author_or_entity: input.authorOrEntity,
      published_at: input.publishedAt,
      consulted_at: input.consultedAt ?? new Date().toISOString(),
      excerpt: input.excerpt,
      reliability_tier: input.reliabilityTier,
      availability_status: input.availabilityStatus,
      editor_notes: input.editorNotes,
      recorded_by_admin_id: actorCheck.adminProfileId,
    })
    .select(
      "id, dossier_id, news_item_id, editorial_source_id, source_name, source_url, source_type, author_or_entity, published_at, consulted_at, excerpt, reliability_tier, availability_status, editor_notes, recorded_by_admin_id, recorded_by_job_id, created_at, updated_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapDossierDbError(insertRes.error) };
  }

  const created = insertRes.data as DbDossierSourceRow;

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_source_added",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: created.id,
    afterState: {
      sourceId: created.id,
      sourceName: created.source_name,
      sourceUrl: created.source_url,
      consultedAt: created.consulted_at,
    },
    reason: `Fuente '${created.source_name}' registrada en expediente ${dossier.dossier_code}.`,
  });

  return { ok: true, data: created };
}

export async function addDossierClaim(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: AddDossierClaimInput,
): Promise<DossierServiceResult<DbDossierClaimRow>> {
  assertServerEnvironment("addDossierClaim");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return { ok: false, statusCode: 403, code: actorCheck.code, message: actorCheck.message };
  }

  const parsed = addDossierClaimSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de afirmación inválidos.",
    };
  }

  const dossierRes = await fetchDossierOrNotFound(client, dossierId);
  if (!dossierRes.ok) return dossierRes;
  const dossier = dossierRes.data;
  const input = parsed.data;

  const insertRes = await client
    .from("editorial_dossier_claims")
    .insert({
      dossier_id: dossier.id,
      news_item_id: dossier.news_item_id,
      claim_text: input.claimText,
      classification: input.classification,
      attribution: input.attribution,
      verification_status: input.verificationStatus,
      editor_notes: input.editorNotes,
      created_by_admin_id: actorCheck.adminProfileId,
    })
    .select(
      "id, dossier_id, news_item_id, claim_text, classification, attribution, verification_status, editor_notes, created_by_admin_id, created_by_job_id, created_at, updated_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapDossierDbError(insertRes.error) };
  }

  const created = insertRes.data as DbDossierClaimRow;

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_claim_added",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: created.id,
    afterState: {
      claimId: created.id,
      classification: created.classification,
      attribution: created.attribution,
      verificationStatus: created.verification_status,
    },
    reason: `Elemento informativo clasificado como '${created.classification}' en ${dossier.dossier_code}.`,
  });

  return { ok: true, data: created };
}

export async function addDossierEvidence(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: AddDossierEvidenceInput,
): Promise<DossierServiceResult<DbDossierEvidenceRow>> {
  assertServerEnvironment("addDossierEvidence");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return { ok: false, statusCode: 403, code: actorCheck.code, message: actorCheck.message };
  }

  const parsed = addDossierEvidenceSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de evidencia inválidos.",
    };
  }

  const dossierRes = await fetchDossierOrNotFound(client, dossierId);
  if (!dossierRes.ok) return dossierRes;
  const dossier = dossierRes.data;
  const input = parsed.data;

  // Integridad: no permitir evidencias huérfanas ni cruzadas entre expedientes.
  const sourceRes = await client
    .from("editorial_dossier_sources")
    .select("id, dossier_id, news_item_id")
    .eq("id", input.sourceId)
    .maybeSingle();

  if (sourceRes.error) {
    return { ok: false, ...mapDossierDbError(sourceRes.error) };
  }
  const sourceRow = sourceRes.data as {
    id: string;
    dossier_id: string;
    news_item_id: string;
  } | null;

  if (
    !sourceRow ||
    sourceRow.dossier_id !== dossier.id ||
    sourceRow.news_item_id !== dossier.news_item_id
  ) {
    return {
      ok: false,
      statusCode: 422,
      code: "ORPHAN_EVIDENCE_FORBIDDEN",
      message:
        "La fuente indicada no pertenece a este expediente; no se permiten evidencias huérfanas.",
    };
  }

  if (input.claimId) {
    const claimRes = await client
      .from("editorial_dossier_claims")
      .select("id, dossier_id")
      .eq("id", input.claimId)
      .maybeSingle();

    if (claimRes.error) {
      return { ok: false, ...mapDossierDbError(claimRes.error) };
    }
    const claimRow = claimRes.data as { id: string; dossier_id: string } | null;
    if (!claimRow || claimRow.dossier_id !== dossier.id) {
      return {
        ok: false,
        statusCode: 422,
        code: "ORPHAN_EVIDENCE_FORBIDDEN",
        message: "La afirmación referenciada no pertenece a este expediente.",
      };
    }
  }

  const isReviewed = input.reviewStatus !== "pending_review";
  const insertRes = await client
    .from("editorial_dossier_evidences")
    .insert({
      dossier_id: dossier.id,
      news_item_id: dossier.news_item_id,
      source_id: input.sourceId,
      claim_id: input.claimId,
      evidence_type: input.evidenceType,
      excerpt_or_data: input.excerptOrData,
      media_asset_id: input.mediaAssetId,
      review_status: input.reviewStatus,
      observations: input.observations,
      reviewed_by_admin_id: isReviewed ? actorCheck.adminProfileId : null,
      reviewed_at: isReviewed ? new Date().toISOString() : null,
    })
    .select(
      "id, dossier_id, news_item_id, source_id, claim_id, evidence_type, excerpt_or_data, media_asset_id, review_status, observations, reviewed_by_admin_id, reviewed_at, recorded_by_job_id, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapDossierDbError(insertRes.error) };
  }

  const created = insertRes.data as DbDossierEvidenceRow;

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_evidence_added",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: created.id,
    afterState: {
      evidenceId: created.id,
      sourceId: created.source_id,
      claimId: created.claim_id,
      reviewStatus: created.review_status,
    },
    reason: `Evidencia tipo '${created.evidence_type}' registrada en ${dossier.dossier_code}.`,
  });

  return { ok: true, data: created };
}

export async function addDossierVerification(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: AddDossierVerificationInput,
): Promise<DossierServiceResult<DbNewsVerificationRow>> {
  assertServerEnvironment("addDossierVerification");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return { ok: false, statusCode: 403, code: actorCheck.code, message: actorCheck.message };
  }

  const parsed = addDossierVerificationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de verificación inválidos.",
    };
  }

  const dossierRes = await fetchDossierOrNotFound(client, dossierId);
  if (!dossierRes.ok) return dossierRes;
  const dossier = dossierRes.data;
  const input = parsed.data;

  if (input.contrastedSourceIds.length > 0) {
    const contrastedRes = await client
      .from("editorial_dossier_sources")
      .select("id, dossier_id")
      .in("id", input.contrastedSourceIds);

    if (contrastedRes.error) {
      return { ok: false, ...mapDossierDbError(contrastedRes.error) };
    }
    const validIds = new Set(
      ((contrastedRes.data ?? []) as Array<{ id: string; dossier_id: string }>)
        .filter((row) => row.dossier_id === dossier.id)
        .map((row) => row.id),
    );
    const invalidId = input.contrastedSourceIds.find((id) => !validIds.has(id));
    if (invalidId) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_CONTRASTED_SOURCE",
        message: "Todas las fuentes contrastadas deben pertenecer al mismo expediente.",
      };
    }
  }

  const insertRes = await client
    .from("news_verifications")
    .insert({
      news_item_id: dossier.news_item_id,
      dossier_id: dossier.id,
      claim_id: input.claimId,
      source_id: input.editorialSourceId,
      source_url: input.sourceUrl,
      consulted_at: input.consultedAt ?? new Date().toISOString(),
      claim_type: input.claimType,
      excerpt_summary: input.excerptSummary,
      verification_result: input.verificationResult,
      contrasted_source_ids: input.contrastedSourceIds,
      agreements_summary: input.agreementsSummary,
      contradictions_summary: input.contradictionsSummary,
      editorial_criteria: input.editorialCriteria,
      pending_items: input.pendingItems,
      verified_by_admin_id: actorCheck.adminProfileId,
    })
    .select(
      "id, news_item_id, dossier_id, claim_id, source_id, source_url, consulted_at, claim_type, excerpt_summary, verification_result, contrasted_source_ids, agreements_summary, contradictions_summary, editorial_criteria, pending_items, verified_by_job_id, verified_by_admin_id, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapDossierDbError(insertRes.error) };
  }

  const created = insertRes.data as DbNewsVerificationRow;

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_verification_recorded",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: created.id,
    afterState: {
      verificationId: created.id,
      result: created.verification_result,
      contrastedCount: input.contrastedSourceIds.length,
      hasContradictions: Boolean(input.contradictionsSummary),
    },
    reason: `Verificación (${created.verification_result}) registrada en ${dossier.dossier_code}.`,
  });

  return { ok: true, data: created };
}

export async function createDossierVersion(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: CreateDossierVersionInput,
): Promise<DossierServiceResult<DbDossierVersionRow>> {
  assertServerEnvironment("createDossierVersion");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return { ok: false, statusCode: 403, code: actorCheck.code, message: actorCheck.message };
  }

  const parsed = createDossierVersionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de nueva versión inválidos.",
    };
  }

  const dossierRes = await fetchDossierOrNotFound(client, dossierId);
  if (!dossierRes.ok) return dossierRes;
  const dossier = dossierRes.data;
  const input = parsed.data;

  const prevRes = await client
    .from("editorial_dossier_versions")
    .select("id, version_number")
    .eq("dossier_id", dossier.id)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (prevRes.error) {
    return { ok: false, ...mapDossierDbError(prevRes.error) };
  }

  const prevVersion = prevRes.data as { id: string; version_number: number } | null;
  const nextVersionNumber = Math.max(
    dossier.current_version_number,
    prevVersion?.version_number ?? 0,
  ) + 1;

  const nextSha = computeDossierSnapshotSha256({
    title: input.title,
    summary: input.summary,
    category: dossier.category,
    regionScope: dossier.region_scope,
    editorialStatus: input.editorialStatus,
    contextNotes: input.contextNotes,
    versionNumber: nextVersionNumber,
  });

  const versionRes = await client
    .from("editorial_dossier_versions")
    .insert({
      dossier_id: dossier.id,
      version_number: nextVersionNumber,
      parent_version_id: prevVersion?.id ?? null,
      title: input.title,
      summary: input.summary,
      context_notes: input.contextNotes,
      editorial_status: input.editorialStatus,
      snapshot_payload: {
        category: dossier.category,
        regionScope: dossier.region_scope,
      },
      content_sha256: nextSha,
      change_reason: input.changeReason,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, dossier_id, version_number, parent_version_id, title, summary, context_notes, editorial_status, snapshot_payload, content_sha256, change_reason, created_by, created_at",
    )
    .single();

  if (versionRes.error || !versionRes.data) {
    return { ok: false, ...mapDossierDbError(versionRes.error) };
  }

  const createdVersion = versionRes.data as DbDossierVersionRow;

  const updateRes = await client
    .from("editorial_dossiers")
    .update({
      title: input.title,
      summary: input.summary,
      context_notes: input.contextNotes,
      editorial_status: input.editorialStatus,
      current_version_number: nextVersionNumber,
      current_version_sha256: nextSha,
    })
    .eq("id", dossier.id)
    .select("id")
    .single();

  if (updateRes.error) {
    return { ok: false, ...mapDossierDbError(updateRes.error) };
  }

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_version_created",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: nextSha,
    afterState: {
      versionId: createdVersion.id,
      versionNumber: nextVersionNumber,
      parentVersionId: prevVersion?.id ?? null,
    },
    reason: input.changeReason,
  });

  return { ok: true, data: createdVersion };
}

/**
 * Registra una corrección editorial generando una nueva versión trazable del expediente
 * sin borrar el historial ni alterar evidencias originales. La corrección entra en
 * `approval_gate = 'awaiting_approval'` respetando US-008.
 */
export async function createDossierCorrection(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: CreateDossierCorrectionInput,
): Promise<DossierServiceResult<DbEditorialCorrectionRow>> {
  assertServerEnvironment("createDossierCorrection");

  const actorCheck = assertHumanDossierEditor(actor);
  if (!actorCheck.ok) {
    return { ok: false, statusCode: 403, code: actorCheck.code, message: actorCheck.message };
  }

  const parsed = createDossierCorrectionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de corrección editorial inválidos.",
    };
  }

  const dossierRes = await fetchDossierOrNotFound(client, dossierId);
  if (!dossierRes.ok) return dossierRes;
  const dossier = dossierRes.data;
  const input = parsed.data;

  const prevRes = await client
    .from("editorial_dossier_versions")
    .select("id, version_number")
    .eq("dossier_id", dossier.id)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (prevRes.error) {
    return { ok: false, ...mapDossierDbError(prevRes.error) };
  }

  const prevVersion = prevRes.data as { id: string; version_number: number } | null;

  const newTitle = input.newTitle ?? dossier.title;
  const newSummary = input.newSummary ?? dossier.summary;
  const newContextNotes =
    input.newContextNotes !== undefined ? input.newContextNotes : dossier.context_notes;

  const nextVersionResult = await createDossierVersion(client, actor, dossier.id, {
    title: newTitle,
    summary: newSummary,
    contextNotes: newContextNotes,
    editorialStatus: "corrected",
    changeReason: `Corrección (${input.correctedField}): ${input.correctionReason}`,
  });

  if (!nextVersionResult.ok) {
    return nextVersionResult;
  }

  const correctedVersion = nextVersionResult.data;

  const corrRes = await client
    .from("editorial_corrections")
    .insert({
      news_item_id: dossier.news_item_id,
      dossier_id: dossier.id,
      affected_publication_id: input.affectedPublicationId,
      corrected_field: input.correctedField,
      previous_version_id: prevVersion?.id ?? null,
      corrected_version_id: correctedVersion.id,
      detected_update_summary: input.detectedUpdateSummary,
      proposed_action: input.proposedAction,
      correction_reason: input.correctionReason,
      status: "proposed",
      affected_edition_ids: input.affectedEditionIds,
      affected_capsule_ids: input.affectedCapsuleIds,
      recorded_by: actorCheck.adminProfileId,
    })
    .select(
      "id, news_item_id, dossier_id, affected_publication_id, corrected_field, previous_version_id, corrected_version_id, detected_update_summary, proposed_action, correction_reason, status, approval_gate, approval_id, affected_edition_ids, affected_capsule_ids, recorded_by, created_at, updated_at",
    )
    .single();

  if (corrRes.error || !corrRes.data) {
    return { ok: false, ...mapDossierDbError(corrRes.error) };
  }

  const createdCorrection = corrRes.data as DbEditorialCorrectionRow;

  await recordDossierAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.dossier_correction_recorded",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: correctedVersion.content_sha256,
    afterState: {
      correctionId: createdCorrection.id,
      correctedField: createdCorrection.corrected_field,
      previousVersionId: prevVersion?.id ?? null,
      correctedVersionId: correctedVersion.id,
      affectedEditions: input.affectedEditionIds.length,
      affectedCapsules: input.affectedCapsuleIds.length,
    },
    reason: input.correctionReason,
  });

  return { ok: true, data: createdCorrection };
}
