import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { getAdminAuthContextMock, createSupabaseServerClientMock } = vi.hoisted(() => ({
  getAdminAuthContextMock: vi.fn(),
  createSupabaseServerClientMock: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  getAdminAuthContext: getAdminAuthContextMock,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: createSupabaseServerClientMock,
}));

import { GET as getDossierDetailRoute } from "@/app/api/admin/dossiers/[id]/route";
import { POST as postMonitorUpdateRoute } from "@/app/api/admin/dossiers/[id]/updates/route";
import { POST as postDecideUpdateRoute } from "@/app/api/admin/dossiers/[id]/updates/[proposalId]/decide/route";
import {
  GET as getUpdatePolicyRoute,
  POST as postUpdatePolicyRoute,
} from "@/app/api/admin/dossiers/update-policy/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  type DbAdminProfileMinimalRow,
  type DbDossierVersionRow,
  type DbEditorialDossierRow,
  type DossierSupabaseClient,
  toHumanDossierActor,
} from "@/lib/dossier/server";
import {
  type DbEditorialUpdateProposalRow,
  type DbUpdateMonitorPolicyRow,
  decideUpdateProposal,
  monitorDossierForUpdates,
} from "@/lib/dossier/updates-server";

const ADMIN_ID = "90000000-0000-4000-8000-000000000014";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000014";
const DOSSIER_ID = "60000000-0000-4000-8000-000000000014";
const NEWS_ID = "70000000-0000-4000-8000-000000000014";
const EDITION_ID = "20000000-0000-4000-8000-000000000014";
const SEGMENT_ID = "21000000-0000-4000-8000-000000000014";
const CHAR_VER_ID = "23000000-0000-4000-8000-000000000014";
const CHAR_ID = "22000000-0000-4000-8000-000000000014";
const CAPSULE_ID = "24000000-0000-4000-8000-000000000014";
const CAPSULE_VER_ID = "25000000-0000-4000-8000-000000000014";
const SCRIPT_VER_ID = "26000000-0000-4000-8000-000000000014";
const DELIV_YT_ID = "27000000-0000-4000-8000-000000000001";
const DELIV_TT_ID = "27000000-0000-4000-8000-000000000002";
const DELIV_IG_ID = "27000000-0000-4000-8000-000000000003";
const TARGET_YT_ID = "28000000-0000-4000-8000-000000000001";
const TARGET_TT_ID = "28000000-0000-4000-8000-000000000002";
const TARGET_IG_ID = "28000000-0000-4000-8000-000000000003";
const PUB_YT_ID = "29000000-0000-4000-8000-000000000001";
const PUB_TT_ID = "29000000-0000-4000-8000-000000000002";
const PUB_IG_ID = "29000000-0000-4000-8000-000000000003";
const POLICY_V1_ID = "30000000-0000-4000-8000-000000000014";
const PROVIDER_ID = "80000000-0000-4000-8000-000000000014";

const ACTIVE_SESSION: AuthenticatedAdminSession = {
  userId: ADMIN_AUTH_ID,
  email: "admin@michinoticiero.mx",
  profile: {
    id: ADMIN_ID,
    authUserId: ADMIN_AUTH_ID,
    role: "admin",
    displayName: "Dirección Editorial",
    timezone: "America/Mexico_City",
    isActive: true,
  },
};

interface InMemoryUpdatesDb {
  editorial_dossiers: DbEditorialDossierRow[];
  editorial_dossier_versions: DbDossierVersionRow[];
  editorial_dossier_sources: Array<Record<string, unknown>>;
  editorial_dossier_claims: Array<Record<string, unknown>>;
  editorial_dossier_evidences: Array<Record<string, unknown>>;
  news_verifications: Array<Record<string, unknown>>;
  dossier_verification_reports: Array<Record<string, unknown>>;
  editorial_verification_policies: Array<Record<string, unknown>>;
  editorial_corrections: Array<Record<string, unknown>>;
  editorial_update_monitor_policies: DbUpdateMonitorPolicyRow[];
  editorial_update_proposals: DbEditorialUpdateProposalRow[];
  news_items: Array<Record<string, unknown>>;
  rundown_segments: Array<Record<string, unknown>>;
  editions: Array<Record<string, unknown>>;
  character_versions: Array<Record<string, unknown>>;
  characters: Array<Record<string, unknown>>;
  script_versions: Array<Record<string, unknown>>;
  capsules: Array<Record<string, unknown>>;
  capsule_versions: Array<Record<string, unknown>>;
  deliverable_versions: Array<Record<string, unknown>>;
  publication_targets: Array<Record<string, unknown>>;
  publications: Array<Record<string, unknown>>;
  provider_configs: Array<Record<string, unknown>>;
  admin_profiles: DbAdminProfileMinimalRow[];
  cost_ledger: Array<Record<string, unknown>>;
  audit_events: Array<Record<string, unknown>>;
}

function createSeededUpdatesDb(): InMemoryUpdatesDb {
  return {
    editorial_dossiers: [
      {
        id: DOSSIER_ID,
        news_item_id: NEWS_ID,
        dossier_code: "EXP-2026-014",
        title: "Secretaría de Salud anuncia vacunación con 100 mil dosis el 15 de diciembre de 2026",
        summary:
          "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
        category: "salud",
        region_scope: "queretaro",
        editorial_status: "in_production",
        context_notes: "Cobertura de salud pública.",
        current_version_number: 1,
        current_version_sha256: "a".repeat(64),
        owner_admin_id: ADMIN_ID,
        created_at: "2026-12-14T10:00:00.000Z",
        updated_at: "2026-12-14T10:00:00.000Z",
      },
    ],
    editorial_dossier_versions: [
      {
        id: "61000000-0000-4000-8000-000000000001",
        dossier_id: DOSSIER_ID,
        version_number: 1,
        parent_version_id: null,
        title: "Secretaría de Salud anuncia vacunación con 100 mil dosis el 15 de diciembre de 2026",
        summary:
          "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
        context_notes: "Cobertura de salud pública.",
        editorial_status: "in_production",
        snapshot_payload: {},
        content_sha256: "a".repeat(64),
        change_reason: "Versión inicial publicada.",
        created_by: ADMIN_ID,
        created_at: "2026-12-14T10:00:00.000Z",
      },
    ],
    editorial_dossier_sources: [
      {
        id: "62000000-0000-4000-8000-000000000001",
        dossier_id: DOSSIER_ID,
        news_item_id: NEWS_ID,
        source_name: "Secretaría de Salud Querétaro",
        source_url: "https://salud.queretaro.gob.mx/boletin-vacunacion",
        source_type: "official",
        consulted_at: "2026-12-14T10:00:00.000Z",
        excerpt: "Jornada con 100 mil dosis.",
        reliability_tier: "high",
        availability_status: "available",
        created_at: "2026-12-14T10:00:00.000Z",
        updated_at: "2026-12-14T10:00:00.000Z",
      },
    ],
    editorial_dossier_claims: [],
    editorial_dossier_evidences: [],
    news_verifications: [],
    dossier_verification_reports: [],
    editorial_verification_policies: [],
    editorial_corrections: [],
    editorial_update_monitor_policies: [
      {
        id: POLICY_V1_ID,
        version_number: 1,
        is_active: true,
        min_relevance_score: 45,
        monitored_lifecycle_statuses: [
          "selected_approved",
          "scripted",
          "produced",
          "published",
        ],
        auto_flag_source_corrections: true,
        change_reason: "Política inicial US-014 v1.",
        created_by: null,
        created_at: "2026-12-14T08:00:00.000Z",
      },
    ],
    editorial_update_proposals: [],
    news_items: [
      {
        id: NEWS_ID,
        title: "Secretaría de Salud anuncia vacunación con 100 mil dosis el 15 de diciembre de 2026",
        summary:
          "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
        region_scope: "queretaro",
        suggested_section_key: "salud",
        is_tragic: false,
        lifecycle_status: "published",
        selection_gate: "approved",
        selection_approval_id: "99000000-0000-4000-8000-000000000001",
        content_sha256: "a".repeat(64),
        created_at: "2026-12-14T09:00:00.000Z",
      },
    ],
    rundown_segments: [
      {
        id: SEGMENT_ID,
        edition_id: EDITION_ID,
        position: 2,
        slot_role: "section",
        section_key: "queretaro",
        news_item_id: NEWS_ID,
        character_version_id: CHAR_VER_ID,
      },
    ],
    editions: [
      {
        id: EDITION_ID,
        code: "MN-2026-12-14",
        title: "Emisión Vespertina",
        broadcast_date: "2026-12-14",
        status: "published",
      },
    ],
    character_versions: [{ id: CHAR_VER_ID, character_id: CHAR_ID }],
    characters: [{ id: CHAR_ID, code: "CAT-01", name: "Michi Conductor" }],
    script_versions: [
      {
        id: SCRIPT_VER_ID,
        edition_id: EDITION_ID,
        version_number: 1,
        lifecycle_status: "approved",
        approval_gate: "approved",
      },
    ],
    capsules: [
      {
        id: CAPSULE_ID,
        edition_id: EDITION_ID,
        rundown_segment_id: SEGMENT_ID,
        status: "published",
      },
    ],
    capsule_versions: [
      {
        id: CAPSULE_VER_ID,
        capsule_id: CAPSULE_ID,
        version_number: 1,
        qa_status: "passed",
        approval_gate: "approved",
      },
    ],
    deliverable_versions: [
      {
        id: DELIV_YT_ID,
        edition_id: EDITION_ID,
        deliverable_kind: "full_episode",
        platform_channel: "youtube",
        version_number: 1,
        approval_gate: "approved",
        final_approval_id: "99000000-0000-4000-8000-000000000002",
      },
      {
        id: DELIV_TT_ID,
        edition_id: EDITION_ID,
        deliverable_kind: "short_clip",
        platform_channel: "tiktok",
        version_number: 1,
        approval_gate: "approved",
        final_approval_id: "99000000-0000-4000-8000-000000000003",
      },
      {
        id: DELIV_IG_ID,
        edition_id: EDITION_ID,
        deliverable_kind: "short_clip",
        platform_channel: "instagram",
        version_number: 1,
        approval_gate: "approved",
        final_approval_id: "99000000-0000-4000-8000-000000000004",
      },
    ],
    publication_targets: [
      { id: TARGET_YT_ID, channel_code: "youtube" },
      { id: TARGET_TT_ID, channel_code: "tiktok" },
      { id: TARGET_IG_ID, channel_code: "instagram" },
    ],
    publications: [
      {
        id: PUB_YT_ID,
        deliverable_version_id: DELIV_YT_ID,
        target_id: TARGET_YT_ID,
        status: "published",
        published_at: "2026-12-14T18:00:00.000Z",
      },
      {
        id: PUB_TT_ID,
        deliverable_version_id: DELIV_TT_ID,
        target_id: TARGET_TT_ID,
        status: "published",
        published_at: "2026-12-14T18:10:00.000Z",
      },
      {
        id: PUB_IG_ID,
        deliverable_version_id: DELIV_IG_ID,
        target_id: TARGET_IG_ID,
        status: "published",
        published_at: "2026-12-14T18:15:00.000Z",
      },
    ],
    provider_configs: [
      {
        id: PROVIDER_ID,
        capability: "text",
        provider_code: "michi-update-monitor",
        priority_order: 1,
        is_active: true,
      },
    ],
    admin_profiles: [{ id: ADMIN_ID, display_name: "Dirección Editorial" }],
    cost_ledger: [],
    audit_events: [],
  };
}

function createFakeUpdatesClient(db: InMemoryUpdatesDb): DossierSupabaseClient {
  let seq = 400;
  const nextUuid = (prefix: string) =>
    `${prefix}000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  function buildSelectChain(table: keyof InMemoryUpdatesDb) {
    type FilterFn = (row: Record<string, unknown>) => boolean;
    const filters: FilterFn[] = [];
    let limitCount: number | null = null;
    let sortCol: string | null = null;
    let sortAsc = true;

    const resolveRows = () => {
      const source = (db[table] ?? []) as unknown as Array<Record<string, unknown>>;
      let filtered = source.filter((row) => filters.every((fn) => fn(row)));
      if (sortCol) {
        const col = sortCol;
        filtered = [...filtered].sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (typeof av === "number" && typeof bv === "number") {
            return sortAsc ? av - bv : bv - av;
          }
          return sortAsc
            ? String(av ?? "").localeCompare(String(bv ?? ""))
            : String(bv ?? "").localeCompare(String(av ?? ""));
        });
      }
      return limitCount !== null ? filtered.slice(0, limitCount) : filtered;
    };

    const chain = {
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return chain;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return chain;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        sortCol = col;
        sortAsc = opts?.ascending ?? true;
        return chain;
      },
      limit(n: number) {
        limitCount = n;
        return chain;
      },
      maybeSingle() {
        return Promise.resolve({ data: resolveRows()[0] ?? null, error: null });
      },
      then<TResult1 = { data: unknown[]; error: null }, TResult2 = never>(
        onfulfilled?: ((value: { data: unknown[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) {
        return Promise.resolve({ data: resolveRows(), error: null }).then(
          onfulfilled,
          onrejected,
        );
      },
    };
    return chain;
  }

  return {
    from(table: string) {
      return {
        select() {
          return buildSelectChain(table as keyof InMemoryUpdatesDb);
        },
        insert(values: Record<string, unknown>) {
          const now = "2026-12-14T21:05:00.000Z";
          let inserted: Record<string, unknown> = {
            id: nextUuid("10"),
            ...values,
            created_at: now,
            updated_at: now,
          };

          if (table === "editorial_update_monitor_policies") {
            const row: DbUpdateMonitorPolicyRow = {
              id: nextUuid("30"),
              version_number: Number(values.version_number),
              is_active: Boolean(values.is_active),
              min_relevance_score: Number(values.min_relevance_score),
              monitored_lifecycle_statuses:
                (values.monitored_lifecycle_statuses as string[] | null) ?? [
                  "published",
                ],
              auto_flag_source_corrections: Boolean(
                values.auto_flag_source_corrections ?? true,
              ),
              change_reason: String(values.change_reason),
              created_by: (values.created_by as string | null) ?? null,
              created_at: now,
            };
            db.editorial_update_monitor_policies.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_update_proposals") {
            const row: DbEditorialUpdateProposalRow = {
              id: nextUuid("50"),
              dossier_id: String(values.dossier_id),
              news_item_id: String(values.news_item_id),
              policy_id: String(values.policy_id),
              policy_version: Number(values.policy_version),
              monitored_lifecycle_status: String(values.monitored_lifecycle_status),
              update_kind: values.update_kind as DbEditorialUpdateProposalRow["update_kind"],
              impact_level: values.impact_level as DbEditorialUpdateProposalRow["impact_level"],
              relevance_score: Number(values.relevance_score),
              proposal_status:
                values.proposal_status as DbEditorialUpdateProposalRow["proposal_status"],
              dismissal_reason: (values.dismissal_reason as string | null) ?? null,
              source_name: String(values.source_name),
              source_url: String(values.source_url),
              consulted_at: String(values.consulted_at ?? now),
              is_original_source_correction: Boolean(values.is_original_source_correction),
              before_snapshot: (values.before_snapshot as Record<string, unknown> | null) ?? {},
              proposed_after_snapshot:
                (values.proposed_after_snapshot as Record<string, unknown> | null) ?? {},
              diff_entries: values.diff_entries ?? [],
              affected_publications: values.affected_publications ?? [],
              affected_versions_summary:
                (values.affected_versions_summary as Record<string, unknown> | null) ?? {},
              proposal_payload:
                (values.proposal_payload as Record<string, unknown> | null) ?? {},
              provider_config_id: (values.provider_config_id as string | null) ?? null,
              provider_code: String(values.provider_code),
              model_name: String(values.model_name),
              cost_usd: Number(values.cost_usd ?? 0),
              detected_by_actor_type:
                values.detected_by_actor_type as DbEditorialUpdateProposalRow["detected_by_actor_type"],
              detected_by_admin_id: (values.detected_by_admin_id as string | null) ?? null,
              detected_by_job_id: (values.detected_by_job_id as string | null) ?? null,
              decision_notes: null,
              decided_by_admin_id: null,
              decided_at: null,
              applied_version_id: null,
              editorial_correction_id: null,
              created_at: now,
              updated_at: now,
            };
            db.editorial_update_proposals.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossier_versions") {
            const row: DbDossierVersionRow = {
              id: nextUuid("61"),
              dossier_id: String(values.dossier_id),
              version_number: Number(values.version_number),
              parent_version_id: (values.parent_version_id as string | null) ?? null,
              title: String(values.title),
              summary: String(values.summary),
              context_notes: (values.context_notes as string | null) ?? null,
              editorial_status:
                values.editorial_status as DbDossierVersionRow["editorial_status"],
              snapshot_payload:
                (values.snapshot_payload as Record<string, unknown> | null) ?? {},
              content_sha256: String(values.content_sha256),
              change_reason: String(values.change_reason),
              created_by: String(values.created_by),
              created_at: now,
            };
            db.editorial_dossier_versions.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_corrections") {
            db.editorial_corrections.push(inserted);
          } else if (table === "cost_ledger") {
            db.cost_ledger.push(inserted);
          } else if (table === "audit_events") {
            db.audit_events.push(inserted);
          }

          return {
            select() {
              return {
                single: () => Promise.resolve({ data: inserted, error: null }),
                maybeSingle: () => Promise.resolve({ data: inserted, error: null }),
              };
            },
            then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
              onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve({ data: inserted, error: null }).then(
                onfulfilled,
                onrejected,
              );
            },
          };
        },
        update(values: Record<string, unknown>) {
          const filters: Array<(r: Record<string, unknown>) => boolean> = [];
          const applyUpdate = () => {
            const rows = (db[table as keyof InMemoryUpdatesDb] ?? []) as unknown as Array<
              Record<string, unknown>
            >;
            let lastUpdated: Record<string, unknown> | null = null;
            for (const row of rows) {
              if (filters.every((fn) => fn(row))) {
                Object.assign(row, values);
                lastUpdated = row;
              }
            }
            return lastUpdated;
          };

          const chain = {
            eq(col: string, val: unknown) {
              filters.push((r) => r[col] === val);
              return chain;
            },
            select() {
              const updated = applyUpdate();
              return {
                single: () => Promise.resolve({ data: updated, error: null }),
                maybeSingle: () => Promise.resolve({ data: updated, error: null }),
              };
            },
            then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
              onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              const updated = applyUpdate();
              return Promise.resolve({ data: updated, error: null }).then(
                onfulfilled,
                onrejected,
              );
            },
          };
          return chain;
        },
      };
    },
  };
}

describe("US-014 Flujo propuesta → aprobación humana → nueva versión, multicanal y seguridad", () => {
  let db: InMemoryUpdatesDb;
  let client: DossierSupabaseClient;

  beforeEach(() => {
    db = createSeededUpdatesDb();
    client = createFakeUpdatesClient(db);
    getAdminAuthContextMock.mockReset();
    createSupabaseServerClientMock.mockReset();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  it("UPD-INT-01: detecta fe de erratas de fuente original, identifica los 3 canales publicados (YouTube, TikTok, Instagram), NO aplica antes de aprobar y crea v2 al aprobar", async () => {
    // 1. Detectar actualización vía API
    const monRes = await postMonitorUpdateRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${DOSSIER_ID}/updates`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceName: "Secretaría de Salud Querétaro",
          sourceUrl: "https://salud.queretaro.gob.mx/fe-de-erratas-vacunacion",
          updateExcerpt:
            "Fe de erratas: corregimos la cifra del boletín anterior; serán 140 mil dosis a partir del 16 de diciembre de 2026.",
          proposedTitle:
            "Secretaría de Salud corrige campaña de vacunación: 140 mil dosis desde el 16 de diciembre de 2026",
          proposedSummary:
            "Fe de erratas oficial: la Secretaría de Salud rectifica que la jornada contempla 140 mil dosis a partir del 16 de diciembre de 2026 en 12 municipios de Querétaro.",
        }),
      }),
      { params: Promise.resolve({ id: DOSSIER_ID }) },
    );

    expect(monRes.status).toBe(201);
    const monBody = await monRes.json();
    expect(monBody.proposal.proposalStatus).toBe("propuesta");
    expect(monBody.proposal.updateKind).toBe("correccion_fuente");
    expect(monBody.proposal.impactLevel).toBe("critico");
    expect(monBody.proposal.affectedPublications).toHaveLength(3);
    expect(monBody.proposal.affectedVersionsSummary.publication_channels).toEqual([
      "instagram",
      "tiktok",
      "youtube",
    ]);

    // ANTES DE APROBACIÓN: el expediente conserva v1 intacta
    expect(db.editorial_dossiers[0].current_version_number).toBe(1);
    expect(db.editorial_dossier_versions).toHaveLength(1);

    // 2. Aprobar explícitamente vía API -> genera v2 conservando v1
    const proposalId = monBody.proposal.id;
    const approveRes = await postDecideUpdateRoute(
      new Request(
        `http://localhost:3000/api/admin/dossiers/${DOSSIER_ID}/updates/${proposalId}/decide`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            decision: "approve",
            decisionNotes: "Aprobada tras fe de erratas oficial; preparar actualización manual en canales.",
          }),
        },
      ),
      { params: Promise.resolve({ id: DOSSIER_ID, proposalId }) },
    );

    expect(approveRes.status).toBe(200);
    const approveBody = await approveRes.json();
    expect(approveBody.proposal.proposalStatus).toBe("aprobada_y_aplicada");
    expect(approveBody.proposal.decidedByName).toBe("Dirección Editorial");
    expect(approveBody.createdVersion.version_number).toBe(2);
    expect(approveBody.editorialCorrectionId).toBeTruthy();

    // v1 conservada + v2 creada + publicaciones originales NO republicadas automáticamente
    expect(db.editorial_dossier_versions).toHaveLength(2);
    expect(db.editorial_dossiers[0].current_version_number).toBe(2);
    expect(db.publications).toHaveLength(3);

    // El detalle del expediente muestra historial comparativo antes/después y aprobador
    const detailRes = await getDossierDetailRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${DOSSIER_ID}`),
      { params: Promise.resolve({ id: DOSSIER_ID }) },
    );
    const detail = await detailRes.json();
    expect(detail.updateProposals).toHaveLength(1);
    expect(detail.updateProposals[0].appliedVersionNumber).toBe(2);
    expect(detail.updateProposals[0].decidedByName).toBe("Dirección Editorial");
    expect(detail.updateProposals[0].diffEntries.length).toBeGreaterThanOrEqual(2);
  });

  it("UPD-INT-02: actualización irrelevante se descarta con motivo y rechazo humano conserva v1 intacta", async () => {
    const actor = toHumanDossierActor(ACTIVE_SESSION);

    // Irrelevante
    const irrelevant = await monitorDossierForUpdates(client, actor, DOSSIER_ID, {
      sourceName: "Espejo Sin Cambios",
      sourceUrl: "https://espejo.example/nota",
      updateExcerpt:
        "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
      proposedTitle: db.editorial_dossiers[0].title,
      proposedSummary: db.editorial_dossiers[0].summary,
    });

    expect(irrelevant.ok).toBe(true);
    if (!irrelevant.ok) return;
    expect(irrelevant.data.proposal.proposalStatus).toBe("descartada_irrelevante");
    expect(irrelevant.data.proposal.dismissalReason).toContain("relevancia insuficiente");
    expect(db.editorial_dossier_versions).toHaveLength(1);

    // Relevante pero rechazada por el admin
    const relevant = await monitorDossierForUpdates(client, actor, DOSSIER_ID, {
      sourceName: "Medio Tercero",
      sourceUrl: "https://tercero.example/actualizacion",
      updateExcerpt:
        "Declaró posteriormente un vocero que podrían sumarse 200 mil dosis el 20 de diciembre de 2026.",
      proposedSummary:
        "Vocero anunció 200 mil dosis adicionales para el 20 de diciembre de 2026.",
    });
    expect(relevant.ok).toBe(true);
    if (!relevant.ok) return;

    const rejected = await decideUpdateProposal(
      client,
      actor,
      DOSSIER_ID,
      relevant.data.proposal.id,
      {
        decision: "reject",
        decisionNotes: "Falta confirmación documental oficial antes de modificar v1.",
      },
    );
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) return;
    expect(rejected.data.proposal.proposalStatus).toBe("rechazada");
    expect(rejected.data.createdVersion).toBeNull();
    expect(db.editorial_dossier_versions).toHaveLength(1);
  });

  it("UPD-INT-03: versiona política de umbral, registra costo FR-29, bloquea worker al aprobar y confirma cero service_role", async () => {
    const polRes = await postUpdatePolicyRoute(
      new Request("http://localhost:3000/api/admin/dossiers/update-policy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minRelevanceScore: 55,
          autoFlagSourceCorrections: true,
          changeReason: "Subir umbral para reducir ruido en actualizaciones menores.",
        }),
      }),
    );
    expect(polRes.status).toBe(201);
    const getPolRes = await getUpdatePolicyRoute(
      new Request("http://localhost:3000/api/admin/dossiers/update-policy"),
    );
    const polBody = await getPolRes.json();
    expect(polBody.activePolicy.versionNumber).toBe(2);

    // Costo registrado con LLM comparator
    const actor = toHumanDossierActor(ACTIVE_SESSION);
    const monitored = await monitorDossierForUpdates(
      client,
      actor,
      DOSSIER_ID,
      {
        sourceName: "Medio Oficial",
        sourceUrl: "https://salud.queretaro.gob.mx/actualizacion-2",
        updateExcerpt: "Actualización oficial: 150 mil dosis confirmadas el 17 de diciembre de 2026.",
        proposedSummary: "Se confirman 150 mil dosis a partir del 17 de diciembre de 2026.",
      },
      {
        llmComparator: async ({ baseProposal }) => ({
          proposal: baseProposal,
          providerCode: "openai-compatible",
          modelName: "gpt-diff-v1",
          costUsd: 0.0031,
        }),
      },
    );
    expect(monitored.ok).toBe(true);
    if (!monitored.ok) return;
    expect(db.cost_ledger).toHaveLength(1);
    expect(db.cost_ledger[0].operation_name).toBe("editorial_update_monitor");

    // Worker NO puede aprobar ni aplicar correcciones (403)
    const workerApprove = await decideUpdateProposal(
      client,
      { kind: "worker", identifier: "cron-bot" },
      DOSSIER_ID,
      monitored.data.proposal.id,
      { decision: "approve", decisionNotes: "Intento de auto-aprobación worker." },
    );
    expect(workerApprove.ok).toBe(false);
    if (!workerApprove.ok) expect(workerApprove.statusCode).toBe(403);

    // Escaneo estático cero service_role
    const filesToScan = [
      path.join(process.cwd(), "src", "lib", "dossier", "updates.ts"),
      path.join(process.cwd(), "src", "lib", "dossier", "updates-server.ts"),
      path.join(process.cwd(), "src", "app", "api", "admin", "dossiers", "[id]", "updates", "route.ts"),
      path.join(
        process.cwd(),
        "src",
        "app",
        "api",
        "admin",
        "dossiers",
        "[id]",
        "updates",
        "[proposalId]",
        "decide",
        "route.ts",
      ),
      path.join(process.cwd(), "src", "app", "api", "admin", "dossiers", "update-policy", "route.ts"),
    ];
    for (const filePath of filesToScan) {
      const content = readFileSync(filePath, "utf8");
      expect(content).not.toContain("createSupabaseAdminClient");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });
});
