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
import { POST as postVerifyDossierRoute } from "@/app/api/admin/dossiers/[id]/verify/route";
import {
  GET as getPolicyRoute,
  POST as postPolicyRoute,
} from "@/app/api/admin/dossiers/verification-policy/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  type DbAdminProfileMinimalRow,
  type DbDossierSourceRow,
  type DbEditorialDossierRow,
  type DbNewsItemRow,
  type DossierSupabaseClient,
  toHumanDossierActor,
} from "@/lib/dossier/server";
import {
  type DbDossierVerificationReportRow,
  type DbVerificationPolicyRow,
  runDossierSourceVerification,
} from "@/lib/dossier/verification-server";

const ADMIN_ID = "90000000-0000-4000-8000-000000000012";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000012";
const PROVIDER_ID = "80000000-0000-4000-8000-000000000012";
const DOSSIER_TRUE_ID = "60000000-0000-4000-8000-000000000001";
const DOSSIER_EMPTY_ID = "60000000-0000-4000-8000-000000000002";
const NEWS_TRUE_ID = "70000000-0000-4000-8000-000000000001";
const NEWS_EMPTY_ID = "70000000-0000-4000-8000-000000000002";
const POLICY_V1_ID = "30000000-0000-4000-8000-000000000001";

const ACTIVE_SESSION: AuthenticatedAdminSession = {
  userId: ADMIN_AUTH_ID,
  email: "admin@michinoticiero.mx",
  profile: {
    id: ADMIN_ID,
    authUserId: ADMIN_AUTH_ID,
    role: "admin",
    displayName: "Editor Principal",
    timezone: "America/Mexico_City",
    isActive: true,
  },
};

interface ExtendedNewsRow extends DbNewsItemRow {
  canonical_url: string | null;
  media_outlet: string | null;
  author_name: string | null;
  published_source_at: string | null;
  ai_priority: number | null;
  evaluation_scores: Record<string, number> | null;
  duplicate_of_news_item_id: string | null;
  verification_status: string | null;
  latest_verification_report_id: string | null;
}

interface InMemoryVerifyDb {
  editorial_dossiers: DbEditorialDossierRow[];
  news_items: ExtendedNewsRow[];
  news_editorial_evaluations: Array<Record<string, unknown>>;
  editorial_dossier_sources: DbDossierSourceRow[];
  editorial_dossier_claims: Array<Record<string, unknown>>;
  editorial_dossier_evidences: Array<Record<string, unknown>>;
  news_verifications: Array<Record<string, unknown>>;
  editorial_dossier_versions: Array<Record<string, unknown>>;
  editorial_corrections: Array<Record<string, unknown>>;
  rundown_segments: Array<Record<string, unknown>>;
  editorial_verification_policies: DbVerificationPolicyRow[];
  dossier_verification_reports: DbDossierVerificationReportRow[];
  provider_configs: Array<Record<string, unknown>>;
  admin_profiles: DbAdminProfileMinimalRow[];
  cost_ledger: Array<Record<string, unknown>>;
  audit_events: Array<Record<string, unknown>>;
}

function createSeededVerifyDb(): InMemoryVerifyDb {
  return {
    editorial_dossiers: [
      {
        id: DOSSIER_TRUE_ID,
        news_item_id: NEWS_TRUE_ID,
        dossier_code: "EXP-2026-001",
        title: "Banxico recorta tasa de interés en 25 puntos base el 14 de diciembre de 2026",
        summary: "Decisión de política monetaria con impacto nacional en tasas y créditos.",
        category: "economia",
        region_scope: "mexico",
        editorial_status: "in_verification",
        context_notes: null,
        current_version_number: 1,
        current_version_sha256: "a".repeat(64),
        owner_admin_id: ADMIN_ID,
        created_at: "2026-12-14T15:00:00.000Z",
        updated_at: "2026-12-14T15:00:00.000Z",
      },
      {
        id: DOSSIER_EMPTY_ID,
        news_item_id: NEWS_EMPTY_ID,
        dossier_code: "EXP-2026-002",
        title: "Rumor sin fuentes sobre paro de transporte en Querétaro",
        summary: "Mensaje recibido sin enlaces ni respaldo verificable.",
        category: "movilidad",
        region_scope: "queretaro",
        editorial_status: "open",
        context_notes: null,
        current_version_number: 1,
        current_version_sha256: "b".repeat(64),
        owner_admin_id: ADMIN_ID,
        created_at: "2026-12-14T16:00:00.000Z",
        updated_at: "2026-12-14T16:00:00.000Z",
      },
    ],
    news_items: [
      {
        id: NEWS_TRUE_ID,
        title: "Banxico recorta tasa de interés en 25 puntos base el 14 de diciembre de 2026",
        summary: "Decisión de política monetaria con impacto nacional en tasas y créditos.",
        region_scope: "mexico",
        suggested_section_key: "economia",
        is_tragic: false,
        lifecycle_status: "evaluated",
        selection_gate: "awaiting_approval",
        selection_approval_id: null,
        content_sha256: "a".repeat(64),
        canonical_url: "https://www.banxico.org.mx/comunicados/tasa-2026-12-14",
        media_outlet: "Banco de México",
        author_name: "Junta de Gobierno",
        published_source_at: "2026-12-14T14:00:00.000Z",
        ai_priority: 82,
        evaluation_scores: { impacto_social: 76 },
        duplicate_of_news_item_id: null,
        verification_status: null,
        latest_verification_report_id: null,
        created_at: "2026-12-14T14:30:00.000Z",
      },
      {
        id: NEWS_EMPTY_ID,
        title: "Rumor sin fuentes sobre paro de transporte en Querétaro",
        summary: "Mensaje recibido sin enlaces ni respaldo verificable.",
        region_scope: "queretaro",
        suggested_section_key: "movilidad",
        is_tragic: false,
        lifecycle_status: "evaluated",
        selection_gate: "awaiting_approval",
        selection_approval_id: null,
        content_sha256: "b".repeat(64),
        canonical_url: null,
        media_outlet: "no_disponible",
        author_name: "no_disponible",
        published_source_at: null,
        ai_priority: 30,
        evaluation_scores: { impacto_social: 35 },
        duplicate_of_news_item_id: null,
        verification_status: null,
        latest_verification_report_id: null,
        created_at: "2026-12-14T15:30:00.000Z",
      },
    ],
    news_editorial_evaluations: [
      {
        id: "40000000-0000-4000-8000-000000000001",
        news_item_id: NEWS_TRUE_ID,
        evaluation_version: 1,
        composite_priority: 82.4,
        scores: { impacto_social: 76 },
      },
      {
        id: "40000000-0000-4000-8000-000000000002",
        news_item_id: NEWS_EMPTY_ID,
        evaluation_version: 1,
        composite_priority: 30.0,
        scores: { impacto_social: 35 },
      },
    ],
    editorial_dossier_sources: [],
    editorial_dossier_claims: [],
    editorial_dossier_evidences: [],
    news_verifications: [],
    editorial_dossier_versions: [],
    editorial_corrections: [],
    rundown_segments: [],
    editorial_verification_policies: [
      {
        id: POLICY_V1_ID,
        version_number: 1,
        is_active: true,
        min_composite_priority: 65,
        min_social_impact: 70,
        min_independent_sources: 2,
        require_url_resolution: true,
        change_reason: "Política inicial US-012 v1.",
        created_by: null,
        created_at: "2026-12-14T08:00:00.000Z",
      },
    ],
    dossier_verification_reports: [],
    provider_configs: [
      {
        id: PROVIDER_ID,
        capability: "research",
        provider_code: "michi-web-verifier",
        priority_order: 1,
        is_active: true,
      },
    ],
    admin_profiles: [{ id: ADMIN_ID, display_name: "Editor Principal" }],
    cost_ledger: [],
    audit_events: [],
  };
}

function createFakeVerifyClient(db: InMemoryVerifyDb): DossierSupabaseClient {
  let seq = 200;
  const nextUuid = (prefix: string) =>
    `${prefix}000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  function buildSelectChain(table: keyof InMemoryVerifyDb) {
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
          return buildSelectChain(table as keyof InMemoryVerifyDb);
        },
        insert(values: Record<string, unknown>) {
          const now = "2026-12-14T19:05:00.000Z";
          let inserted: Record<string, unknown> = { id: nextUuid("10"), ...values, created_at: now };

          if (table === "editorial_verification_policies") {
            const row: DbVerificationPolicyRow = {
              id: nextUuid("30"),
              version_number: Number(values.version_number),
              is_active: Boolean(values.is_active),
              min_composite_priority: Number(values.min_composite_priority),
              min_social_impact: Number(values.min_social_impact),
              min_independent_sources: Number(values.min_independent_sources),
              require_url_resolution: Boolean(values.require_url_resolution),
              change_reason: String(values.change_reason),
              created_by: (values.created_by as string | null) ?? null,
              created_at: now,
            };
            db.editorial_verification_policies.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "dossier_verification_reports") {
            const row: DbDossierVerificationReportRow = {
              id: nextUuid("50"),
              dossier_id: String(values.dossier_id),
              news_item_id: String(values.news_item_id),
              report_version: Number(values.report_version),
              parent_report_id: (values.parent_report_id as string | null) ?? null,
              trigger_mode: values.trigger_mode as DbDossierVerificationReportRow["trigger_mode"],
              policy_id: String(values.policy_id),
              policy_version: Number(values.policy_version),
              news_content_sha256: String(values.news_content_sha256),
              verification_status:
                values.verification_status as DbDossierVerificationReportRow["verification_status"],
              independent_sources_count: Number(values.independent_sources_count),
              minimum_sources_required: Number(values.minimum_sources_required),
              sources_consulted: values.sources_consulted,
              claims_report: values.claims_report,
              inconsistencies: values.inconsistencies,
              summary: String(values.summary),
              insufficient_reason: (values.insufficient_reason as string | null) ?? null,
              report_payload: (values.report_payload as Record<string, unknown> | null) ?? {},
              provider_config_id: (values.provider_config_id as string | null) ?? null,
              provider_code: String(values.provider_code),
              model_name: String(values.model_name),
              cost_usd: Number(values.cost_usd ?? 0),
              generated_by_actor_type:
                values.generated_by_actor_type as DbDossierVerificationReportRow["generated_by_actor_type"],
              generated_by_admin_id: (values.generated_by_admin_id as string | null) ?? null,
              generated_by_job_id: (values.generated_by_job_id as string | null) ?? null,
              created_at: now,
            };
            db.dossier_verification_reports.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossier_sources") {
            const row: DbDossierSourceRow = {
              id: nextUuid("55"),
              dossier_id: String(values.dossier_id),
              news_item_id: String(values.news_item_id),
              editorial_source_id: null,
              source_name: String(values.source_name),
              source_url: (values.source_url as string | null) ?? null,
              source_type: (values.source_type as DbDossierSourceRow["source_type"]) ?? "web",
              author_or_entity: (values.author_or_entity as string | null) ?? null,
              published_at: (values.published_at as string | null) ?? null,
              consulted_at: String(values.consulted_at ?? now),
              excerpt: String(values.excerpt),
              reliability_tier:
                (values.reliability_tier as DbDossierSourceRow["reliability_tier"]) ??
                "standard",
              availability_status:
                (values.availability_status as DbDossierSourceRow["availability_status"]) ??
                "available",
              editor_notes: (values.editor_notes as string | null) ?? null,
              recorded_by_admin_id: (values.recorded_by_admin_id as string | null) ?? null,
              recorded_by_job_id: (values.recorded_by_job_id as string | null) ?? null,
              created_at: now,
              updated_at: now,
            };
            db.editorial_dossier_sources.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "news_verifications") {
            db.news_verifications.push(inserted);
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
            const rows = (db[table as keyof InMemoryVerifyDb] ?? []) as unknown as Array<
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

describe("US-012 Flujo de verificación de fuentes en Expediente editorial (3 escenarios + umbrales + seguridad)", () => {
  let db: InMemoryVerifyDb;
  let client: DossierSupabaseClient;

  beforeEach(() => {
    db = createSeededVerifyDb();
    client = createFakeVerifyClient(db);
    getAdminAuthContextMock.mockReset();
    createSupabaseServerClientMock.mockReset();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  it("VER-INT-01 (Escenario 1 y 2): genera v1 verificado por umbral y v2 con inconsistencia sembrada conservando historial y sin auto-corregir ni aprobar", async () => {
    const actor = toHumanDossierActor(ACTIVE_SESSION);
    const originalTitle = db.news_items[0].title;
    const originalSummary = db.news_items[0].summary;

    // Escenario 1: noticia verdadera con 2 fuentes independientes válidas disparada por umbral (prioridad 82.4 >= 65)
    const v1 = await runDossierSourceVerification(
      client,
      actor,
      DOSSIER_TRUE_ID,
      {
        triggerMode: "threshold",
        additionalSources: [
          {
            medio: "El Economista MX",
            url: "https://eleconomista.com.mx/banxico-recorta-25-pb",
            fechaPublicacion: "2026-12-14T14:20:00.000Z",
            extracto:
              "El 14 de diciembre de 2026 Banxico aprobó recortar 25 puntos base la tasa de referencia.",
            reliabilityTier: "standard",
          },
        ],
      },
      {
        linkChecker: async () => ({ valid: true, httpStatus: 200 }),
        now: () => new Date("2026-12-14T19:00:00.000Z"),
      },
    );

    expect(v1.ok).toBe(true);
    if (!v1.ok) return;
    expect(v1.data.triggered).toBe(true);
    expect(v1.data.report?.reportVersion).toBe(1);
    expect(v1.data.report?.verificationStatus).toBe("verificado");
    expect(v1.data.report?.independentSourcesCount).toBe(2);
    expect(v1.data.newSourcesPersistedCount).toBe(2);

    // Escenario 2: aparece una tercera fuente independiente con inconsistencia sembrada de cifra (50 puntos base vs 25 puntos base)
    const v2 = await runDossierSourceVerification(
      client,
      actor,
      DOSSIER_TRUE_ID,
      {
        triggerMode: "manual",
        additionalSources: [
          {
            medio: "Agencia Financiera Independiente",
            url: "https://agenciafinanciera.mx/nota-contradictoria",
            fechaPublicacion: "2026-12-14T15:00:00.000Z",
            extracto:
              "El 14 de diciembre de 2026 se reportó un recorte de 50 puntos base en la tasa de referencia.",
            reliabilityTier: "standard",
          },
        ],
      },
      {
        linkChecker: async () => ({ valid: true, httpStatus: 200 }),
        now: () => new Date("2026-12-14T19:10:00.000Z"),
      },
    );

    expect(v2.ok).toBe(true);
    if (!v2.ok) return;
    expect(v2.data.report?.reportVersion).toBe(2);
    expect(v2.data.report?.parentReportId).toBe(v1.data.report?.id);
    expect(v2.data.report?.verificationStatus).toBe("con_inconsistencias");
    expect(v2.data.report?.inconsistencies.some((i) => i.campo === "cifra" && i.severidad === "alta")).toBe(true);

    // Expediente conserva ambas versiones (v2 y v1) y actor generador
    const detailRes = await getDossierDetailRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${DOSSIER_TRUE_ID}`),
      { params: Promise.resolve({ id: DOSSIER_TRUE_ID }) },
    );
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.verificationReports).toHaveLength(2);
    expect(detail.verificationReports[0].reportVersion).toBe(2);
    expect(detail.verificationReports[1].reportVersion).toBe(1);
    expect(detail.verificationReports[0].generatedByLabel).toBe("Editor Principal");

    // Fuera de alcance respetado: nunca corrige la noticia ni cambia selection_gate
    expect(db.news_items[0].title).toBe(originalTitle);
    expect(db.news_items[0].summary).toBe(originalSummary);
    expect(db.news_items[0].selection_gate).toBe("awaiting_approval");
    expect(db.news_items[0].verification_status).toBe("con_inconsistencias");
  });

  it("VER-INT-02 (Escenario 3 - noticia sin fuentes y umbral no superado): no dispara por umbral bajo y en manual marca verificacion_insuficiente", async () => {
    const actor = toHumanDossierActor(ACTIVE_SESSION);

    // Por umbral: prioridad 30 < 65 e impacto 35 < 70 -> no dispara
    const thresholdSkip = await runDossierSourceVerification(
      client,
      actor,
      DOSSIER_EMPTY_ID,
      { triggerMode: "threshold" },
    );
    expect(thresholdSkip.ok).toBe(true);
    if (thresholdSkip.ok) {
      expect(thresholdSkip.data.triggered).toBe(false);
      expect(thresholdSkip.data.report).toBeNull();
    }

    // Por solicitud manual (vía API): sin fuentes -> verificacion_insuficiente
    const res = await postVerifyDossierRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${DOSSIER_EMPTY_ID}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ triggerMode: "manual", skipLiveLinkCheck: true }),
      }),
      { params: Promise.resolve({ id: DOSSIER_EMPTY_ID }) },
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.triggered).toBe(true);
    expect(body.report.verificationStatus).toBe("verificacion_insuficiente");
    expect(body.report.independentSourcesCount).toBe(0);
    expect(body.report.claimsReport).toHaveLength(0);
    expect(body.report.insufficientReason).toContain("No se infiere veracidad");

    const emptyNews = db.news_items.find((n) => n.id === NEWS_EMPTY_ID);
    expect(emptyNews?.verification_status).toBe("verificacion_insuficiente");
    expect(emptyNews?.selection_gate).toBe("awaiting_approval");
  });

  it("VER-INT-03: GET/POST /api/admin/dossiers/verification-policy versiona umbrales y registra costo FR-29 con LLM", async () => {
    const postPolicy = await postPolicyRoute(
      new Request("http://localhost:3000/api/admin/dossiers/verification-policy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          minCompositePriority: 75,
          minSocialImpact: 80,
          minIndependentSources: 2,
          requireUrlResolution: true,
          changeReason: "Subir umbral en días de alta carga informativa.",
        }),
      }),
    );
    expect(postPolicy.status).toBe(201);
    const createdPolicy = await postPolicy.json();
    expect(createdPolicy.versionNumber).toBe(2);
    expect(createdPolicy.isActive).toBe(true);

    const getPolicy = await getPolicyRoute(
      new Request("http://localhost:3000/api/admin/dossiers/verification-policy"),
    );
    expect(getPolicy.status).toBe(200);
    const policyBody = await getPolicy.json();
    expect(policyBody.activePolicy.versionNumber).toBe(2);
    expect(policyBody.history).toHaveLength(2);

    // Prueba de registro de costo y proveedor (FR-29)
    const actor = toHumanDossierActor(ACTIVE_SESSION);
    const llmRun = await runDossierSourceVerification(
      client,
      actor,
      DOSSIER_TRUE_ID,
      {
        triggerMode: "manual",
        useLlm: true,
        additionalSources: [
          {
            medio: "El Financiero MX",
            url: "https://elfinanciero.com.mx/banxico-25-pb",
            fechaPublicacion: "2026-12-14T14:30:00.000Z",
            extracto: "Banxico recortó 25 puntos base el 14 de diciembre de 2026.",
            reliabilityTier: "standard",
          },
        ],
      },
      {
        linkChecker: async () => ({ valid: true, httpStatus: 200 }),
        llmVerifier: async ({ baseReport }) => ({
          report: baseReport,
          providerCode: "openai-compatible",
          modelName: "gpt-verifier-v1",
          costUsd: 0.0042,
        }),
      },
    );

    expect(llmRun.ok).toBe(true);
    if (!llmRun.ok) return;
    expect(llmRun.data.report?.providerCode).toBe("openai-compatible");
    expect(llmRun.data.report?.modelName).toBe("gpt-verifier-v1");
    expect(llmRun.data.report?.costUsd).toBe(0.0042);
    expect(db.cost_ledger).toHaveLength(1);
    expect(db.cost_ledger[0].operation_name).toBe("dossier_source_verification");
  });

  it("VER-SEC-01: bloquea 401/403, rechaza encabezados de worker y confirma cero service_role en archivos US-012", async () => {
    // Encabezado de worker/IA bloqueado en endpoint admin
    const workerHeaderRes = await postVerifyDossierRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${DOSSIER_TRUE_ID}/verify`, {
        method: "POST",
        headers: { "x-ai-agent": "autonomous-bot", "x-actor-type": "worker" },
      }),
      { params: Promise.resolve({ id: DOSSIER_TRUE_ID }) },
    );
    expect(workerHeaderRes.status).toBe(403);

    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "unauthenticated",
      reason: "no_session",
    });
    const unauthRes = await getPolicyRoute(
      new Request("http://localhost:3000/api/admin/dossiers/verification-policy"),
    );
    expect(unauthRes.status).toBe(401);

    const filesToScan = [
      path.join(process.cwd(), "src", "lib", "dossier", "verification.ts"),
      path.join(process.cwd(), "src", "lib", "dossier", "verification-server.ts"),
      path.join(
        process.cwd(),
        "src",
        "app",
        "api",
        "admin",
        "dossiers",
        "[id]",
        "verify",
        "route.ts",
      ),
      path.join(
        process.cwd(),
        "src",
        "app",
        "api",
        "admin",
        "dossiers",
        "verification-policy",
        "route.ts",
      ),
      path.join(process.cwd(), "src", "components", "dossier", "DossierDetailWorkspace.tsx"),
    ];

    for (const filePath of filesToScan) {
      const content = readFileSync(filePath, "utf8");
      expect(content).not.toContain("createSupabaseAdminClient");
      expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    }
  });
});
