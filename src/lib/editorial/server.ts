import "server-only";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  assertHumanAdminActor,
  buildDeliverableStreamKey,
  evaluateDeliverableActionEligibility,
  evaluatePublicationGate,
  isApprovalLedgerEntryActive,
  resolveDeliverableStreamStates,
  resolveEffectiveReviewStatus,
} from "@/lib/editorial/approval";
import type {
  ApprovalDashboardSnapshot,
  ApprovalDecision,
  ApprovalLedgerEntry,
  ApprovalPackageItemSnapshot,
  ApprovalPackageReviewItem,
  DeliverableKind,
  DeliverableReviewItem,
  DeliverableVersionBase,
  EditionType,
  EditorialActor,
  EditorialApprovalScope,
  EditorialAuditEventItem,
  PlatformChannel,
  ProposalGate,
  PublicationGate,
  PublicationStatus,
  PublicationSummary,
  PublicationTargetOption,
  QaCheckSummary,
  QaStatus,
} from "@/lib/editorial/types";
import {
  authorizePublicationSchema,
  mapEditorialRpcError,
  recordEditorialDecisionSchema,
  revokeEditorialApprovalSchema,
  type AuthorizePublicationInput,
  type PostgresLikeError,
  type RecordEditorialDecisionInput,
  type RevokeEditorialApprovalInput,
} from "@/lib/editorial/validation";
import { assertServerEnvironment } from "@/lib/env.server";

// =============================================================================
// Tipos crudos de filas de PostgreSQL (esquema public, migraciones 0001-0012)
// =============================================================================

export interface DbEditionRow {
  id: string;
  code: string;
  title: string;
  edition_type: EditionType;
  broadcast_date: string;
  status: string;
  proposal_gate: ProposalGate;
  approved_final_version_id: string | null;
}

export interface DbDeliverableVersionRow {
  id: string;
  edition_id: string;
  deliverable_kind: DeliverableKind;
  platform_channel: PlatformChannel | null;
  format_contract: string;
  version_number: number;
  parent_version_id: string | null;
  content_sha256: string;
  qa_status: QaStatus;
  approval_gate: PublicationGate;
  final_approval_id: string | null;
  created_at: string;
}

export interface DbEditorialApprovalRow {
  id: string;
  approval_scope: EditorialApprovalScope;
  news_item_id: string | null;
  edition_id: string | null;
  character_version_id: string | null;
  script_version_id: string | null;
  capsule_version_id: string | null;
  deliverable_version_id: string | null;
  approval_package_id: string | null;
  qa_check_id: string | null;
  editorial_correction_id: string | null;
  reply_draft_id?: string | null;
  revokes_approval_id: string | null;
  target_version_number: number | null;
  target_sha256: string | null;
  decision: ApprovalDecision;
  decided_by: string;
  decided_at: string;
  rationale: string | null;
}

export interface DbApprovalPackageRow {
  id: string;
  edition_id: string;
  package_sha256: string | null;
  sealed_at: string | null;
  approval_gate: PublicationGate;
  approval_id: string | null;
  created_at: string;
}

export interface DbApprovalPackageItemRow {
  id: string;
  package_id: string;
  capsule_version_id: string | null;
  deliverable_version_id: string | null;
  item_version_number: number;
  item_sha256: string;
}

export interface DbQaCheckRow {
  id: string;
  deliverable_version_id: string | null;
  check_code: string;
  severity: "blocking" | "warning";
  result: "passed" | "failed" | "error";
  exception_approval_id: string | null;
  executed_at: string;
}

export interface DbPublicationRow {
  id: string;
  deliverable_version_id: string;
  target_id: string;
  final_approval_id: string;
  revocation_approval_id: string | null;
  idempotency_key: string;
  status: PublicationStatus;
  post_publish_revocation: boolean;
  scheduled_for: string | null;
  published_at: string | null;
  created_at: string;
}

export interface DbPublicationTargetRow {
  id: string;
  channel_code: string;
  platform: PlatformChannel;
  priority_order: number;
  display_name: string;
  format_contract: string;
  integration_stage: "designed" | "configured" | "tested" | "production";
  is_active: boolean;
}

export interface DbAdminProfileMinimalRow {
  id: string;
  display_name: string;
}

export interface DbAuditEventRow {
  id: number;
  occurred_at: string;
  actor_type: "admin" | "worker" | "system";
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  version_ref: string | null;
  after_state: Record<string, unknown> | null;
  reason: string | null;
}

interface QueryResult<T> {
  data: T | null;
  error: PostgresLikeError | null;
}

interface SelectChain<T> extends PromiseLike<QueryResult<T[]>> {
  eq(column: string, value: unknown): SelectChain<T>;
  is(column: string, value: null): SelectChain<T>;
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

export interface EditorialSupabaseClient {
  from(table: string): {
    select(columns: string): SelectChain<unknown>;
    insert(values: Record<string, unknown>): InsertChain<unknown>;
  };
  rpc(
    fn: string,
    params?: Record<string, unknown>,
  ): PromiseLike<QueryResult<unknown>>;
}

export function toHumanAdminActor(
  session: AuthenticatedAdminSession,
): EditorialActor {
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

/**
 * Rechaza encabezados de automatización o suplantación de worker/IA en endpoints
 * de decisión editorial humana. La autorización siempre deriva de la sesión SSR.
 */
export function detectForbiddenAutomationActor(headers: Headers): {
  forbidden: boolean;
  reason: string | null;
} {
  for (const headerName of FORBIDDEN_AUTOMATION_HEADERS) {
    const value = headers.get(headerName);
    if (value && value.trim().length > 0) {
      return {
        forbidden: true,
        reason:
          "Los procesos automáticos, workers o agentes de IA no pueden registrar ni revocar aprobaciones editoriales humanas.",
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
        "Un worker o proceso de IA tiene prohibido ejecutar aprobaciones humanas o publicar sin autorización editorial.",
    };
  }

  return { forbidden: false, reason: null };
}

export function extractApprovalTargetEntityId(row: DbEditorialApprovalRow): string {
  return (
    row.deliverable_version_id ??
    row.approval_package_id ??
    row.capsule_version_id ??
    row.script_version_id ??
    row.character_version_id ??
    row.edition_id ??
    row.news_item_id ??
    row.qa_check_id ??
    row.editorial_correction_id ??
    row.reply_draft_id ??
    ""
  );
}

function mapApprovalRowsToLedger(
  rows: ReadonlyArray<DbEditorialApprovalRow>,
  adminNameById: Map<string, string>,
): ApprovalLedgerEntry[] {
  const revocationsByOriginal = new Map<string, DbEditorialApprovalRow>();
  for (const row of rows) {
    if (row.decision === "revoked" && row.revokes_approval_id) {
      revocationsByOriginal.set(row.revokes_approval_id, row);
    }
  }

  const minimalEntries = rows.map((row) => ({
    id: row.id,
    decision: row.decision,
    revokesApprovalId: row.revokes_approval_id,
  }));

  return rows.map((row) => {
    const revocation = revocationsByOriginal.get(row.id) ?? null;
    return {
      id: row.id,
      approvalScope: row.approval_scope,
      targetEntityId: extractApprovalTargetEntityId(row),
      targetVersionNumber: row.target_version_number,
      targetSha256: row.target_sha256,
      decision: row.decision,
      decidedBy: row.decided_by,
      decidedByName: adminNameById.get(row.decided_by) ?? "Administrador editorial",
      decidedAt: row.decided_at,
      rationale: row.rationale,
      revokesApprovalId: row.revokes_approval_id,
      isActive: isApprovalLedgerEntryActive(
        { id: row.id, decision: row.decision },
        minimalEntries,
      ),
      revokedByApprovalId: revocation?.id ?? null,
      revokedAt: revocation?.decided_at ?? null,
      revocationRationale: revocation?.rationale ?? null,
    };
  });
}

function emptyDashboardSnapshot(errorMessage?: string): ApprovalDashboardSnapshot {
  return {
    status: errorMessage ? "error" : "ready",
    errorMessage,
    counts: {
      pendingDeliverables: 0,
      approvedReadyToPublish: 0,
      supersededVersions: 0,
      rejectedOrRevoked: 0,
      pendingPackages: 0,
      totalDecisions: 0,
    },
    deliverables: [],
    packages: [],
    ledger: [],
    auditEvents: [],
    publicationTargets: [],
  };
}

/**
 * Carga la cola completa de revisión editorial, historial de aprobaciones y bitácora
 * usando exclusivamente el cliente SSR del administrador autenticado (RLS activo).
 */
export async function getApprovalDashboardSnapshot(
  client: EditorialSupabaseClient,
): Promise<ApprovalDashboardSnapshot> {
  assertServerEnvironment("getApprovalDashboardSnapshot");

  try {
    const [
      deliverablesRes,
      editionsRes,
      approvalsRes,
      packagesRes,
      packageItemsRes,
      qaChecksRes,
      publicationsRes,
      targetsRes,
      adminsRes,
      auditRes,
    ] = await Promise.all([
      client
        .from("deliverable_versions")
        .select(
          "id, edition_id, deliverable_kind, platform_channel, format_contract, version_number, parent_version_id, content_sha256, qa_status, approval_gate, final_approval_id, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(100),
      client
        .from("editions")
        .select(
          "id, code, title, edition_type, broadcast_date, status, proposal_gate, approved_final_version_id",
        )
        .limit(100),
      client
        .from("editorial_approvals")
        .select(
          "id, approval_scope, news_item_id, edition_id, character_version_id, script_version_id, capsule_version_id, deliverable_version_id, approval_package_id, qa_check_id, editorial_correction_id, reply_draft_id, revokes_approval_id, target_version_number, target_sha256, decision, decided_by, decided_at, rationale",
        )
        .order("decided_at", { ascending: false })
        .limit(200),
      client
        .from("approval_packages")
        .select("id, edition_id, package_sha256, sealed_at, approval_gate, approval_id, created_at")
        .order("created_at", { ascending: false })
        .limit(50),
      client
        .from("approval_package_items")
        .select(
          "id, package_id, capsule_version_id, deliverable_version_id, item_version_number, item_sha256",
        )
        .limit(200),
      client
        .from("qa_checks")
        .select(
          "id, deliverable_version_id, check_code, severity, result, exception_approval_id, executed_at",
        )
        .order("executed_at", { ascending: false })
        .limit(200),
      client
        .from("publications")
        .select(
          "id, deliverable_version_id, target_id, final_approval_id, revocation_approval_id, idempotency_key, status, post_publish_revocation, scheduled_for, published_at, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(100),
      client
        .from("publication_targets")
        .select(
          "id, channel_code, platform, priority_order, display_name, format_contract, integration_stage, is_active",
        )
        .order("priority_order", { ascending: true })
        .limit(20),
      client.from("admin_profiles").select("id, display_name").limit(10),
      client
        .from("audit_events")
        .select(
          "id, occurred_at, actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason",
        )
        .order("occurred_at", { ascending: false })
        .limit(60),
    ]);

    const firstError =
      deliverablesRes.error ??
      editionsRes.error ??
      approvalsRes.error ??
      packagesRes.error ??
      packageItemsRes.error ??
      qaChecksRes.error ??
      publicationsRes.error ??
      targetsRes.error ??
      adminsRes.error ??
      auditRes.error;

    if (firstError) {
      return emptyDashboardSnapshot(mapEditorialRpcError(firstError).message);
    }

    const dbDeliverables = (deliverablesRes.data ?? []) as DbDeliverableVersionRow[];
    const dbEditions = (editionsRes.data ?? []) as DbEditionRow[];
    const dbApprovals = (approvalsRes.data ?? []) as DbEditorialApprovalRow[];
    const dbPackages = (packagesRes.data ?? []) as DbApprovalPackageRow[];
    const dbPackageItems = (packageItemsRes.data ?? []) as DbApprovalPackageItemRow[];
    const dbQaChecks = (qaChecksRes.data ?? []) as DbQaCheckRow[];
    const dbPublications = (publicationsRes.data ?? []) as DbPublicationRow[];
    const dbTargets = (targetsRes.data ?? []) as DbPublicationTargetRow[];
    const dbAdmins = (adminsRes.data ?? []) as DbAdminProfileMinimalRow[];
    const dbAudit = (auditRes.data ?? []) as DbAuditEventRow[];

    const adminNameById = new Map<string, string>(
      dbAdmins.map((admin) => [admin.id, admin.display_name]),
    );
    const editionById = new Map<string, DbEditionRow>(
      dbEditions.map((edition) => [edition.id, edition]),
    );
    const targetById = new Map<string, DbPublicationTargetRow>(
      dbTargets.map((target) => [target.id, target]),
    );

    const ledger = mapApprovalRowsToLedger(dbApprovals, adminNameById);
    const ledgerById = new Map<string, ApprovalLedgerEntry>(
      ledger.map((entry) => [entry.id, entry]),
    );

    const packageItems: ApprovalPackageItemSnapshot[] = dbPackageItems.map((item) => ({
      id: item.id,
      packageId: item.package_id,
      capsuleVersionId: item.capsule_version_id,
      deliverableVersionId: item.deliverable_version_id,
      itemVersionNumber: item.item_version_number,
      itemSha256: item.item_sha256,
    }));

    const baseDeliverables: DeliverableVersionBase[] = dbDeliverables.map((row) => {
      const edition = editionById.get(row.edition_id);
      return {
        id: row.id,
        editionId: row.edition_id,
        editionCode: edition?.code ?? "ED-DESCONOCIDA",
        editionTitle: edition?.title ?? "Edición sin título",
        editionType: edition?.edition_type ?? "daily_regular",
        broadcastDate: edition?.broadcast_date ?? row.created_at.slice(0, 10),
        editionStatus: edition?.status ?? "in_preparation",
        proposalGate: edition?.proposal_gate ?? "not_required",
        deliverableKind: row.deliverable_kind,
        platformChannel: row.platform_channel,
        formatContract: row.format_contract,
        versionNumber: row.version_number,
        parentVersionId: row.parent_version_id,
        contentSha256: row.content_sha256,
        qaStatus: row.qa_status,
        approvalGate: row.approval_gate,
        finalApprovalId: row.final_approval_id,
        createdAt: row.created_at,
      };
    });

    const streamStates = resolveDeliverableStreamStates(baseDeliverables);

    const deliverables: DeliverableReviewItem[] = baseDeliverables.map((base) => {
      const stream = streamStates.get(base.id)!;
      const packageIdsForDeliverable = new Set(
        packageItems
          .filter((item) => item.deliverableVersionId === base.id)
          .map((item) => item.packageId),
      );

      const decisionHistory = ledger.filter(
        (entry) =>
          (entry.approvalScope === "deliverable_final" &&
            entry.targetEntityId === base.id) ||
          (entry.approvalScope === "approval_package" &&
            packageIdsForDeliverable.has(entry.targetEntityId)),
      );

      const linkedApproval = base.finalApprovalId
        ? ledgerById.get(base.finalApprovalId) ?? null
        : null;
      const activeApproval =
        linkedApproval && linkedApproval.isActive ? linkedApproval : null;
      const latestDecision = decisionHistory[0] ?? linkedApproval ?? null;

      const qaChecks: QaCheckSummary[] = dbQaChecks
        .filter((qa) => qa.deliverable_version_id === base.id)
        .map((qa) => {
          const exApproval = qa.exception_approval_id
            ? ledgerById.get(qa.exception_approval_id) ?? null
            : null;
          return {
            id: qa.id,
            deliverableVersionId: qa.deliverable_version_id,
            checkCode: qa.check_code,
            severity: qa.severity,
            result: qa.result,
            exceptionApprovalId: qa.exception_approval_id,
            exceptionActive: Boolean(exApproval?.isActive),
            executedAt: qa.executed_at,
          };
        });

      const unresolvedBlockingQaCount = qaChecks.filter(
        (qa) =>
          qa.severity === "blocking" &&
          (qa.result === "failed" || qa.result === "error") &&
          !qa.exceptionActive,
      ).length;

      const publications: PublicationSummary[] = dbPublications
        .filter((pub) => pub.deliverable_version_id === base.id)
        .map((pub) => {
          const target = targetById.get(pub.target_id);
          return {
            id: pub.id,
            deliverableVersionId: pub.deliverable_version_id,
            targetId: pub.target_id,
            channelCode: target?.channel_code ?? "canal-desconocido",
            targetDisplayName: target?.display_name ?? "Canal configurado",
            finalApprovalId: pub.final_approval_id,
            revocationApprovalId: pub.revocation_approval_id,
            status: pub.status,
            postPublishRevocation: pub.post_publish_revocation,
            scheduledFor: pub.scheduled_for,
            publishedAt: pub.published_at,
            createdAt: pub.created_at,
          };
        });

      const doc06Valid = true;

      const publicationGate = evaluatePublicationGate({
        deliverable: base,
        latestVersionNumberInStream: stream.latestVersionNumber,
        latestVersionIdInStream: stream.latestVersionId,
        approval: linkedApproval,
        packageItems,
        unresolvedBlockingQaCount,
        doc06Valid,
      });

      const effectiveReviewStatus = resolveEffectiveReviewStatus({
        approvalGate: base.approvalGate,
        isSuperseded: stream.isSuperseded,
        activeApproval,
        latestDecision,
      });

      const actions = evaluateDeliverableActionEligibility({
        deliverable: base,
        isSuperseded: stream.isSuperseded,
        supersededByVersionNumber: stream.supersededByVersionNumber,
        activeApproval,
        unresolvedBlockingQaCount,
        doc06Valid,
      });

      return {
        ...base,
        ...stream,
        activeApproval,
        latestDecision,
        decisionHistory,
        qaChecks,
        unresolvedBlockingQaCount,
        doc06Valid,
        publications,
        effectiveReviewStatus,
        publicationGate,
        actions,
      };
    });

    const packages: ApprovalPackageReviewItem[] = dbPackages.map((pkg) => {
      const edition = editionById.get(pkg.edition_id);
      const items = packageItems.filter((item) => item.packageId === pkg.id);
      const linked = pkg.approval_id ? ledgerById.get(pkg.approval_id) ?? null : null;
      const pkgDecisions = ledger.filter(
        (entry) =>
          entry.approvalScope === "approval_package" && entry.targetEntityId === pkg.id,
      );
      return {
        id: pkg.id,
        editionId: pkg.edition_id,
        editionCode: edition?.code ?? "ED-DESCONOCIDA",
        editionTitle: edition?.title ?? "Edición sin título",
        packageSha256: pkg.package_sha256,
        sealedAt: pkg.sealed_at,
        approvalGate: pkg.approval_gate,
        approvalId: pkg.approval_id,
        createdAt: pkg.created_at,
        items,
        activeApproval: linked && linked.isActive ? linked : null,
        latestDecision: pkgDecisions[0] ?? linked ?? null,
      };
    });

    const auditEvents: EditorialAuditEventItem[] = dbAudit.map((evt) => ({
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
      afterState: evt.after_state,
      reason: evt.reason,
    }));

    const publicationTargets: PublicationTargetOption[] = dbTargets.map((target) => ({
      id: target.id,
      channelCode: target.channel_code,
      platform: target.platform,
      displayName: target.display_name,
      formatContract: target.format_contract,
      integrationStage: target.integration_stage,
      isActive: target.is_active,
    }));

    const counts = {
      pendingDeliverables: deliverables.filter(
        (d) =>
          !d.isSuperseded &&
          (d.effectiveReviewStatus === "pending" ||
            d.effectiveReviewStatus === "revoked"),
      ).length,
      approvedReadyToPublish: deliverables.filter((d) => d.publicationGate.allowed)
        .length,
      supersededVersions: deliverables.filter((d) => d.isSuperseded).length,
      rejectedOrRevoked: deliverables.filter(
        (d) =>
          d.effectiveReviewStatus === "rejected" ||
          d.effectiveReviewStatus === "revoked",
      ).length,
      pendingPackages: packages.filter(
        (pkg) => pkg.approvalGate === "awaiting_approval" && Boolean(pkg.sealedAt),
      ).length,
      totalDecisions: ledger.length,
    };

    return {
      status: "ready",
      counts,
      deliverables,
      packages,
      ledger,
      auditEvents,
      publicationTargets,
    };
  } catch {
    return emptyDashboardSnapshot(
      "No fue posible cargar la bandeja de aprobaciones editoriales desde Supabase.",
    );
  }
}

export type EditorialServiceResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      statusCode: number;
      code: string;
      message: string;
      details?: Record<string, unknown>;
    };

/**
 * Registra una aprobación, rechazo o excepción de QA usando exclusivamente
 * la RPC autorizada `public.record_editorial_decision` con identidad humana activa.
 */
export async function executeEditorialDecision(
  client: EditorialSupabaseClient,
  actor: EditorialActor,
  rawInput: RecordEditorialDecisionInput,
): Promise<EditorialServiceResult<ApprovalLedgerEntry>> {
  assertServerEnvironment("executeEditorialDecision");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = recordEditorialDecisionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de decisión editorial inválidos.",
    };
  }

  const input = parsed.data;
  let deliverableTargetRow: DbDeliverableVersionRow | null = null;

  // Para entregables finales, validar exactitud de versión, hash y vigencia frente a nuevas versiones
  // antes de invocar la RPC (defensa en profundidad junto con los triggers PostgreSQL).
  if (input.approvalScope === "deliverable_final") {
    const targetRes = await client
      .from("deliverable_versions")
      .select(
        "id, edition_id, deliverable_kind, platform_channel, format_contract, version_number, content_sha256, approval_gate, final_approval_id",
      )
      .eq("id", input.targetId)
      .maybeSingle();

    if (targetRes.error) {
      const mapped = mapEditorialRpcError(targetRes.error);
      return { ok: false, ...mapped };
    }

    const targetRow = targetRes.data as DbDeliverableVersionRow | null;
    if (!targetRow) {
      return {
        ok: false,
        statusCode: 404,
        code: "NOT_FOUND",
        message: "La versión de entregable indicada no existe.",
      };
    }

    deliverableTargetRow = targetRow;

    if (
      targetRow.version_number !== input.targetVersionNumber ||
      targetRow.content_sha256 !== input.targetSha256
    ) {
      return {
        ok: false,
        statusCode: 409,
        code: "VERSION_OR_HASH_MISMATCH",
        message:
          "El número de versión o el hash SHA-256 no coincide con el entregable real en base de datos.",
      };
    }

    const siblingsRes = await client
      .from("deliverable_versions")
      .select(
        "id, edition_id, deliverable_kind, platform_channel, format_contract, version_number",
      )
      .eq("edition_id", targetRow.edition_id);

    if (siblingsRes.error) {
      const mapped = mapEditorialRpcError(siblingsRes.error);
      return { ok: false, ...mapped };
    }

    const targetStreamKey = buildDeliverableStreamKey({
      editionId: targetRow.edition_id,
      deliverableKind: targetRow.deliverable_kind,
      platformChannel: targetRow.platform_channel,
      formatContract: targetRow.format_contract,
    });

    const siblings = (siblingsRes.data ?? []) as DbDeliverableVersionRow[];
    const newerSibling = siblings.find((row) => {
      const siblingKey = buildDeliverableStreamKey({
        editionId: row.edition_id,
        deliverableKind: row.deliverable_kind,
        platformChannel: row.platform_channel,
        formatContract: row.format_contract,
      });
      return siblingKey === targetStreamKey && row.version_number > targetRow.version_number;
    });

    if (newerSibling) {
      return {
        ok: false,
        statusCode: 409,
        code: "SUPERSEDED_BY_NEW_VERSION",
        message: `La versión v${targetRow.version_number} quedó invalidada por la nueva versión v${newerSibling.version_number}. Debes revisar y aprobar la versión más reciente.`,
        details: {
          supersededVersionNumber: targetRow.version_number,
          latestVersionId: newerSibling.id,
          latestVersionNumber: newerSibling.version_number,
        },
      };
    }
  }

  const rpcRes = await client.rpc("record_editorial_decision", {
    p_approval_scope: input.approvalScope,
    p_target_id: input.targetId,
    p_decision: input.decision,
    p_target_version_number: input.targetVersionNumber,
    p_target_sha256: input.targetSha256,
    p_rationale: input.rationale,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapEditorialRpcError(rpcRes.error);
    return { ok: false, ...mapped };
  }

  const inserted = rpcRes.data as DbEditorialApprovalRow;
  const adminNames = new Map<string, string>([
    [actorCheck.adminProfileId, actorCheck.displayName],
  ]);

  const entry = mapApprovalRowsToLedger([inserted], adminNames)[0];

  if (
    input.approvalScope === "deliverable_final" &&
    input.decision === "rejected" &&
    deliverableTargetRow
  ) {
    const regenerationMode: "targeted" | "full" =
      input.regenerationMode ??
      (deliverableTargetRow.deliverable_kind === "assembled_newscast" ? "full" : "targeted");
    const jobType: "capsule_render" | "newscast_assemble" =
      regenerationMode === "targeted" ? "capsule_render" : "newscast_assemble";
    const idempotencyKey = `editorial-regen:${deliverableTargetRow.id}:${regenerationMode}:${inserted.id}`;

    try {
      const jobRes = await client
        .from("production_jobs")
        .insert({
          edition_id: deliverableTargetRow.edition_id,
          capsule_id: input.targetCapsuleId ?? null,
          job_type: jobType,
          idempotency_key: idempotencyKey,
          status: "queued",
          priority: 10,
          input_payload: {
            trigger: "editorial_rejection",
            approval_id: inserted.id,
            rejected_deliverable_version_id: deliverableTargetRow.id,
            rejected_version_number: deliverableTargetRow.version_number,
            rejected_sha256: deliverableTargetRow.content_sha256,
            regeneration_mode: regenerationMode,
            correction_segment_key: input.correctionSegmentKey ?? null,
            rationale: input.rationale,
            deliverable_kind: deliverableTargetRow.deliverable_kind,
            platform_channel: deliverableTargetRow.platform_channel,
            format_contract: deliverableTargetRow.format_contract,
            requested_by_admin_id: actorCheck.adminProfileId,
          },
        })
        .select("id")
        .single();

      if (jobRes.error || !jobRes.data) {
        entry.regenerationMode = regenerationMode;
        entry.enqueuedJobType = jobType;
        entry.enqueuedJobWarning =
          jobRes.error?.message ?? "No se pudo encolar automáticamente el job de regeneración.";
      } else {
        const jobRow = jobRes.data as { id: string };
        entry.enqueuedJobId = jobRow.id;
        entry.enqueuedJobType = jobType;
        entry.regenerationMode = regenerationMode;
      }
    } catch (err) {
      entry.regenerationMode = regenerationMode;
      entry.enqueuedJobType = jobType;
      entry.enqueuedJobWarning =
        err instanceof Error
          ? err.message
          : "No se pudo encolar automáticamente el job de regeneración.";
    }
  }

  return {
    ok: true,
    data: entry,
  };
}

/**
 * Revoca una aprobación editorial vigente usando exclusivamente la RPC autorizada
 * `public.revoke_editorial_approval` con motivo obligatorio y registro automático en auditoría.
 */
export async function executeApprovalRevocation(
  client: EditorialSupabaseClient,
  actor: EditorialActor,
  rawInput: RevokeEditorialApprovalInput,
): Promise<EditorialServiceResult<ApprovalLedgerEntry>> {
  assertServerEnvironment("executeApprovalRevocation");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = revokeEditorialApprovalSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Motivo de revocación inválido.",
    };
  }

  const rpcRes = await client.rpc("revoke_editorial_approval", {
    p_approval_id: parsed.data.approvalId,
    p_rationale: parsed.data.rationale,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapEditorialRpcError(rpcRes.error);
    return { ok: false, ...mapped };
  }

  const revokedRow = rpcRes.data as DbEditorialApprovalRow;
  const adminNames = new Map<string, string>([
    [actorCheck.adminProfileId, actorCheck.displayName],
  ]);

  return {
    ok: true,
    data: mapApprovalRowsToLedger([revokedRow], adminNames)[0],
  };
}

async function recordAdminAuditEventBestEffort(
  client: EditorialSupabaseClient,
  params: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    versionRef: string;
    afterState: Record<string, unknown>;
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
      version_ref: params.versionRef,
      after_state: params.afterState,
      reason: params.reason,
    });
  } catch {
    // No ocultar el bloqueo principal si falla la bitácora complementaria.
  }
}

/**
 * Compuerta de autorización de publicación.
 * Verifica identidad humana, versión y hash SHA-256 exactos, aprobación vigente no revocada,
 * ausencia de una nueva versión que invalide la anterior, QA y gobernanza DOC-06 antes de
 * crear una fila `publications` en estado `authorized`. Todo intento bloqueado se audita.
 */
export async function executeGuardedPublicationAuthorization(
  client: EditorialSupabaseClient,
  actor: EditorialActor,
  rawInput: AuthorizePublicationInput,
): Promise<EditorialServiceResult<DbPublicationRow>> {
  assertServerEnvironment("executeGuardedPublicationAuthorization");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = authorizePublicationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Solicitud de autorización de publicación inválida.",
    };
  }

  const input = parsed.data;

  const deliverableRes = await client
    .from("deliverable_versions")
    .select(
      "id, edition_id, deliverable_kind, platform_channel, format_contract, version_number, parent_version_id, content_sha256, qa_status, approval_gate, final_approval_id, created_at",
    )
    .eq("id", input.deliverableVersionId)
    .maybeSingle();

  if (deliverableRes.error) {
    return { ok: false, ...mapEditorialRpcError(deliverableRes.error) };
  }

  const deliverableRow = deliverableRes.data as DbDeliverableVersionRow | null;
  if (!deliverableRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "NOT_FOUND",
      message: "La versión de entregable solicitada para publicación no existe.",
    };
  }

  // Verificar que la petición coincida con la versión y hash exactos registrados en DB.
  if (deliverableRow.version_number !== input.expectedVersionNumber) {
    const reason =
      "Publicación bloqueada: el número de versión solicitado no coincide con el entregable registrado.";
    await recordAdminAuditEventBestEffort(client, {
      actorId: actorCheck.adminProfileId,
      action: "editorial.publication_blocked",
      entityType: "deliverable_versions",
      entityId: deliverableRow.id,
      versionRef: deliverableRow.content_sha256,
      afterState: {
        blockCode: "APPROVAL_VERSION_MISMATCH",
        expectedVersionNumber: input.expectedVersionNumber,
        actualVersionNumber: deliverableRow.version_number,
        finalApprovalId: input.finalApprovalId,
        targetId: input.targetId,
      },
      reason,
    });
    return {
      ok: false,
      statusCode: 409,
      code: "APPROVAL_VERSION_MISMATCH",
      message: reason,
    };
  }

  if (deliverableRow.content_sha256 !== input.expectedSha256) {
    const reason =
      "Publicación bloqueada: el hash SHA-256 solicitado no coincide con el contenido del entregable.";
    await recordAdminAuditEventBestEffort(client, {
      actorId: actorCheck.adminProfileId,
      action: "editorial.publication_blocked",
      entityType: "deliverable_versions",
      entityId: deliverableRow.id,
      versionRef: deliverableRow.content_sha256,
      afterState: {
        blockCode: "APPROVAL_HASH_MISMATCH",
        expectedSha256: input.expectedSha256,
        actualSha256: deliverableRow.content_sha256,
        finalApprovalId: input.finalApprovalId,
        targetId: input.targetId,
      },
      reason,
    });
    return {
      ok: false,
      statusCode: 409,
      code: "APPROVAL_HASH_MISMATCH",
      message: reason,
    };
  }

  const [editionRes, siblingsRes, approvalRes, revocationsRes, qaRes, doc06Res] =
    await Promise.all([
      client
        .from("editions")
        .select(
          "id, code, title, edition_type, broadcast_date, status, proposal_gate, approved_final_version_id",
        )
        .eq("id", deliverableRow.edition_id)
        .maybeSingle(),
      client
        .from("deliverable_versions")
        .select(
          "id, edition_id, deliverable_kind, platform_channel, format_contract, version_number",
        )
        .eq("edition_id", deliverableRow.edition_id),
      client
        .from("editorial_approvals")
        .select(
          "id, approval_scope, news_item_id, edition_id, character_version_id, script_version_id, capsule_version_id, deliverable_version_id, approval_package_id, qa_check_id, editorial_correction_id, reply_draft_id, revokes_approval_id, target_version_number, target_sha256, decision, decided_by, decided_at, rationale",
        )
        .eq("id", input.finalApprovalId)
        .maybeSingle(),
      client
        .from("editorial_approvals")
        .select(
          "id, approval_scope, news_item_id, edition_id, character_version_id, script_version_id, capsule_version_id, deliverable_version_id, approval_package_id, qa_check_id, editorial_correction_id, reply_draft_id, revokes_approval_id, target_version_number, target_sha256, decision, decided_by, decided_at, rationale",
        )
        .eq("revokes_approval_id", input.finalApprovalId),
      client
        .from("qa_checks")
        .select(
          "id, deliverable_version_id, check_code, severity, result, exception_approval_id, executed_at",
        )
        .eq("deliverable_version_id", deliverableRow.id),
      client.rpc("deliverable_has_valid_doc06_characters", {
        p_deliverable_version_id: deliverableRow.id,
      }),
    ]);

  const queryError =
    editionRes.error ??
    siblingsRes.error ??
    approvalRes.error ??
    revocationsRes.error ??
    qaRes.error ??
    doc06Res.error;
  if (queryError) {
    return { ok: false, ...mapEditorialRpcError(queryError) };
  }

  const editionRow = editionRes.data as DbEditionRow | null;
  if (!editionRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "NOT_FOUND",
      message:
        "No se encontró la edición asociada al entregable; la publicación permanece bloqueada.",
    };
  }

  const siblingRows = (siblingsRes.data ?? []) as DbDeliverableVersionRow[];
  const approvalRow = approvalRes.data as DbEditorialApprovalRow | null;
  const revocationRows = (revocationsRes.data ?? []) as DbEditorialApprovalRow[];
  const qaRows = (qaRes.data ?? []) as DbQaCheckRow[];

  const targetStreamKey = buildDeliverableStreamKey({
    editionId: deliverableRow.edition_id,
    deliverableKind: deliverableRow.deliverable_kind,
    platformChannel: deliverableRow.platform_channel,
    formatContract: deliverableRow.format_contract,
  });

  let latestVersionNumberInStream = deliverableRow.version_number;
  let latestVersionIdInStream = deliverableRow.id;
  for (const row of siblingRows) {
    const key = buildDeliverableStreamKey({
      editionId: row.edition_id,
      deliverableKind: row.deliverable_kind,
      platformChannel: row.platform_channel,
      formatContract: row.format_contract,
    });
    if (key === targetStreamKey && row.version_number > latestVersionNumberInStream) {
      latestVersionNumberInStream = row.version_number;
      latestVersionIdInStream = row.id;
    }
  }

  let packageItems: ApprovalPackageItemSnapshot[] = [];
  if (approvalRow?.approval_scope === "approval_package" && approvalRow.approval_package_id) {
    const pkgItemsRes = await client
      .from("approval_package_items")
      .select(
        "id, package_id, capsule_version_id, deliverable_version_id, item_version_number, item_sha256",
      )
      .eq("package_id", approvalRow.approval_package_id);

    if (pkgItemsRes.error) {
      return { ok: false, ...mapEditorialRpcError(pkgItemsRes.error) };
    }

    packageItems = ((pkgItemsRes.data ?? []) as DbApprovalPackageItemRow[]).map((item) => ({
      id: item.id,
      packageId: item.package_id,
      capsuleVersionId: item.capsule_version_id,
      deliverableVersionId: item.deliverable_version_id,
      itemVersionNumber: item.item_version_number,
      itemSha256: item.item_sha256,
    }));
  }

  const allApprovalRows = [
    ...(approvalRow ? [approvalRow] : []),
    ...revocationRows,
  ];
  const adminNames = new Map<string, string>([
    [actorCheck.adminProfileId, actorCheck.displayName],
  ]);
  const mappedApprovals = mapApprovalRowsToLedger(allApprovalRows, adminNames);
  const mappedApproval =
    mappedApprovals.find((entry) => entry.id === input.finalApprovalId) ?? null;
  const mappedRevocation =
    mappedApprovals.find(
      (entry) =>
        entry.decision === "revoked" &&
        entry.revokesApprovalId === input.finalApprovalId,
    ) ?? null;

  const exceptionIds = qaRows
    .map((qa) => qa.exception_approval_id)
    .filter((id): id is string => Boolean(id));
  const activeExceptionIds = new Set<string>();
  if (exceptionIds.length > 0) {
    const exCheckRes = await client
      .from("editorial_approvals")
      .select("id, decision, revokes_approval_id")
      .in("id", exceptionIds);
    const exRevRes = await client
      .from("editorial_approvals")
      .select("id, decision, revokes_approval_id")
      .in("revokes_approval_id", exceptionIds);

    const exQueryError = exCheckRes.error ?? exRevRes.error;
    if (exQueryError) {
      return { ok: false, ...mapEditorialRpcError(exQueryError) };
    }

    const exRows = (exCheckRes.data ?? []) as Array<{
      id: string;
      decision: ApprovalDecision;
      revokes_approval_id: string | null;
    }>;
    const exRevRows = (exRevRes.data ?? []) as Array<{
      id: string;
      decision: ApprovalDecision;
      revokes_approval_id: string | null;
    }>;
    const revokedSet = new Set(
      exRevRows
        .filter((row) => row.decision === "revoked" && row.revokes_approval_id)
        .map((row) => row.revokes_approval_id!),
    );
    for (const row of exRows) {
      if (row.decision === "exception_approved" && !revokedSet.has(row.id)) {
        activeExceptionIds.add(row.id);
      }
    }
  }

  const unresolvedBlockingQaCount = qaRows.filter(
    (qa) =>
      qa.severity === "blocking" &&
      (qa.result === "failed" || qa.result === "error") &&
      (!qa.exception_approval_id || !activeExceptionIds.has(qa.exception_approval_id)),
  ).length;

  const deliverableBase: DeliverableVersionBase = {
    id: deliverableRow.id,
    editionId: deliverableRow.edition_id,
    editionCode: editionRow.code,
    editionTitle: editionRow.title,
    editionType: editionRow.edition_type,
    broadcastDate: editionRow.broadcast_date,
    editionStatus: editionRow.status,
    proposalGate: editionRow.proposal_gate,
    deliverableKind: deliverableRow.deliverable_kind,
    platformChannel: deliverableRow.platform_channel,
    formatContract: deliverableRow.format_contract,
    versionNumber: deliverableRow.version_number,
    parentVersionId: deliverableRow.parent_version_id,
    contentSha256: deliverableRow.content_sha256,
    qaStatus: deliverableRow.qa_status,
    approvalGate: deliverableRow.approval_gate,
    finalApprovalId: deliverableRow.final_approval_id,
    createdAt: deliverableRow.created_at,
  };

  const gate = evaluatePublicationGate({
    actor,
    deliverable: deliverableBase,
    latestVersionNumberInStream,
    latestVersionIdInStream,
    approval: mappedApproval,
    revocationEntry: mappedRevocation,
    packageItems,
    unresolvedBlockingQaCount,
    doc06Valid: doc06Res.data === true,
    idempotencyKey: input.idempotencyKey,
  });

  if (!gate.allowed) {
    await recordAdminAuditEventBestEffort(client, {
      actorId: actorCheck.adminProfileId,
      action: "editorial.publication_blocked",
      entityType: "deliverable_versions",
      entityId: deliverableRow.id,
      versionRef: deliverableRow.content_sha256,
      afterState: {
        blockCode: gate.code,
        deliverableVersionId: deliverableRow.id,
        versionNumber: deliverableRow.version_number,
        latestVersionNumberInStream,
        finalApprovalId: input.finalApprovalId,
        targetId: input.targetId,
        ...(gate.details ?? {}),
      },
      reason: gate.reason,
    });

    return {
      ok: false,
      statusCode: gate.code === "WORKER_APPROVAL_FORBIDDEN" || gate.code === "UNAUTHORIZED_ACTOR" ? 403 : 409,
      code: gate.code,
      message: gate.reason,
      details: gate.details,
    };
  }

  const insertRes = await client
    .from("publications")
    .insert({
      deliverable_version_id: deliverableRow.id,
      target_id: input.targetId,
      final_approval_id: gate.approvalId,
      idempotency_key: input.idempotencyKey,
      status: "authorized",
      scheduled_for: input.scheduledFor,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, deliverable_version_id, target_id, final_approval_id, revocation_approval_id, idempotency_key, status, post_publish_revocation, scheduled_for, published_at, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    const mapped = mapEditorialRpcError(insertRes.error);
    return { ok: false, ...mapped };
  }

  const createdPublication = insertRes.data as DbPublicationRow;

  await recordAdminAuditEventBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "editorial.publication_authorized",
    entityType: "publications",
    entityId: createdPublication.id,
    versionRef: deliverableRow.content_sha256,
    afterState: {
      deliverableVersionId: deliverableRow.id,
      versionNumber: deliverableRow.version_number,
      finalApprovalId: gate.approvalId,
      targetId: input.targetId,
      idempotencyKey: input.idempotencyKey,
    },
    reason: `Publicación autorizada con aprobación vigente ${gate.approvalId} sobre v${deliverableRow.version_number}.`,
  });

  return { ok: true, data: createdPublication };
}
