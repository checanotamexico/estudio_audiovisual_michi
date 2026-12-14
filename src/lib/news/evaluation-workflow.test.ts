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

import { POST as postEvaluateRoute } from "@/app/api/admin/news/evaluate/route";
import {
  GET as getWeightsRoute,
  POST as postWeightsRoute,
} from "@/app/api/admin/news/evaluation-weights/route";
import { GET as getNewsCenterRoute } from "@/app/api/admin/news/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  DEFAULT_EVALUATION_WEIGHTS,
  EVALUATION_PROMPT_VERSION,
  EVALUATION_RUBRIC_VERSION,
  evaluateNewsItemDeterministic,
} from "@/lib/news/evaluation";
import {
  type DbEvaluationWeightConfigRow,
  type DbNewsEditorialEvaluationRow,
  evaluateNewsItems,
} from "@/lib/news/evaluation-server";
import { NOT_AVAILABLE_VALUE } from "@/lib/news/schema";
import {
  type DbEditorialSourceRow,
  type DbNewsItemResearchRow,
  type DbProviderConfigRow,
  type NewsSupabaseClient,
  getNewsCenterSnapshot,
} from "@/lib/news/server";

const ADMIN_ID = "90000000-0000-4000-8000-000000000011";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000011";
const PROVIDER_ID = "80000000-0000-4000-8000-000000000011";
const SOURCE_HIGH_ID = "50000000-0000-4000-8000-000000000011";
const SOURCE_LOW_ID = "50000000-0000-4000-8000-000000000012";
const NEWS_CRITICAL_ID = "70000000-0000-4000-8000-000000000001";
const NEWS_DECLARATION_ID = "70000000-0000-4000-8000-000000000002";
const NEWS_SPARSE_ID = "70000000-0000-4000-8000-000000000003";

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

interface InMemoryEvalDb {
  editorial_sources: DbEditorialSourceRow[];
  news_items: DbNewsItemResearchRow[];
  news_source_fetch_logs: Array<Record<string, unknown>>;
  production_jobs: Array<Record<string, unknown>>;
  provider_configs: DbProviderConfigRow[];
  editorial_evaluation_weight_configs: DbEvaluationWeightConfigRow[];
  news_editorial_evaluations: DbNewsEditorialEvaluationRow[];
  cost_ledger: Array<Record<string, unknown>>;
  audit_events: Array<Record<string, unknown>>;
}

function createSeededEvalDb(): InMemoryEvalDb {
  return {
    editorial_sources: [
      {
        id: SOURCE_HIGH_ID,
        slug: "oficial-came",
        name: "Portal Oficial CAMe",
        source_type: "official",
        region_scope: "cdmx",
        base_url: "https://came.gob.mx/rss",
        reliability_tier: "high",
        topics: ["medio_ambiente", "politica"],
        fetch_config: {},
        schedule_cron: "0 */2 * * *",
        rate_limit_per_hour: 60,
        is_active: true,
        last_consulted_at: "2026-12-14T16:00:00.000Z",
        last_fetch_status: "success",
        last_error: null,
        created_at: "2026-12-14T08:00:00.000Z",
      },
      {
        id: SOURCE_LOW_ID,
        slug: "foro-sin-verificar",
        name: "Foro Vecinal",
        source_type: "web",
        region_scope: "queretaro",
        base_url: "https://foro.example",
        reliability_tier: "requires_corroboration",
        topics: ["general"],
        fetch_config: {},
        schedule_cron: "0 */4 * * *",
        rate_limit_per_hour: 30,
        is_active: true,
        last_consulted_at: "2026-12-14T16:00:00.000Z",
        last_fetch_status: "success",
        last_error: null,
        created_at: "2026-12-14T08:00:00.000Z",
      },
    ],
    news_items: [
      {
        id: NEWS_CRITICAL_ID,
        source_id: SOURCE_HIGH_ID,
        external_ref: "came-1",
        title:
          "Activan Fase 1 de contingencia ambiental y Doble Hoy No Circula hoy en CDMX y Edomex",
        summary:
          "La CAMe publicó la alerta ambiental de emergencia por ozono que impacta a millones de usuarios y transporte público en la Zona Metropolitana del Valle de México.",
        region_scope: "cdmx",
        suggested_section_key: "medio_ambiente",
        lifecycle_status: "ingested",
        selection_gate: "awaiting_approval",
        content_sha256: "a".repeat(64),
        published_source_at: "2026-12-14T15:30:00.000Z",
        canonical_url: "https://came.gob.mx/comunicados/contingencia-fase-1",
        media_outlet: "Portal Oficial CAMe",
        author_name: "CAMe",
        language_code: "es",
        regions: ["cdmx", "edomex", "mexico"],
        topic_key: "medio_ambiente",
        consulted_at: "2026-12-14T16:00:00.000Z",
        raw_payload: {},
        dedupe_cluster_key: "cluster-1",
        duplicate_of_news_item_id: null,
        similarity_score: null,
        collected_by_job_id: null,
        latest_evaluation_id: null,
        reliability_flag: null,
        claim_nature: null,
        created_at: "2026-12-14T16:00:00.000Z",
      },
      {
        id: NEWS_DECLARATION_ID,
        source_id: SOURCE_HIGH_ID,
        external_ref: "pol-2",
        title: "Secretaría de Hacienda afirmó en conferencia que no habrá nuevos impuestos en 2027",
        summary:
          "En conferencia de prensa, la dependencia aseguró que el presupuesto mantendrá apoyos sociales y pidió aprobar la ley de ingresos.",
        region_scope: "mexico",
        suggested_section_key: "politica",
        lifecycle_status: "ingested",
        selection_gate: "awaiting_approval",
        content_sha256: "b".repeat(64),
        published_source_at: "2026-12-14T12:00:00.000Z",
        canonical_url: "https://hacienda.example/conferencia-2027",
        media_outlet: "Crónica Nacional",
        author_name: "Sofía Herrera",
        language_code: "es",
        regions: ["mexico"],
        topic_key: "politica",
        consulted_at: "2026-12-14T13:00:00.000Z",
        raw_payload: {},
        dedupe_cluster_key: "cluster-2",
        duplicate_of_news_item_id: null,
        similarity_score: null,
        collected_by_job_id: null,
        latest_evaluation_id: null,
        reliability_flag: null,
        claim_nature: null,
        created_at: "2026-12-14T13:00:00.000Z",
      },
      {
        id: NEWS_SPARSE_ID,
        source_id: SOURCE_LOW_ID,
        external_ref: "sparse-3",
        title: "Se rumora cierre vial sin confirmar",
        summary: "Sin detalles.",
        region_scope: "queretaro",
        suggested_section_key: "general",
        lifecycle_status: "ingested",
        selection_gate: "awaiting_approval",
        content_sha256: "c".repeat(64),
        published_source_at: null,
        canonical_url: null,
        media_outlet: NOT_AVAILABLE_VALUE,
        author_name: NOT_AVAILABLE_VALUE,
        language_code: "es",
        regions: ["queretaro"],
        topic_key: "general",
        consulted_at: "2026-12-14T17:00:00.000Z",
        raw_payload: {},
        dedupe_cluster_key: "cluster-3",
        duplicate_of_news_item_id: null,
        similarity_score: null,
        collected_by_job_id: null,
        latest_evaluation_id: null,
        reliability_flag: null,
        claim_nature: null,
        created_at: "2026-12-14T17:00:00.000Z",
      },
    ],
    news_source_fetch_logs: [],
    production_jobs: [],
    provider_configs: [
      {
        id: PROVIDER_ID,
        capability: "text",
        provider_code: "michi-eval-llm",
        display_name: "Evaluador Editorial LLM",
        priority_order: 1,
        non_secret_config: {},
        is_active: true,
      },
    ],
    editorial_evaluation_weight_configs: [
      {
        id: "30000000-0000-4000-8000-000000000001",
        version_number: 1,
        is_active: true,
        weights: { ...DEFAULT_EVALUATION_WEIGHTS },
        rubric_version: EVALUATION_RUBRIC_VERSION,
        change_reason: "Configuración inicial de pesos editoriales v1.",
        created_by: null,
        created_at: "2026-12-14T08:00:00.000Z",
      },
    ],
    news_editorial_evaluations: [],
    cost_ledger: [],
    audit_events: [],
  };
}

function createFakeEvalClient(db: InMemoryEvalDb): NewsSupabaseClient {
  let seq = 100;
  const nextUuid = (prefix: string) =>
    `${prefix}000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  function buildSelectChain(table: keyof InMemoryEvalDb) {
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
          return buildSelectChain(table as keyof InMemoryEvalDb);
        },
        insert(values: Record<string, unknown>) {
          const now = "2026-12-14T18:05:00.000Z";
          let inserted: Record<string, unknown> = { ...values };

          if (table === "editorial_evaluation_weight_configs") {
            const row: DbEvaluationWeightConfigRow = {
              id: nextUuid("30"),
              version_number: Number(values.version_number),
              is_active: Boolean(values.is_active),
              weights: values.weights as Record<string, number>,
              rubric_version: String(values.rubric_version ?? EVALUATION_RUBRIC_VERSION),
              change_reason: String(values.change_reason),
              created_by: (values.created_by as string | null) ?? null,
              created_at: now,
            };
            db.editorial_evaluation_weight_configs.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "news_editorial_evaluations") {
            const row: DbNewsEditorialEvaluationRow = {
              id: nextUuid("40"),
              news_item_id: String(values.news_item_id),
              evaluation_version: Number(values.evaluation_version),
              parent_evaluation_id: (values.parent_evaluation_id as string | null) ?? null,
              news_content_sha256: String(values.news_content_sha256),
              weight_config_id: String(values.weight_config_id),
              weight_config_version: Number(values.weight_config_version),
              prompt_version: String(values.prompt_version),
              rubric_version: String(values.rubric_version),
              scores: values.scores as Record<string, number>,
              composite_priority: Number(values.composite_priority),
              priority_band: values.priority_band as DbNewsEditorialEvaluationRow["priority_band"],
              reliability_flag:
                values.reliability_flag as DbNewsEditorialEvaluationRow["reliability_flag"],
              claim_nature: values.claim_nature as DbNewsEditorialEvaluationRow["claim_nature"],
              classified_elements: values.classified_elements,
              rationale: String(values.rationale),
              cited_source_evidence: values.cited_source_evidence,
              missing_data_notes: (values.missing_data_notes as string[] | null) ?? [],
              provider_config_id: (values.provider_config_id as string | null) ?? null,
              provider_code: String(values.provider_code),
              model_name: String(values.model_name),
              cost_usd: Number(values.cost_usd ?? 0),
              evaluated_by_admin_id: (values.evaluated_by_admin_id as string | null) ?? null,
              evaluated_by_job_id: (values.evaluated_by_job_id as string | null) ?? null,
              created_at: now,
            };
            db.news_editorial_evaluations.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "cost_ledger") {
            db.cost_ledger.push({ id: nextUuid("80"), ...values, created_at: now });
          } else if (table === "audit_events") {
            db.audit_events.push({ id: nextUuid("90"), ...values, created_at: now });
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
            const rows = (db[table as keyof InMemoryEvalDb] ?? []) as unknown as Array<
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

describe("US-011 Flujo completo de evaluación editorial, pesos versionados, bandeja y seguridad", () => {
  let db: InMemoryEvalDb;
  let client: NewsSupabaseClient;

  beforeEach(() => {
    db = createSeededEvalDb();
    client = createFakeEvalClient(db);
    getAdminAuthContextMock.mockReset();
    createSupabaseServerClientMock.mockReset();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  it("EVA-INT-01: POST /api/admin/news/evaluate evalúa las 3 noticias, marca baja_confiabilidad en la incompleta y NUNCA aprueba", async () => {
    const req = new Request("http://localhost:3000/api/admin/news/evaluate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    const res = await postEvaluateRoute(req);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.evaluatedCount).toBe(3);
    expect(body.lowReliabilityCount).toBe(1);
    expect(db.news_editorial_evaluations).toHaveLength(3);

    // Ninguna noticia cambia a aprobada
    for (const item of db.news_items) {
      expect(item.selection_gate).toBe("awaiting_approval");
      expect(item.lifecycle_status).toBe("evaluated");
      expect(item.latest_evaluation_id).toBeTruthy();
    }

    const sparseItem = db.news_items.find((n) => n.id === NEWS_SPARSE_ID);
    expect(sparseItem?.reliability_flag).toBe("baja_confiabilidad");
    expect(sparseItem?.claim_nature).toBe("version");
    expect(db.audit_events.filter((e) => e.action === "editorial.news_evaluated")).toHaveLength(3);
  });

  it("EVA-INT-02: cuando el contenido de una noticia cambia (content_sha256), genera evaluación v2 enlazada a v1 sin borrar historial", async () => {
    const first = await evaluateNewsItems(
      client,
      { newsItemIds: [NEWS_CRITICAL_ID] },
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        now: () => new Date("2026-12-14T18:00:00.000Z"),
      },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.evaluations[0].evaluationVersion).toBe(1);

    // Sin cambios: se omite por estar al día
    const secondNoChange = await evaluateNewsItems(
      client,
      { newsItemIds: [NEWS_CRITICAL_ID], forceReevaluate: false },
      { actorType: "admin", adminProfileId: ADMIN_ID },
    );
    expect(secondNoChange.ok).toBe(true);
    if (secondNoChange.ok) {
      expect(secondNoChange.data.evaluatedCount).toBe(0);
      expect(secondNoChange.data.skippedUpToDateCount).toBe(1);
    }

    // Cambia el contenido/hash de la noticia
    const target = db.news_items.find((n) => n.id === NEWS_CRITICAL_ID)!;
    target.content_sha256 = "f".repeat(64);
    target.summary += " Se amplió la alerta a municipios adicionales.";

    const snapshotBeforeReeval = await getNewsCenterSnapshot(client);
    const staleItem = snapshotBeforeReeval.items.find((i) => i.id === NEWS_CRITICAL_ID);
    expect(staleItem?.evaluation?.isStale).toBe(true);

    const thirdAfterChange = await evaluateNewsItems(
      client,
      { newsItemIds: [NEWS_CRITICAL_ID], forceReevaluate: false },
      { actorType: "admin", adminProfileId: ADMIN_ID },
    );
    expect(thirdAfterChange.ok).toBe(true);
    if (!thirdAfterChange.ok) return;
    expect(thirdAfterChange.data.evaluatedCount).toBe(1);
    expect(thirdAfterChange.data.evaluations[0].evaluationVersion).toBe(2);
    expect(thirdAfterChange.data.evaluations[0].parentEvaluationId).toBe(
      first.data.evaluations[0].id,
    );
    expect(db.news_editorial_evaluations).toHaveLength(2);
  });

  it("EVA-INT-03: GET/POST /api/admin/news/evaluation-weights versiona cambios de pesos y dispara reevaluación versionada", async () => {
    await evaluateNewsItems(client, {}, { actorType: "admin", adminProfileId: ADMIN_ID });

    const newWeights = {
      impacto_social: 0.25,
      relevancia_institucional: 0.15,
      urgencia: 0.2,
      actualidad: 0.1,
      consecuencias_mexico: 0.1,
      interes_publico: 0.1,
      confiabilidad: 0.1,
    };

    const postRes = await postWeightsRoute(
      new Request("http://localhost:3000/api/admin/news/evaluation-weights", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          weights: newWeights,
          changeReason: "Priorizar impacto social y urgencia en contingencia ambiental.",
        }),
      }),
    );
    expect(postRes.status).toBe(201);
    const created = await postRes.json();
    expect(created.versionNumber).toBe(2);
    expect(created.isActive).toBe(true);

    const getRes = await getWeightsRoute();
    expect(getRes.status).toBe(200);
    const historyBody = await getRes.json();
    expect(historyBody.activeConfig.versionNumber).toBe(2);
    expect(historyBody.history).toHaveLength(2);
    expect(historyBody.history.find((h: { versionNumber: number }) => h.versionNumber === 1).isActive).toBe(false);

    // Reevaluar ahora crea v2 vinculada a pesos v2
    const reeval = await evaluateNewsItems(
      client,
      { newsItemIds: [NEWS_CRITICAL_ID] },
      { actorType: "admin", adminProfileId: ADMIN_ID },
    );
    expect(reeval.ok).toBe(true);
    if (reeval.ok) {
      expect(reeval.data.weightConfigVersion).toBe(2);
      expect(reeval.data.evaluations[0].evaluationVersion).toBe(2);
      expect(reeval.data.evaluations[0].weightConfigVersion).toBe(2);
    }
  });

  it("EVA-INT-04: la bandeja ordena por prioridad compuesta DESC y filtra por dimensión, naturaleza y confiabilidad", async () => {
    await evaluateNewsItems(
      client,
      {},
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        now: () => new Date("2026-12-14T18:00:00.000Z"),
      },
    );

    const resAll = await getNewsCenterRoute(
      new Request("http://localhost:3000/api/admin/news"),
    );
    expect(resAll.status).toBe(200);
    const snapAll = await resAll.json();
    expect(snapAll.items).toHaveLength(3);
    expect(snapAll.items[0].id).toBe(NEWS_CRITICAL_ID);
    expect(snapAll.items[2].id).toBe(NEWS_SPARSE_ID);
    expect(snapAll.items[0].evaluation.compositePriority).toBeGreaterThan(
      snapAll.items[1].evaluation.compositePriority,
    );
    expect(snapAll.items[1].evaluation.compositePriority).toBeGreaterThan(
      snapAll.items[2].evaluation.compositePriority,
    );

    // Filtrar por dimensión urgencia >= 70
    const resDim = await getNewsCenterRoute(
      new Request("http://localhost:3000/api/admin/news?dimension=urgencia&minScore=70"),
    );
    const snapDim = await resDim.json();
    expect(snapDim.items).toHaveLength(1);
    expect(snapDim.items[0].id).toBe(NEWS_CRITICAL_ID);

    // Filtrar por naturaleza = declaracion
    const resDecl = await getNewsCenterRoute(
      new Request("http://localhost:3000/api/admin/news?claimNature=declaracion"),
    );
    const snapDecl = await resDecl.json();
    expect(snapDecl.items).toHaveLength(1);
    expect(snapDecl.items[0].id).toBe(NEWS_DECLARATION_ID);

    // Filtrar por baja_confiabilidad
    const resLow = await getNewsCenterRoute(
      new Request("http://localhost:3000/api/admin/news?reliabilityFlag=baja_confiabilidad"),
    );
    const snapLow = await resLow.json();
    expect(snapLow.items).toHaveLength(1);
    expect(snapLow.items[0].id).toBe(NEWS_SPARSE_ID);
  });

  it("EVA-INT-05: registra proveedor, modelo y costo (FR-29) aplicando guardrails sobre salida LLM", async () => {
    const result = await evaluateNewsItems(
      client,
      { newsItemIds: [NEWS_SPARSE_ID], useLlm: true },
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        llmEvaluator: async ({ input, weights }) => {
          const base = evaluateNewsItemDeterministic(
            input,
            weights,
            new Date("2026-12-14T18:00:00.000Z"),
          );
          return {
            output: {
              ...base,
              promptVersion: EVALUATION_PROMPT_VERSION,
              rubricVersion: EVALUATION_RUBRIC_VERSION,
              reliabilityFlag: "normal", // intenta ocultar baja confiabilidad -> guardrail debe corregirlo
              scores: { ...base.scores, confiabilidad: 95 },
            },
            providerCode: "openai-compatible",
            modelName: "gpt-editorial-eval-1",
            costUsd: 0.0025,
          };
        },
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.totalCostUsd).toBe(0.0025);
    expect(result.data.evaluations[0].providerCode).toBe("openai-compatible");
    expect(result.data.evaluations[0].modelName).toBe("gpt-editorial-eval-1");
    expect(result.data.evaluations[0].reliabilityFlag).toBe("baja_confiabilidad");
    expect(result.data.evaluations[0].scores.confiabilidad).toBeLessThanOrEqual(22);
    expect(db.cost_ledger).toHaveLength(1);
    expect(db.cost_ledger[0].operation_name).toBe("news_editorial_evaluation");
  });

  it("EVA-SEC-01: bloquea 401/403 y confirma cero referencias a service_role en rutas y servicios US-011", async () => {
    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "unauthenticated",
      reason: "no_session",
    });
    const unauthRes = await postEvaluateRoute(
      new Request("http://localhost:3000/api/admin/news/evaluate", { method: "POST" }),
    );
    expect(unauthRes.status).toBe(401);

    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "forbidden",
      reason: "inactive_admin",
    });
    const forbiddenRes = await postWeightsRoute(
      new Request("http://localhost:3000/api/admin/news/evaluation-weights", {
        method: "POST",
        body: JSON.stringify({ weights: DEFAULT_EVALUATION_WEIGHTS, changeReason: "No autorizado" }),
      }),
    );
    expect(forbiddenRes.status).toBe(403);

    const filesToScan = [
      path.join(process.cwd(), "src", "lib", "news", "evaluation.ts"),
      path.join(process.cwd(), "src", "lib", "news", "evaluation-server.ts"),
      path.join(process.cwd(), "src", "app", "api", "admin", "news", "evaluate", "route.ts"),
      path.join(
        process.cwd(),
        "src",
        "app",
        "api",
        "admin",
        "news",
        "evaluation-weights",
        "route.ts",
      ),
      path.join(process.cwd(), "src", "components", "news", "NewsCenterWorkspace.tsx"),
    ];

    for (const filePath of filesToScan) {
      const content = readFileSync(filePath, "utf8");
      expect(content).not.toContain("createSupabaseAdminClient");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });
});
