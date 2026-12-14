import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  revalidatePathMock,
  getAdminAuthContextMock,
  createSupabaseServerClientMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  getAdminAuthContextMock: vi.fn(),
  createSupabaseServerClientMock: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock("@/lib/auth/server", () => ({
  getAdminAuthContext: getAdminAuthContextMock,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: createSupabaseServerClientMock,
}));

import {
  recordEditorialDecisionAction,
  revokeEditorialApprovalAction,
} from "@/app/admin/aprobaciones/actions";
import { GET as getApprovalsRoute } from "@/app/api/admin/approvals/route";
import { POST as postDecisionRoute } from "@/app/api/admin/approvals/decisions/route";
import { POST as postRevokeRoute } from "@/app/api/admin/approvals/revoke/route";
import { POST as postAuthorizePublicationRoute } from "@/app/api/admin/publications/authorize/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  type DbAdminProfileMinimalRow,
  type DbApprovalPackageItemRow,
  type DbApprovalPackageRow,
  type DbAuditEventRow,
  type DbDeliverableVersionRow,
  type DbEditionRow,
  type DbEditorialApprovalRow,
  type DbPublicationRow,
  type DbPublicationTargetRow,
  type DbQaCheckRow,
  type EditorialSupabaseClient,
  executeApprovalRevocation,
  executeEditorialDecision,
  executeGuardedPublicationAuthorization,
  getApprovalDashboardSnapshot,
} from "@/lib/editorial/server";
import type { EditorialActor } from "@/lib/editorial/types";
import { INITIAL_EDITORIAL_ACTION_STATE } from "@/lib/editorial/validation";

const ADMIN_PROFILE_ID = "90000000-0000-4000-8000-000000000001";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000001";
const EDITION_ID = "20000000-0000-4000-8000-000000000001";
const DV_V1_ID = "30000000-0000-4000-8000-000000000001";
const DV_V2_ID = "30000000-0000-4000-8000-000000000002";
const APPROVAL_V1_ID = "40000000-0000-4000-8000-000000000001";
const APPROVAL_V2_ID = "40000000-0000-4000-8000-000000000002";
const REVOCATION_V1_ID = "40000000-0000-4000-8000-000000000099";
const TARGET_WEB_ID = "70000000-0000-4000-8000-000000000001";

const SHA_V1 = "a".repeat(64);
const SHA_V2 = "b".repeat(64);
const SHA_WRONG = "e".repeat(64);

const ACTIVE_SESSION: AuthenticatedAdminSession = {
  userId: ADMIN_AUTH_ID,
  email: "admin@michinoticiero.mx",
  profile: {
    id: ADMIN_PROFILE_ID,
    authUserId: ADMIN_AUTH_ID,
    role: "admin",
    displayName: "Dirección Editorial",
    timezone: "America/Mexico_City",
    isActive: true,
  },
};

const HUMAN_ACTOR: EditorialActor = {
  kind: "human_admin",
  adminProfileId: ADMIN_PROFILE_ID,
  authUserId: ADMIN_AUTH_ID,
  displayName: "Dirección Editorial",
  role: "admin",
  isActive: true,
};

interface InMemoryDbState {
  editions: DbEditionRow[];
  deliverable_versions: DbDeliverableVersionRow[];
  editorial_approvals: DbEditorialApprovalRow[];
  approval_packages: DbApprovalPackageRow[];
  approval_package_items: DbApprovalPackageItemRow[];
  qa_checks: DbQaCheckRow[];
  publications: DbPublicationRow[];
  publication_targets: DbPublicationTargetRow[];
  admin_profiles: DbAdminProfileMinimalRow[];
  audit_events: DbAuditEventRow[];
  doc06ValidByDeliverable?: Record<string, boolean>;
}

function createBaseState(): InMemoryDbState {
  return {
    editions: [
      {
        id: EDITION_ID,
        code: "MN-2026-12-14",
        title: "Noticiero Nocturno",
        edition_type: "daily_regular",
        broadcast_date: "2026-12-14",
        status: "awaiting_final_approval",
        proposal_gate: "not_required",
        approved_final_version_id: null,
      },
    ],
    deliverable_versions: [
      {
        id: DV_V1_ID,
        edition_id: EDITION_ID,
        deliverable_kind: "assembled_newscast",
        platform_channel: null,
        format_contract: "master_16x9",
        version_number: 1,
        parent_version_id: null,
        content_sha256: SHA_V1,
        qa_status: "passed",
        approval_gate: "awaiting_approval",
        final_approval_id: null,
        created_at: "2026-12-14T18:00:00Z",
      },
    ],
    editorial_approvals: [],
    approval_packages: [],
    approval_package_items: [],
    qa_checks: [],
    publications: [],
    publication_targets: [
      {
        id: TARGET_WEB_ID,
        channel_code: "web-portal",
        platform: "web",
        priority_order: 1,
        display_name: "Portal Web El Michinoticiero",
        format_contract: "master_16x9",
        integration_stage: "tested",
        is_active: true,
      },
    ],
    admin_profiles: [
      {
        id: ADMIN_PROFILE_ID,
        display_name: "Dirección Editorial",
      },
    ],
    audit_events: [],
    doc06ValidByDeliverable: {},
  };
}

function createFakeEditorialClient(state: InMemoryDbState) {
  let nextAuditId = 1;
  let nextApprovalCounter = 1;
  let nextPubCounter = 1;

  const rpcSpy = vi.fn(
    async (fn: string, params: Record<string, unknown> = {}) => {
      if (fn === "deliverable_has_valid_doc06_characters") {
        const dvId = String(params.p_deliverable_version_id ?? "");
        const valid = state.doc06ValidByDeliverable?.[dvId] ?? true;
        return { data: valid, error: null };
      }

      if (fn === "record_editorial_decision") {
        const scope = params.p_approval_scope as DbEditorialApprovalRow["approval_scope"];
        const targetId = String(params.p_target_id);
        const decision = params.p_decision as DbEditorialApprovalRow["decision"];
        const versionNumber = (params.p_target_version_number as number | null) ?? null;
        const sha256 = (params.p_target_sha256 as string | null) ?? null;
        const rationale = (params.p_rationale as string | null) ?? null;

        const approvalId =
          nextApprovalCounter === 1
            ? APPROVAL_V1_ID
            : nextApprovalCounter === 2
              ? APPROVAL_V2_ID
              : `40000000-0000-4000-8000-00000000000${nextApprovalCounter}`;
        nextApprovalCounter += 1;

        const row: DbEditorialApprovalRow = {
          id: approvalId,
          approval_scope: scope,
          news_item_id: scope === "news_selection" ? targetId : null,
          edition_id:
            scope === "edition_proposal" || scope === "edition_rundown" ? targetId : null,
          character_version_id: scope === "character_version" ? targetId : null,
          script_version_id: scope === "script_version" ? targetId : null,
          capsule_version_id: scope === "capsule_version" ? targetId : null,
          deliverable_version_id: scope === "deliverable_final" ? targetId : null,
          approval_package_id: scope === "approval_package" ? targetId : null,
          qa_check_id: scope === "qa_exception" ? targetId : null,
          editorial_correction_id: scope === "editorial_correction" ? targetId : null,
          reply_draft_id: scope === "reply_draft" ? targetId : null,
          revokes_approval_id: null,
          target_version_number: versionNumber,
          target_sha256: sha256,
          decision,
          decided_by: ADMIN_PROFILE_ID,
          decided_at: "2026-12-14T18:30:00Z",
          rationale,
        };

        state.editorial_approvals.unshift(row);

        if (scope === "deliverable_final") {
          const dv = state.deliverable_versions.find((item) => item.id === targetId);
          if (dv) {
            dv.approval_gate = decision === "approved" ? "approved" : "rejected";
            dv.final_approval_id = decision === "approved" ? row.id : null;
          }
        }

        state.audit_events.unshift({
          id: nextAuditId++,
          occurred_at: "2026-12-14T18:30:00Z",
          actor_type: "admin",
          actor_id: ADMIN_PROFILE_ID,
          action: `editorial.${scope}_${decision}`,
          entity_type: "editorial_approvals",
          entity_id: row.id,
          version_ref: sha256 ?? targetId,
          after_state: {
            scope,
            target_id: targetId,
            decision,
            version: versionNumber,
          },
          reason: rationale,
        });

        return { data: row, error: null };
      }

      if (fn === "revoke_editorial_approval") {
        const origId = String(params.p_approval_id);
        const rationale = String(params.p_rationale ?? "");
        const orig = state.editorial_approvals.find((item) => item.id === origId);
        if (!orig) {
          return {
            data: null,
            error: { code: "23503", message: "Aprobación no encontrada" },
          };
        }

        const alreadyRevoked = state.editorial_approvals.some(
          (item) => item.decision === "revoked" && item.revokes_approval_id === origId,
        );
        if (alreadyRevoked) {
          return {
            data: null,
            error: {
              code: "23505",
              message: "duplicate key value violates unique constraint uq_editorial_approvals_single_revocation",
            },
          };
        }

        const revokedRow: DbEditorialApprovalRow = {
          ...orig,
          id: REVOCATION_V1_ID,
          revokes_approval_id: orig.id,
          decision: "revoked",
          decided_by: ADMIN_PROFILE_ID,
          decided_at: "2026-12-14T18:45:00Z",
          rationale,
        };
        state.editorial_approvals.unshift(revokedRow);

        if (orig.approval_scope === "deliverable_final" && orig.deliverable_version_id) {
          const dv = state.deliverable_versions.find(
            (item) => item.id === orig.deliverable_version_id,
          );
          if (dv && dv.final_approval_id === orig.id) {
            dv.approval_gate = "awaiting_approval";
            dv.final_approval_id = null;
          }
        }

        state.audit_events.unshift({
          id: nextAuditId++,
          occurred_at: "2026-12-14T18:45:00Z",
          actor_type: "admin",
          actor_id: ADMIN_PROFILE_ID,
          action: "editorial.approval_revoked",
          entity_type: "editorial_approvals",
          entity_id: revokedRow.id,
          version_ref: orig.id,
          after_state: { revoked_approval_id: orig.id, scope: orig.approval_scope },
          reason: rationale,
        });

        return { data: revokedRow, error: null };
      }

      return { data: null, error: { message: `RPC no mockeada: ${fn}` } };
    },
  );

  function buildSelectChain(table: keyof InMemoryDbState) {
    type FilterFn = (row: Record<string, unknown>) => boolean;
    const filters: FilterFn[] = [];
    let maxRows: number | null = null;

    const getRows = () => {
      const source = (state[table] ?? []) as unknown as Array<Record<string, unknown>>;
      const filtered = source.filter((row) => filters.every((fn) => fn(row)));
      return maxRows !== null ? filtered.slice(0, maxRows) : filtered;
    };

    const chain = {
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return chain;
      },
      is(column: string, value: null) {
        filters.push((row) => row[column] === value);
        return chain;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return chain;
      },
      order() {
        return chain;
      },
      limit(count: number) {
        maxRows = count;
        return chain;
      },
      maybeSingle() {
        const rows = getRows();
        return Promise.resolve({ data: rows[0] ?? null, error: null });
      },
      then<TResult1 = { data: unknown[]; error: null }, TResult2 = never>(
        onfulfilled?: ((value: { data: unknown[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) {
        return Promise.resolve({ data: getRows(), error: null }).then(
          onfulfilled,
          onrejected,
        );
      },
    };

    return chain;
  }

  const client: EditorialSupabaseClient = {
    from(table: string) {
      return {
        select() {
          return buildSelectChain(table as keyof InMemoryDbState);
        },
        insert(values: Record<string, unknown>) {
          const executeInsert = () => {
            if (table === "audit_events") {
              const row: DbAuditEventRow = {
                id: nextAuditId++,
                occurred_at: "2026-12-14T19:00:00Z",
                actor_type: values.actor_type as DbAuditEventRow["actor_type"],
                actor_id: (values.actor_id as string | null) ?? null,
                action: String(values.action),
                entity_type: String(values.entity_type),
                entity_id: String(values.entity_id),
                version_ref: (values.version_ref as string | null) ?? null,
                after_state: (values.after_state as Record<string, unknown> | null) ?? null,
                reason: (values.reason as string | null) ?? null,
              };
              state.audit_events.unshift(row);
              return { data: row, error: null };
            }

            if (table === "publications") {
              const pubRow: DbPublicationRow = {
                id: `80000000-0000-4000-8000-00000000000${nextPubCounter++}`,
                deliverable_version_id: String(values.deliverable_version_id),
                target_id: String(values.target_id),
                final_approval_id: String(values.final_approval_id),
                revocation_approval_id: null,
                idempotency_key: String(values.idempotency_key),
                status: (values.status as DbPublicationRow["status"]) ?? "authorized",
                post_publish_revocation: false,
                scheduled_for: (values.scheduled_for as string | null) ?? null,
                published_at: null,
                created_at: "2026-12-14T19:00:00Z",
              };
              state.publications.unshift(pubRow);
              return { data: pubRow, error: null };
            }

            return { data: values, error: null };
          };

          const result: { data: unknown; error: null } = executeInsert();

          return {
            select() {
              return {
                single() {
                  return Promise.resolve(result);
                },
                maybeSingle() {
                  return Promise.resolve(result);
                },
              };
            },
            then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
              onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve(result).then(onfulfilled, onrejected);
            },
          };
        },
      };
    },
    rpc: rpcSpy,
  };

  return { client, rpcSpy };
}

function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

describe("US-008 · Flujo completo de aprobaciones editoriales, bloqueo de publicación y auditoría", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
  });

  describe("ED-01 · Consulta de entregables pendientes por el administrador", () => {
    it("permite al administrador autenticado consultar entregables pendientes con su versión y hash SHA-256", async () => {
      const state = createBaseState();
      const { client } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      const response = await getApprovalsRoute(
        new Request("http://localhost:3000/api/admin/approvals"),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");

      const body = await response.json();
      expect(body.counts.pendingDeliverables).toBe(1);
      expect(body.counts.approvedReadyToPublish).toBe(0);
      expect(body.deliverables).toHaveLength(1);
      expect(body.deliverables[0]).toMatchObject({
        id: DV_V1_ID,
        editionCode: "MN-2026-12-14",
        versionNumber: 1,
        contentSha256: SHA_V1,
        effectiveReviewStatus: "pending",
      });
      expect(body.deliverables[0].publicationGate.allowed).toBe(false);
    });

    it("deniega consulta a usuarios no autenticados (401) o no administrativos (403)", async () => {
      getAdminAuthContextMock.mockResolvedValueOnce({
        status: "unauthenticated",
        reason: "missing_session",
      });
      const unauthRes = await getApprovalsRoute(
        new Request("http://localhost:3000/api/admin/approvals"),
      );
      expect(unauthRes.status).toBe(401);

      getAdminAuthContextMock.mockResolvedValueOnce({
        status: "forbidden",
        reason: "inactive_admin",
      });
      const forbiddenRes = await getApprovalsRoute(
        new Request("http://localhost:3000/api/admin/approvals"),
      );
      expect(forbiddenRes.status).toBe(403);
    });
  });

  describe("ED-02 y ED-03 · Aprobar, rechazar y revocar mediante funciones autorizadas y auditoría", () => {
    it("aprueba versión exacta vía RPC record_editorial_decision, vincula los 6 atributos y registra auditoría", async () => {
      const state = createBaseState();
      const { client, rpcSpy } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      const response = await postDecisionRoute(
        new Request("http://localhost:3000/api/admin/approvals/decisions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            approvalScope: "deliverable_final",
            targetId: DV_V1_ID,
            decision: "approved",
            targetVersionNumber: 1,
            targetSha256: SHA_V1,
            rationale: "Versión final revisada por dirección editorial",
          }),
        }),
      );

      expect(response.status).toBe(201);
      const body = await response.json();

      // Verifica los 6 atributos de trazabilidad exigidos por US-008
      expect(body.approval).toMatchObject({
        id: APPROVAL_V1_ID,
        approvalScope: "deliverable_final",
        targetEntityId: DV_V1_ID,
        targetVersionNumber: 1,
        targetSha256: SHA_V1,
        decision: "approved",
        decidedBy: ADMIN_PROFILE_ID,
        decidedAt: "2026-12-14T18:30:00Z",
      });

      expect(rpcSpy).toHaveBeenCalledWith("record_editorial_decision", {
        p_approval_scope: "deliverable_final",
        p_target_id: DV_V1_ID,
        p_decision: "approved",
        p_target_version_number: 1,
        p_target_sha256: SHA_V1,
        p_rationale: "Versión final revisada por dirección editorial",
      });

      expect(state.audit_events).toHaveLength(1);
      expect(state.audit_events[0]).toMatchObject({
        actor_type: "admin",
        actor_id: ADMIN_PROFILE_ID,
        action: "editorial.deliverable_final_approved",
        entity_type: "editorial_approvals",
        entity_id: APPROVAL_V1_ID,
        version_ref: SHA_V1,
      });
    });

    it("rechaza decisión con hash SHA-256 o número de versión incorrecto antes de invocar RPC", async () => {
      const state = createBaseState();
      const { client, rpcSpy } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      const wrongHashRes = await postDecisionRoute(
        new Request("http://localhost:3000/api/admin/approvals/decisions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            approvalScope: "deliverable_final",
            targetId: DV_V1_ID,
            decision: "approved",
            targetVersionNumber: 1,
            targetSha256: SHA_WRONG,
          }),
        }),
      );

      expect(wrongHashRes.status).toBe(409);
      expect((await wrongHashRes.json()).code).toBe("VERSION_OR_HASH_MISMATCH");
      expect(rpcSpy).not.toHaveBeenCalled();
    });

    it("permite rechazar versión con motivo obligatorio vía Server Action y revocar aprobación vigente", async () => {
      const state = createBaseState();
      const { client } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      // 1) Aprobar v1 vía Server Action
      const approveForm = new FormData();
      approveForm.set("approvalScope", "deliverable_final");
      approveForm.set("targetId", DV_V1_ID);
      approveForm.set("targetVersionNumber", "1");
      approveForm.set("targetSha256", SHA_V1);
      approveForm.set("decision", "approved");
      approveForm.set("rationale", "Listo para salida");

      const approveResult = await recordEditorialDecisionAction(
        INITIAL_EDITORIAL_ACTION_STATE,
        approveForm,
      );
      expect(approveResult.status).toBe("success");
      expect(approveResult.approvalId).toBe(APPROVAL_V1_ID);

      // 2) Revocar aprobación vía Server Action
      const revokeForm = new FormData();
      revokeForm.set("approvalId", APPROVAL_V1_ID);
      revokeForm.set("rationale", "Actualización de último minuto en nota principal");

      const revokeResult = await revokeEditorialApprovalAction(
        INITIAL_EDITORIAL_ACTION_STATE,
        revokeForm,
      );
      expect(revokeResult.status).toBe("success");
      expect(revokeResult.decision).toBe("revoked");
      expect(revalidatePathMock).toHaveBeenCalledWith("/admin/aprobaciones");

      // Verifica que v1 volvió a awaiting_approval y auditoría registró aprobación + revocación
      expect(state.deliverable_versions[0].approval_gate).toBe("awaiting_approval");
      expect(state.deliverable_versions[0].final_approval_id).toBeNull();
      expect(state.audit_events.map((e) => e.action)).toEqual([
        "editorial.approval_revoked",
        "editorial.deliverable_final_approved",
      ]);

      // 3) Rechazar v1 sin motivo falla; con motivo sí registra rechazo
      const badRejectForm = new FormData();
      badRejectForm.set("approvalScope", "deliverable_final");
      badRejectForm.set("targetId", DV_V1_ID);
      badRejectForm.set("targetVersionNumber", "1");
      badRejectForm.set("targetSha256", SHA_V1);
      badRejectForm.set("decision", "rejected");
      badRejectForm.set("rationale", "");

      const badRejectResult = await recordEditorialDecisionAction(
        INITIAL_EDITORIAL_ACTION_STATE,
        badRejectForm,
      );
      expect(badRejectResult.status).toBe("validation_error");

      badRejectForm.set("rationale", "Error de audio en bloque 2");
      const okRejectResult = await recordEditorialDecisionAction(
        INITIAL_EDITORIAL_ACTION_STATE,
        badRejectForm,
      );
      expect(okRejectResult.status).toBe("success");
      expect(state.deliverable_versions[0].approval_gate).toBe("rejected");
    });
  });

  describe("ED-04 · Bloqueo estricto de workers y procesos de IA", () => {
    it("impide que un worker, agente de IA o service_role registre o revoque aprobaciones", async () => {
      const state = createBaseState();
      const { client, rpcSpy } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      const workerActor: EditorialActor = { kind: "worker", identifier: "worker-render-1" };
      const aiActor: EditorialActor = { kind: "ai", identifier: "ai-orchestrator" };
      const serviceActor: EditorialActor = { kind: "service_role" };

      for (const actor of [workerActor, aiActor, serviceActor]) {
        const decRes = await executeEditorialDecision(client, actor, {
          approvalScope: "deliverable_final",
          targetId: DV_V1_ID,
          decision: "approved",
          targetVersionNumber: 1,
          targetSha256: SHA_V1,
          rationale: "Intento automatizado",
        });
        expect(decRes.ok).toBe(false);
        if (!decRes.ok) {
          expect(decRes.statusCode).toBe(403);
          expect(decRes.code).toBe("WORKER_APPROVAL_FORBIDDEN");
        }

        const revRes = await executeApprovalRevocation(client, actor, {
          approvalId: APPROVAL_V1_ID,
          rationale: "Revocación automatizada prohibida",
        });
        expect(revRes.ok).toBe(false);
        if (!revRes.ok) {
          expect(revRes.statusCode).toBe(403);
          expect(revRes.code).toBe("WORKER_APPROVAL_FORBIDDEN");
        }
      }

      // En rutas HTTP, encabezados de worker/IA también son rechazados con 403 aunque exista cookie.
      const workerHttpDecision = await postDecisionRoute(
        new Request("http://localhost:3000/api/admin/approvals/decisions", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-worker-id": "worker-video-01",
          },
          body: JSON.stringify({
            approvalScope: "deliverable_final",
            targetId: DV_V1_ID,
            decision: "approved",
            targetVersionNumber: 1,
            targetSha256: SHA_V1,
          }),
        }),
      );
      expect(workerHttpDecision.status).toBe(403);
      expect((await workerHttpDecision.json()).code).toBe("WORKER_APPROVAL_FORBIDDEN");

      const aiHttpRevoke = await postRevokeRoute(
        new Request("http://localhost:3000/api/admin/approvals/revoke", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-actor-type": "ai",
          },
          body: JSON.stringify({
            approvalId: APPROVAL_V1_ID,
            rationale: "Intento de agente IA",
          }),
        }),
      );
      expect(aiHttpRevoke.status).toBe(403);
      expect(rpcSpy).not.toHaveBeenCalled();
    });

    it("ningún módulo editorial, ruta API de aprobaciones ni componente UI importa service_role (supabase/admin)", () => {
      const directories = [
        path.join(process.cwd(), "src", "lib", "editorial"),
        path.join(process.cwd(), "src", "app", "admin", "aprobaciones"),
        path.join(process.cwd(), "src", "app", "api", "admin", "approvals"),
        path.join(process.cwd(), "src", "app", "api", "admin", "publications"),
        path.join(process.cwd(), "src", "components", "editorial"),
      ];

      const files = directories.flatMap((dir) => collectTsFiles(dir));
      expect(files.length).toBeGreaterThanOrEqual(8);

      for (const file of files) {
        const content = readFileSync(file, "utf8");
        expect(content).not.toMatch(/supabase\/admin/);
        expect(content).not.toMatch(/createSupabaseAdminClient/);
        expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
      }
    });
  });

  describe("ED-05 · Pruebas de intentos de publicación no autorizada y nueva versión", () => {
    it("bloquea publicación sin aprobación final explícita y audita el intento bloqueado (regla innegociable)", async () => {
      const state = createBaseState();
      const { client } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      const response = await postAuthorizePublicationRoute(
        new Request("http://localhost:3000/api/admin/publications/authorize", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            deliverableVersionId: DV_V1_ID,
            targetId: TARGET_WEB_ID,
            finalApprovalId: APPROVAL_V1_ID,
            expectedVersionNumber: 1,
            expectedSha256: SHA_V1,
            idempotencyKey: "pub-unauthorized-no-approval",
          }),
        }),
      );

      expect(response.status).toBe(409);
      const body = await response.json();
      expect(body.code).toBe("MISSING_FINAL_APPROVAL");
      expect(state.publications).toHaveLength(0);
      expect(state.audit_events[0]).toMatchObject({
        action: "editorial.publication_blocked",
        entity_id: DV_V1_ID,
        version_ref: SHA_V1,
      });
    });

    it("invalida la aprobación de v1 al existir v2, impide reutilizar aprobación de v1 en v2 y solo habilita tras aprobar v2", async () => {
      const state = createBaseState();
      const { client } = createFakeEditorialClient(state);
      createSupabaseServerClientMock.mockResolvedValue(client);

      // 1) Aprobar v1
      const v1Decision = await executeEditorialDecision(client, HUMAN_ACTOR, {
        approvalScope: "deliverable_final",
        targetId: DV_V1_ID,
        decision: "approved",
        targetVersionNumber: 1,
        targetSha256: SHA_V1,
        rationale: "Aprobación inicial v1",
      });
      expect(v1Decision.ok).toBe(true);

      // 2) Producción genera nueva versión v2 (el admin puede no estar disponible; producción continúa)
      state.deliverable_versions.unshift({
        id: DV_V2_ID,
        edition_id: EDITION_ID,
        deliverable_kind: "assembled_newscast",
        platform_channel: null,
        format_contract: "master_16x9",
        version_number: 2,
        parent_version_id: DV_V1_ID,
        content_sha256: SHA_V2,
        qa_status: "passed",
        approval_gate: "awaiting_approval",
        final_approval_id: null,
        created_at: "2026-12-14T19:10:00Z",
      });

      // 3) Dashboard refleja v1 como superada/invalidada y v2 como pendiente
      const snapshot = await getApprovalDashboardSnapshot(client);
      const v1Item = snapshot.deliverables.find((d) => d.id === DV_V1_ID)!;
      const v2Item = snapshot.deliverables.find((d) => d.id === DV_V2_ID)!;
      expect(v1Item.isSuperseded).toBe(true);
      expect(v1Item.effectiveReviewStatus).toBe("superseded");
      expect(v1Item.publicationGate.allowed).toBe(false);
      expect(v2Item.effectiveReviewStatus).toBe("pending");
      expect(v2Item.publicationGate.allowed).toBe(false);

      // 4) Intento de publicar v1 tras existir v2 -> BLOQUEADO (SUPERSEDED_BY_NEW_VERSION)
      const pubV1Blocked = await executeGuardedPublicationAuthorization(client, HUMAN_ACTOR, {
        deliverableVersionId: DV_V1_ID,
        targetId: TARGET_WEB_ID,
        finalApprovalId: APPROVAL_V1_ID,
        expectedVersionNumber: 1,
        expectedSha256: SHA_V1,
        idempotencyKey: "pub-v1-after-v2-exists",
        scheduledFor: null,
      });
      expect(pubV1Blocked.ok).toBe(false);
      if (!pubV1Blocked.ok) {
        expect(pubV1Blocked.code).toBe("SUPERSEDED_BY_NEW_VERSION");
      }

      // 5) Intento de publicar v2 reutilizando aprobación de v1 -> BLOQUEADO (MISSING_FINAL_APPROVAL)
      const pubV2ReusingV1 = await executeGuardedPublicationAuthorization(client, HUMAN_ACTOR, {
        deliverableVersionId: DV_V2_ID,
        targetId: TARGET_WEB_ID,
        finalApprovalId: APPROVAL_V1_ID,
        expectedVersionNumber: 2,
        expectedSha256: SHA_V2,
        idempotencyKey: "pub-v2-reusing-v1-approval",
        scheduledFor: null,
      });
      expect(pubV2ReusingV1.ok).toBe(false);
      if (!pubV2ReusingV1.ok) {
        expect(pubV2ReusingV1.code).toBe("MISSING_FINAL_APPROVAL");
      }
      expect(state.publications).toHaveLength(0);

      // 6) Aprobar explícitamente v2 con su versión y hash SHA-256 exactos
      const v2Decision = await executeEditorialDecision(client, HUMAN_ACTOR, {
        approvalScope: "deliverable_final",
        targetId: DV_V2_ID,
        decision: "approved",
        targetVersionNumber: 2,
        targetSha256: SHA_V2,
        rationale: "Nueva versión v2 verificada y aprobada",
      });
      expect(v2Decision.ok).toBe(true);
      if (!v2Decision.ok) return;

      // 7) Ahora publicar v2 con su aprobación exacta SÍ está autorizado
      const pubV2Allowed = await executeGuardedPublicationAuthorization(client, HUMAN_ACTOR, {
        deliverableVersionId: DV_V2_ID,
        targetId: TARGET_WEB_ID,
        finalApprovalId: v2Decision.data.id,
        expectedVersionNumber: 2,
        expectedSha256: SHA_V2,
        idempotencyKey: "pub-v2-authorized-web",
        scheduledFor: null,
      });
      expect(pubV2Allowed.ok).toBe(true);
      expect(state.publications).toHaveLength(1);
      expect(state.publications[0]).toMatchObject({
        deliverable_version_id: DV_V2_ID,
        final_approval_id: v2Decision.data.id,
        status: "authorized",
      });
      expect(state.audit_events[0].action).toBe("editorial.publication_authorized");
    });

    it("bloquea publicación tras revocar la aprobación y cuando falla QA bloqueante o DOC-06", async () => {
      const state = createBaseState();
      const { client } = createFakeEditorialClient(state);

      // Aprobar y luego revocar v1
      await executeEditorialDecision(client, HUMAN_ACTOR, {
        approvalScope: "deliverable_final",
        targetId: DV_V1_ID,
        decision: "approved",
        targetVersionNumber: 1,
        targetSha256: SHA_V1,
        rationale: "OK inicial",
      });
      await executeApprovalRevocation(client, HUMAN_ACTOR, {
        approvalId: APPROVAL_V1_ID,
        rationale: "Se detectó imprecisión en cifras",
      });

      const pubAfterRevoke = await executeGuardedPublicationAuthorization(
        client,
        HUMAN_ACTOR,
        {
          deliverableVersionId: DV_V1_ID,
          targetId: TARGET_WEB_ID,
          finalApprovalId: APPROVAL_V1_ID,
          expectedVersionNumber: 1,
          expectedSha256: SHA_V1,
          idempotencyKey: "pub-after-revoke",
          scheduledFor: null,
        },
      );
      expect(pubAfterRevoke.ok).toBe(false);
      expect(state.publications).toHaveLength(0);

      // Re-aprobar con una segunda aprobación pero simular DOC-06 revocado
      const secondApproval = await executeEditorialDecision(client, HUMAN_ACTOR, {
        approvalScope: "deliverable_final",
        targetId: DV_V1_ID,
        decision: "approved",
        targetVersionNumber: 1,
        targetSha256: SHA_V1,
        rationale: "Reaprobación",
      });
      expect(secondApproval.ok).toBe(true);
      if (!secondApproval.ok) return;

      state.doc06ValidByDeliverable = { [DV_V1_ID]: false };
      const pubDoc06Blocked = await executeGuardedPublicationAuthorization(
        client,
        HUMAN_ACTOR,
        {
          deliverableVersionId: DV_V1_ID,
          targetId: TARGET_WEB_ID,
          finalApprovalId: secondApproval.data.id,
          expectedVersionNumber: 1,
          expectedSha256: SHA_V1,
          idempotencyKey: "pub-doc06-blocked",
          scheduledFor: null,
        },
      );
      expect(pubDoc06Blocked.ok).toBe(false);
      if (!pubDoc06Blocked.ok) {
        expect(pubDoc06Blocked.code).toBe("DOC06_GOVERNANCE_INVALID");
      }
      expect(state.publications).toHaveLength(0);
    });

    it("falla en cerrado (US008-01) si DOC-06 retorna null/indeterminado o si no existe la edición asociada", async () => {
      const state = createBaseState();
      const { client, rpcSpy } = createFakeEditorialClient(state);

      const approval = await executeEditorialDecision(client, HUMAN_ACTOR, {
        approvalScope: "deliverable_final",
        targetId: DV_V1_ID,
        decision: "approved",
        targetVersionNumber: 1,
        targetSha256: SHA_V1,
        rationale: "Aprobación v1 para prueba fail-closed",
      });
      expect(approval.ok).toBe(true);
      if (!approval.ok) return;

      // 1) Si deliverable_has_valid_doc06_characters devuelve null, debe bloquear (nunca fail-open).
      const originalImpl = rpcSpy.getMockImplementation();
      rpcSpy.mockImplementationOnce(async (fn: string, params?: Record<string, unknown>) => {
        if (fn === "deliverable_has_valid_doc06_characters") {
          return { data: null as unknown as boolean, error: null };
        }
        return originalImpl!(fn, params);
      });

      const pubNullDoc06 = await executeGuardedPublicationAuthorization(client, HUMAN_ACTOR, {
        deliverableVersionId: DV_V1_ID,
        targetId: TARGET_WEB_ID,
        finalApprovalId: approval.data.id,
        expectedVersionNumber: 1,
        expectedSha256: SHA_V1,
        idempotencyKey: "pub-null-doc06",
        scheduledFor: null,
      });
      expect(pubNullDoc06.ok).toBe(false);
      if (!pubNullDoc06.ok) {
        expect(pubNullDoc06.code).toBe("DOC06_GOVERNANCE_INVALID");
      }
      expect(state.publications).toHaveLength(0);

      // 2) Si la edición asociada no existe, debe rechazar con 404 NOT_FOUND en lugar de asumir daily_regular.
      state.editions = [];
      const pubMissingEdition = await executeGuardedPublicationAuthorization(client, HUMAN_ACTOR, {
        deliverableVersionId: DV_V1_ID,
        targetId: TARGET_WEB_ID,
        finalApprovalId: approval.data.id,
        expectedVersionNumber: 1,
        expectedSha256: SHA_V1,
        idempotencyKey: "pub-missing-edition",
        scheduledFor: null,
      });
      expect(pubMissingEdition.ok).toBe(false);
      if (!pubMissingEdition.ok) {
        expect(pubMissingEdition.statusCode).toBe(404);
        expect(pubMissingEdition.code).toBe("NOT_FOUND");
      }
      expect(state.publications).toHaveLength(0);
    });
  });

  describe("ED-06 · Contratos de base de datos US-008 en migraciones Supabase", () => {
    it("verifica que las migraciones protegen versión/hash, no herencia, inmutabilidad, bloqueo de publicación y auditoría", () => {
      const migrationsDir = path.join(process.cwd(), "supabase", "migrations");
      const sql = readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => readFileSync(path.join(migrationsDir, f), "utf8"))
        .join("\n\n");

      // 1) Nuevas versiones inician en awaiting_approval sin approval_id
      expect(sql).toContain("Una nueva deliverable_version debe iniciar en awaiting_approval y sin final_approval_id");
      expect(sql).toContain("Una nueva capsule_version debe iniciar en awaiting_approval y sin approval_id");
      expect(sql).toContain("Una nueva script_version debe iniciar en awaiting_approval y sin approval_id");

      // 2) Libro mayor append-only con versión y SHA-256 exactos
      expect(sql).toContain("CREATE TRIGGER trg_editorial_approvals_append_only");
      expect(sql).toContain("Versión o content_sha256 no coincide con deliverable_versions");

      // 3) Bloqueo de publicación sin aprobación vigente sobre versión y hash exactos
      expect(sql).toContain("final_approval_id no cubre exactamente la versión y hash del entregable");
      expect(sql).toContain("No se permite autorizar ni despachar publicación sin aprobación final vigente y no revocada");

      // 4) Auditoría automática dentro de las RPCs autorizadas
      expect(sql).toContain("'editorial.' || p_approval_scope || '_' || p_decision");
      expect(sql).toContain("'editorial.approval_revoked'");
    });
  });
});
