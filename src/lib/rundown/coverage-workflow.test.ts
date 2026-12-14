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

import {
  GET as getCoverageRoute,
  POST as postCoverageRoute,
} from "@/app/api/admin/rundown/coverage/route";
import {
  GET as getPolicyRoute,
  POST as postPolicyRoute,
} from "@/app/api/admin/rundown/policy/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import type { NewsSupabaseClient } from "@/lib/news/server";
import { DEFAULT_SECTION_COVERAGE_POLICY } from "@/lib/rundown/coverage";
import {
  type DbRundownCoverageProposalRow,
  type DbSectionCoveragePolicyRow,
  evaluateAndRecordRundownCoverage,
} from "@/lib/rundown/coverage-server";

const ADMIN_ID = "90000000-0000-4000-8000-000000000013";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000013";
const POLICY_V1_ID = "30000000-0000-4000-8000-000000000013";
const DOSSIER_WEAK_ID = "60000000-0000-4000-8000-000000000013";
const NEWS_WEAK_ID = "70000000-0000-4000-8000-000000000013";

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

interface InMemoryRundownDb {
  editorial_section_coverage_policies: DbSectionCoveragePolicyRow[];
  rundown_coverage_proposals: DbRundownCoverageProposalRow[];
  news_items: Array<Record<string, unknown>>;
  news_editorial_evaluations: Array<Record<string, unknown>>;
  editorial_dossiers: Array<Record<string, unknown>>;
  provider_configs: Array<Record<string, unknown>>;
  admin_profiles: Array<Record<string, unknown>>;
  cost_ledger: Array<Record<string, unknown>>;
  audit_events: Array<Record<string, unknown>>;
}

function createSeededRundownDb(): InMemoryRundownDb {
  return {
    editorial_section_coverage_policies: [
      {
        id: POLICY_V1_ID,
        version_number: 1,
        is_active: true,
        min_qualified_news_per_section: 2,
        min_composite_priority: 55,
        min_reliability_score: 50,
        exclude_low_reliability: true,
        default_section_duration_sec: 120,
        min_reduced_duration_sec: 45,
        reduction_ratio: 0.5,
        section_keys: [...DEFAULT_SECTION_COVERAGE_POLICY.sectionKeys],
        change_reason: "Política inicial US-013 v1.",
        created_by: null,
        created_at: "2026-12-14T08:00:00.000Z",
      },
    ],
    rundown_coverage_proposals: [],
    news_items: [
      // Sección economia: 2 noticias calificadas -> SUFICIENTE
      {
        id: "70000000-0000-4000-8000-000000000001",
        title: "Banxico recorta tasa de interés en 25 puntos base",
        summary: "Comunicado oficial con impacto nacional.",
        media_outlet: "Banco de México",
        canonical_url: "https://banxico.org.mx/nota-1",
        region_scope: "mexico",
        regions: ["mexico"],
        topic_key: "economia",
        suggested_section_key: "economia",
        ai_priority: 85,
        evaluation_scores: { confiabilidad: 92 },
        reliability_flag: "normal",
        verification_status: "verificado",
        duplicate_of_news_item_id: null,
        created_at: "2026-12-14T15:00:00.000Z",
      },
      {
        id: "70000000-0000-4000-8000-000000000002",
        title: "Exportaciones mexicanas suben en el trimestre",
        summary: "Datos oficiales del INEGI sobre manufactura.",
        media_outlet: "INEGI",
        canonical_url: "https://inegi.org.mx/nota-2",
        region_scope: "mexico",
        regions: ["mexico"],
        topic_key: "economia",
        suggested_section_key: "economia",
        ai_priority: 72,
        evaluation_scores: { confiabilidad: 88 },
        reliability_flag: "normal",
        verification_status: "verificado",
        duplicate_of_news_item_id: null,
        created_at: "2026-12-14T15:10:00.000Z",
      },
      // Sección queretaro: 1 sola noticia débil (baja_confiabilidad) -> COBERTURA INSUFICIENTE
      {
        id: NEWS_WEAK_ID,
        title: "Reporte sin confirmar de cierre vial en Querétaro",
        summary: "Sin datos verificables.",
        media_outlet: "Foro Local",
        canonical_url: "https://forolocal.example/cierre-qro",
        region_scope: "queretaro",
        regions: ["queretaro"],
        topic_key: "movilidad",
        suggested_section_key: "movilidad",
        ai_priority: 32,
        evaluation_scores: { confiabilidad: 25 },
        reliability_flag: "baja_confiabilidad",
        verification_status: "verificacion_insuficiente",
        duplicate_of_news_item_id: null,
        created_at: "2026-12-14T15:20:00.000Z",
      },
      // Sección internacional: 0 noticias -> VACÍA (COBERTURA INSUFICIENTE)
    ],
    news_editorial_evaluations: [],
    editorial_dossiers: [
      {
        id: DOSSIER_WEAK_ID,
        news_item_id: NEWS_WEAK_ID,
        dossier_code: "EXP-2026-QRO-1",
      },
    ],
    provider_configs: [],
    admin_profiles: [{ id: ADMIN_ID, display_name: "Dirección Editorial" }],
    cost_ledger: [],
    audit_events: [],
  };
}

function createFakeRundownClient(db: InMemoryRundownDb): NewsSupabaseClient {
  let seq = 300;
  const nextUuid = (prefix: string) =>
    `${prefix}000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  function buildSelectChain(table: keyof InMemoryRundownDb) {
    type FilterFn = (row: Record<string, unknown>) => boolean;
    const filters: FilterFn[] = [];
    let limitCount: number | null = null;

    const resolveRows = () => {
      const source = (db[table] ?? []) as unknown as Array<Record<string, unknown>>;
      const filtered = source.filter((row) => filters.every((fn) => fn(row)));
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
      gte(col: string, val: unknown) {
        filters.push((r) => String(r[col] ?? "") >= String(val));
        return chain;
      },
      order() {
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
          return buildSelectChain(table as keyof InMemoryRundownDb);
        },
        insert(values: Record<string, unknown>) {
          const now = "2026-12-14T20:00:00.000Z";
          let inserted: Record<string, unknown> = { id: nextUuid("10"), ...values, created_at: now };

          if (table === "editorial_section_coverage_policies") {
            const row: DbSectionCoveragePolicyRow = {
              id: nextUuid("30"),
              version_number: Number(values.version_number),
              is_active: Boolean(values.is_active),
              min_qualified_news_per_section: Number(values.min_qualified_news_per_section),
              min_composite_priority: Number(values.min_composite_priority),
              min_reliability_score: Number(values.min_reliability_score),
              exclude_low_reliability: Boolean(values.exclude_low_reliability),
              default_section_duration_sec: Number(values.default_section_duration_sec),
              min_reduced_duration_sec: Number(values.min_reduced_duration_sec),
              reduction_ratio: Number(values.reduction_ratio),
              section_keys: (values.section_keys as string[] | null) ?? [
                ...DEFAULT_SECTION_COVERAGE_POLICY.sectionKeys,
              ],
              change_reason: String(values.change_reason),
              created_by: (values.created_by as string | null) ?? null,
              created_at: now,
            };
            db.editorial_section_coverage_policies.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "rundown_coverage_proposals") {
            const row: DbRundownCoverageProposalRow = {
              id: nextUuid("45"),
              edition_id: (values.edition_id as string | null) ?? null,
              dossier_id: (values.dossier_id as string | null) ?? null,
              news_item_id: (values.news_item_id as string | null) ?? null,
              section_key: String(values.section_key),
              policy_id: String(values.policy_id),
              policy_version: Number(values.policy_version),
              coverage_status:
                values.coverage_status as DbRundownCoverageProposalRow["coverage_status"],
              qualified_news_count: Number(values.qualified_news_count),
              weak_news_count: Number(values.weak_news_count),
              total_candidates_count: Number(values.total_candidates_count),
              coverage_reason: String(values.coverage_reason),
              alternatives: values.alternatives,
              duration_reduction_proposal: values.duration_reduction_proposal ?? null,
              approval_gate:
                values.approval_gate as DbRundownCoverageProposalRow["approval_gate"],
              provider_config_id: (values.provider_config_id as string | null) ?? null,
              provider_code: String(values.provider_code),
              model_name: String(values.model_name),
              cost_usd: Number(values.cost_usd ?? 0),
              generated_by_actor_type:
                values.generated_by_actor_type as DbRundownCoverageProposalRow["generated_by_actor_type"],
              generated_by_admin_id: (values.generated_by_admin_id as string | null) ?? null,
              generated_by_job_id: (values.generated_by_job_id as string | null) ?? null,
              created_at: now,
            };
            db.rundown_coverage_proposals.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "audit_events") {
            db.audit_events.push(inserted);
          } else if (table === "cost_ledger") {
            db.cost_ledger.push(inserted);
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
            const rows = (db[table as keyof InMemoryRundownDb] ?? []) as unknown as Array<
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

describe("US-013 Integración de tablero de escaleta, registro en expediente y guardrails", () => {
  let db: InMemoryRundownDb;
  let client: NewsSupabaseClient;

  beforeEach(() => {
    db = createSeededRundownDb();
    client = createFakeRundownClient(db);
    getAdminAuthContextMock.mockReset();
    createSupabaseServerClientMock.mockReset();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  it("NOF-INT-01: evalúa los 3 escenarios (suficiente, débil, vacía), registra propuestas vinculadas al expediente con fecha/proceso/motivo y no activa en suficiente", async () => {
    const postRes = await postCoverageRoute(
      new Request("http://localhost:3000/api/admin/rundown/coverage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sectionKeys: ["economia", "queretaro", "internacional"],
          recordProposals: true,
        }),
      }),
    );

    expect(postRes.status).toBe(201);
    const body = await postRes.json();

    expect(body.sufficientCount).toBe(1);
    expect(body.insufficientCount).toBe(2);
    // Solo se registraron propuestas para queretaro (débil) e internacional (vacía); economia (suficiente) NO se activó
    expect(body.recordedProposals).toHaveLength(2);
    expect(body.recordedProposals.map((p: { sectionKey: string }) => p.sectionKey).sort()).toEqual([
      "internacional",
      "queretaro",
    ]);

    const qroProposal = db.rundown_coverage_proposals.find(
      (p) => p.section_key === "queretaro",
    );
    expect(qroProposal?.dossier_id).toBe(DOSSIER_WEAK_ID);
    expect(qroProposal?.approval_gate).toBe("awaiting_approval");

    // Auditoría en expediente con fecha, proceso y motivo
    expect(
      db.audit_events.some(
        (e) =>
          e.action === "editorial.rundown_coverage_proposal_recorded" &&
          e.entity_id === DOSSIER_WEAK_ID,
      ),
    ).toBe(true);

    // Tablero GET refleja visualmente el estado
    const getRes = await getCoverageRoute();
    expect(getRes.status).toBe(200);
    const snap = await getRes.json();
    expect(
      snap.sections.find((s: { section_key: string }) => s.section_key === "economia")
        .coverage_status,
    ).toBe("suficiente");
    expect(
      snap.sections.find((s: { section_key: string }) => s.section_key === "queretaro")
        .coverage_status,
    ).toBe("cobertura_insuficiente");
    expect(
      snap.sections.find((s: { section_key: string }) => s.section_key === "internacional")
        .coverage_status,
    ).toBe("cobertura_insuficiente");
  });

  it("NOF-INT-02 (prueba negativa LLM): rechaza con 422 si un LLM intenta inventar contenido factual sin fuente", async () => {
    const result = await evaluateAndRecordRundownCoverage(
      client,
      { sectionKeys: ["internacional"], recordProposals: true },
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        llmDrafter: async ({ assessment }) => ({
          assessment: {
            ...assessment,
            alternatives: [
              {
                tipo: "contexto",
                titulo: "Hoy ocurrió una caída de 18% en mercados europeos",
                etiqueta_origen: "sugerencia_editorial",
                es_noticia_nueva: false,
                justificacion: "Intento de relleno factual sin fuente.",
                guia_editorial: "Hoy ocurrió un desplome de 18% con 500 millones en pérdidas.",
                fuentes_respaldo: [],
                afirmaciones_factuales: [],
              },
              ...assessment.alternatives.slice(1),
            ],
          },
          providerCode: "openai-compatible",
          modelName: "gpt-test",
          costUsd: 0.001,
        }),
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.statusCode).toBe(422);
      expect(result.code).toBe("NO_FILLER_VIOLATION");
    }
    expect(db.rundown_coverage_proposals).toHaveLength(0);
  });

  it("NOF-INT-03: GET/POST /api/admin/rundown/policy versiona umbrales de cobertura y protege 401/403 + cero service_role", async () => {
    const postRes = await postPolicyRoute(
      new Request("http://localhost:3000/api/admin/rundown/policy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minQualifiedNewsPerSection: 3,
          minCompositePriority: 60,
          minReliabilityScore: 55,
          excludeLowReliability: true,
          defaultSectionDurationSec: 120,
          minReducedDurationSec: 50,
          reductionRatio: 0.5,
          changeReason: "Elevar exigencia de cobertura para edición nocturna.",
        }),
      }),
    );
    expect(postRes.status).toBe(201);
    const created = await postRes.json();
    expect(created.versionNumber).toBe(2);

    const getRes = await getPolicyRoute();
    expect(getRes.status).toBe(200);
    const policyBody = await getRes.json();
    expect(policyBody.activePolicy.versionNumber).toBe(2);
    expect(policyBody.history).toHaveLength(2);

    // 401 sin sesión
    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "unauthenticated",
      reason: "no_session",
    });
    const unauth = await getCoverageRoute();
    expect(unauth.status).toBe(401);

    // Escaneo estático cero service_role
    const filesToScan = [
      path.join(process.cwd(), "src", "lib", "rundown", "coverage.ts"),
      path.join(process.cwd(), "src", "lib", "rundown", "coverage-server.ts"),
      path.join(process.cwd(), "src", "app", "api", "admin", "rundown", "coverage", "route.ts"),
      path.join(process.cwd(), "src", "app", "api", "admin", "rundown", "policy", "route.ts"),
      path.join(process.cwd(), "src", "components", "rundown", "RundownCoverageWorkspace.tsx"),
    ];
    for (const filePath of filesToScan) {
      const content = readFileSync(filePath, "utf8");
      expect(content).not.toContain("createSupabaseAdminClient");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });
});
