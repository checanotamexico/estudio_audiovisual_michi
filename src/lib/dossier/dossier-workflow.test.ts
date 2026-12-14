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

import { createDossierAction } from "@/app/admin/expedientes/actions";
import {
  GET as getDossiersRoute,
  POST as postCreateDossierRoute,
} from "@/app/api/admin/dossiers/route";
import { GET as getDossierDetailRoute } from "@/app/api/admin/dossiers/[id]/route";
import { POST as postSourceRoute } from "@/app/api/admin/dossiers/[id]/sources/route";
import { POST as postClaimRoute } from "@/app/api/admin/dossiers/[id]/claims/route";
import { POST as postEvidenceRoute } from "@/app/api/admin/dossiers/[id]/evidences/route";
import { POST as postVerificationRoute } from "@/app/api/admin/dossiers/[id]/verifications/route";
import { POST as postVersionRoute } from "@/app/api/admin/dossiers/[id]/versions/route";
import { POST as postCorrectionRoute } from "@/app/api/admin/dossiers/[id]/corrections/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import {
  type DbAdminProfileMinimalRow,
  type DbAuditEventMinimalRow,
  type DbCapsuleMinimalRow,
  type DbCapsuleVersionMinimalRow,
  type DbCharacterMinimalRow,
  type DbCharacterVersionMinimalRow,
  type DbDeliverableMinimalRow,
  type DbDossierClaimRow,
  type DbDossierEvidenceRow,
  type DbDossierSourceRow,
  type DbDossierVersionRow,
  type DbEditionMinimalRow,
  type DbEditorialCorrectionRow,
  type DbEditorialDossierRow,
  type DbNewsItemRow,
  type DbNewsVerificationRow,
  type DbPublicationMinimalRow,
  type DbPublicationTargetMinimalRow,
  type DbRundownSegmentRow,
  type DbScriptVersionMinimalRow,
  type DossierSupabaseClient,
  addDossierEvidence,
  addDossierSource,
  createEditorialDossier,
} from "@/lib/dossier/server";
import type { DossierActor } from "@/lib/dossier/types";
import { INITIAL_DOSSIER_ACTION_STATE } from "@/lib/dossier/validation";

const ADMIN_ID = "90000000-0000-4000-8000-000000000707";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000707";
const EDITION_ID = "20000000-0000-4000-8000-000000000707";
const SEGMENT_ID = "21000000-0000-4000-8000-000000000707";
const CHAR_ID = "22000000-0000-4000-8000-000000000707";
const CHAR_VER_ID = "23000000-0000-4000-8000-000000000707";
const CAPSULE_ID = "24000000-0000-4000-8000-000000000707";
const CAPSULE_VER_ID = "25000000-0000-4000-8000-000000000707";
const SCRIPT_VER_ID = "26000000-0000-4000-8000-000000000707";
const DELIV_VER_ID = "27000000-0000-4000-8000-000000000707";
const TARGET_ID = "28000000-0000-4000-8000-000000000707";
const PUB_ID = "29000000-0000-4000-8000-000000000707";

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

const HUMAN_ACTOR: DossierActor = {
  kind: "human_admin",
  adminProfileId: ADMIN_ID,
  authUserId: ADMIN_AUTH_ID,
  displayName: "Editor Principal",
  role: "admin",
  isActive: true,
};

interface InMemoryDossierDb {
  news_items: DbNewsItemRow[];
  editorial_dossiers: DbEditorialDossierRow[];
  editorial_dossier_versions: DbDossierVersionRow[];
  editorial_dossier_sources: DbDossierSourceRow[];
  editorial_dossier_claims: DbDossierClaimRow[];
  editorial_dossier_evidences: DbDossierEvidenceRow[];
  news_verifications: DbNewsVerificationRow[];
  editorial_corrections: DbEditorialCorrectionRow[];
  rundown_segments: DbRundownSegmentRow[];
  editions: DbEditionMinimalRow[];
  character_versions: DbCharacterVersionMinimalRow[];
  characters: DbCharacterMinimalRow[];
  script_versions: DbScriptVersionMinimalRow[];
  capsules: DbCapsuleMinimalRow[];
  capsule_versions: DbCapsuleVersionMinimalRow[];
  deliverable_versions: DbDeliverableMinimalRow[];
  publications: DbPublicationMinimalRow[];
  publication_targets: DbPublicationTargetMinimalRow[];
  admin_profiles: DbAdminProfileMinimalRow[];
  audit_events: DbAuditEventMinimalRow[];
}

function createEmptyDb(): InMemoryDossierDb {
  return {
    news_items: [],
    editorial_dossiers: [],
    editorial_dossier_versions: [],
    editorial_dossier_sources: [],
    editorial_dossier_claims: [],
    editorial_dossier_evidences: [],
    news_verifications: [],
    editorial_corrections: [],
    rundown_segments: [],
    editions: [
      {
        id: EDITION_ID,
        code: "MN-2026-12-14",
        title: "Emisión Nocturna",
        broadcast_date: "2026-12-14",
        status: "in_preparation",
      },
    ],
    character_versions: [{ id: CHAR_VER_ID, character_id: CHAR_ID }],
    characters: [{ id: CHAR_ID, code: "CAT-02", name: "Gato Economista" }],
    script_versions: [
      {
        id: SCRIPT_VER_ID,
        edition_id: EDITION_ID,
        version_number: 1,
        lifecycle_status: "awaiting_approval",
        approval_gate: "awaiting_approval",
      },
    ],
    capsules: [
      {
        id: CAPSULE_ID,
        edition_id: EDITION_ID,
        rundown_segment_id: SEGMENT_ID,
        status: "qa",
      },
    ],
    capsule_versions: [
      {
        id: CAPSULE_VER_ID,
        capsule_id: CAPSULE_ID,
        version_number: 1,
        qa_status: "passed",
        approval_gate: "awaiting_approval",
      },
    ],
    deliverable_versions: [
      {
        id: DELIV_VER_ID,
        edition_id: EDITION_ID,
        deliverable_kind: "assembled_newscast",
        platform_channel: null,
        version_number: 1,
        approval_gate: "awaiting_approval",
        final_approval_id: null,
      },
    ],
    publications: [
      {
        id: PUB_ID,
        deliverable_version_id: DELIV_VER_ID,
        target_id: TARGET_ID,
        status: "prepared",
        published_at: null,
      },
    ],
    publication_targets: [{ id: TARGET_ID, channel_code: "web-portal" }],
    admin_profiles: [{ id: ADMIN_ID, display_name: "Editor Principal" }],
    audit_events: [],
  };
}

function createFakeDossierClient(db: InMemoryDossierDb): DossierSupabaseClient {
  let idSeq = 1;
  let auditSeq = 1;

  const nextUuid = (prefix: string) =>
    `${prefix}000000-0000-4000-8000-${String(idSeq++).padStart(12, "0")}`;

  function buildSelectChain(table: keyof InMemoryDossierDb) {
    type FilterFn = (row: Record<string, unknown>) => boolean;
    const filters: FilterFn[] = [];
    let limitCount: number | null = null;

    const resolveRows = () => {
      const list = (db[table] ?? []) as unknown as Array<Record<string, unknown>>;
      const filtered = list.filter((row) => filters.every((fn) => fn(row)));
      return limitCount !== null ? filtered.slice(0, limitCount) : filtered;
    };

    const chain = {
      eq(column: string, value: unknown) {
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
        limitCount = count;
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
          return buildSelectChain(table as keyof InMemoryDossierDb);
        },
        insert(values: Record<string, unknown>) {
          const now = "2026-12-14T20:00:00Z";
          let inserted: Record<string, unknown> = { ...values };

          if (table === "news_items") {
            const row: DbNewsItemRow = {
              id: nextUuid("61"),
              title: String(values.title),
              summary: String(values.summary),
              region_scope: values.region_scope as DbNewsItemRow["region_scope"],
              suggested_section_key: (values.suggested_section_key as string | null) ?? null,
              is_tragic: Boolean(values.is_tragic),
              lifecycle_status: String(values.lifecycle_status ?? "detected"),
              selection_gate: "awaiting_approval",
              selection_approval_id: null,
              content_sha256: String(values.content_sha256),
              created_at: now,
            };
            db.news_items.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossiers") {
            const row: DbEditorialDossierRow = {
              id: nextUuid("51"),
              news_item_id: String(values.news_item_id),
              dossier_code: String(values.dossier_code),
              title: String(values.title),
              summary: String(values.summary),
              category: String(values.category),
              region_scope: values.region_scope as DbEditorialDossierRow["region_scope"],
              editorial_status:
                (values.editorial_status as DbEditorialDossierRow["editorial_status"]) ?? "open",
              context_notes: (values.context_notes as string | null) ?? null,
              current_version_number: Number(values.current_version_number ?? 1),
              current_version_sha256: String(values.current_version_sha256),
              owner_admin_id: String(values.owner_admin_id),
              created_at: now,
              updated_at: now,
            };
            db.editorial_dossiers.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossier_versions") {
            const row: DbDossierVersionRow = {
              id: nextUuid("52"),
              dossier_id: String(values.dossier_id),
              version_number: Number(values.version_number),
              parent_version_id: (values.parent_version_id as string | null) ?? null,
              title: String(values.title),
              summary: String(values.summary),
              context_notes: (values.context_notes as string | null) ?? null,
              editorial_status: values.editorial_status as DbDossierVersionRow["editorial_status"],
              snapshot_payload: (values.snapshot_payload as Record<string, unknown>) ?? {},
              content_sha256: String(values.content_sha256),
              change_reason: String(values.change_reason),
              created_by: String(values.created_by),
              created_at: now,
            };
            db.editorial_dossier_versions.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossier_sources") {
            const row: DbDossierSourceRow = {
              id: nextUuid("53"),
              dossier_id: String(values.dossier_id),
              news_item_id: String(values.news_item_id),
              editorial_source_id: (values.editorial_source_id as string | null) ?? null,
              source_name: String(values.source_name),
              source_url: (values.source_url as string | null) ?? null,
              source_type: values.source_type as DbDossierSourceRow["source_type"],
              author_or_entity: (values.author_or_entity as string | null) ?? null,
              published_at: (values.published_at as string | null) ?? null,
              consulted_at: String(values.consulted_at ?? now),
              excerpt: String(values.excerpt),
              reliability_tier:
                (values.reliability_tier as DbDossierSourceRow["reliability_tier"]) ?? "standard",
              availability_status:
                (values.availability_status as DbDossierSourceRow["availability_status"]) ??
                "available",
              editor_notes: (values.editor_notes as string | null) ?? null,
              recorded_by_admin_id: (values.recorded_by_admin_id as string | null) ?? null,
              recorded_by_job_id: (values.recorded_by_job_id as string | null) ?? null,
              created_at: now,
              updated_at: now,
            };
            db.editorial_dossier_sources.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossier_claims") {
            const row: DbDossierClaimRow = {
              id: nextUuid("54"),
              dossier_id: String(values.dossier_id),
              news_item_id: String(values.news_item_id),
              claim_text: String(values.claim_text),
              classification: values.classification as DbDossierClaimRow["classification"],
              attribution: (values.attribution as string | null) ?? null,
              verification_status:
                (values.verification_status as DbDossierClaimRow["verification_status"]) ??
                "pending",
              editor_notes: (values.editor_notes as string | null) ?? null,
              created_by_admin_id: (values.created_by_admin_id as string | null) ?? null,
              created_by_job_id: (values.created_by_job_id as string | null) ?? null,
              created_at: now,
              updated_at: now,
            };
            db.editorial_dossier_claims.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_dossier_evidences") {
            const row: DbDossierEvidenceRow = {
              id: nextUuid("55"),
              dossier_id: String(values.dossier_id),
              news_item_id: String(values.news_item_id),
              source_id: String(values.source_id),
              claim_id: (values.claim_id as string | null) ?? null,
              evidence_type: values.evidence_type as DbDossierEvidenceRow["evidence_type"],
              excerpt_or_data: String(values.excerpt_or_data),
              media_asset_id: (values.media_asset_id as string | null) ?? null,
              review_status:
                (values.review_status as DbDossierEvidenceRow["review_status"]) ??
                "pending_review",
              observations: (values.observations as string | null) ?? null,
              reviewed_by_admin_id: (values.reviewed_by_admin_id as string | null) ?? null,
              reviewed_at: (values.reviewed_at as string | null) ?? null,
              recorded_by_job_id: (values.recorded_by_job_id as string | null) ?? null,
              created_at: now,
            };
            db.editorial_dossier_evidences.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "news_verifications") {
            const row: DbNewsVerificationRow = {
              id: nextUuid("56"),
              news_item_id: String(values.news_item_id),
              dossier_id: (values.dossier_id as string | null) ?? null,
              claim_id: (values.claim_id as string | null) ?? null,
              source_id: (values.source_id as string | null) ?? null,
              source_url: String(values.source_url),
              consulted_at: String(values.consulted_at ?? now),
              claim_type: values.claim_type as DbNewsVerificationRow["claim_type"],
              excerpt_summary: String(values.excerpt_summary),
              verification_result:
                values.verification_result as DbNewsVerificationRow["verification_result"],
              contrasted_source_ids: (values.contrasted_source_ids as string[] | null) ?? [],
              agreements_summary: (values.agreements_summary as string | null) ?? null,
              contradictions_summary: (values.contradictions_summary as string | null) ?? null,
              editorial_criteria: (values.editorial_criteria as string | null) ?? null,
              pending_items: (values.pending_items as string | null) ?? null,
              verified_by_job_id: (values.verified_by_job_id as string | null) ?? null,
              verified_by_admin_id: (values.verified_by_admin_id as string | null) ?? null,
              created_at: now,
            };
            db.news_verifications.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "editorial_corrections") {
            const row: DbEditorialCorrectionRow = {
              id: nextUuid("57"),
              news_item_id: String(values.news_item_id),
              dossier_id: (values.dossier_id as string | null) ?? null,
              affected_publication_id: (values.affected_publication_id as string | null) ?? null,
              corrected_field: (values.corrected_field as string | null) ?? null,
              previous_version_id: (values.previous_version_id as string | null) ?? null,
              corrected_version_id: (values.corrected_version_id as string | null) ?? null,
              detected_update_summary: String(values.detected_update_summary),
              proposed_action: String(values.proposed_action),
              correction_reason: (values.correction_reason as string | null) ?? null,
              status: "proposed",
              approval_gate: "awaiting_approval",
              approval_id: null,
              affected_edition_ids: (values.affected_edition_ids as string[] | null) ?? [],
              affected_capsule_ids: (values.affected_capsule_ids as string[] | null) ?? [],
              recorded_by: (values.recorded_by as string | null) ?? null,
              created_at: now,
              updated_at: now,
            };
            db.editorial_corrections.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "audit_events") {
            const row: DbAuditEventMinimalRow = {
              id: auditSeq++,
              occurred_at: now,
              actor_type: values.actor_type as DbAuditEventMinimalRow["actor_type"],
              actor_id: (values.actor_id as string | null) ?? null,
              action: String(values.action),
              entity_type: String(values.entity_type),
              entity_id: String(values.entity_id),
              version_ref: (values.version_ref as string | null) ?? null,
              reason: (values.reason as string | null) ?? null,
            };
            db.audit_events.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          }

          const result: { data: unknown; error: null } = { data: inserted, error: null };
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
        update(values: Record<string, unknown>) {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          const applyUpdate = () => {
            const list = (db[table as keyof InMemoryDossierDb] ?? []) as unknown as Array<
              Record<string, unknown>
            >;
            let updated: Record<string, unknown> | null = null;
            for (const row of list) {
              if (filters.every((fn) => fn(row))) {
                Object.assign(row, values, { updated_at: "2026-12-14T20:10:00Z" });
                updated = row;
              }
            }
            return { data: updated, error: null };
          };

          const chain = {
            eq(column: string, value: unknown) {
              filters.push((row) => row[column] === value);
              return chain;
            },
            select() {
              const res = applyUpdate();
              return {
                single() {
                  return Promise.resolve(res);
                },
                maybeSingle() {
                  return Promise.resolve(res);
                },
              };
            },
            then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
              onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve(applyUpdate()).then(onfulfilled, onrejected);
            },
          };
          return chain;
        },
      };
    },
  };
}

function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe("US-007 · Pruebas funcionales, de integridad y seguridad del expediente editorial", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
  });

  it("flujo funcional completo: crear expediente, fuentes, afirmaciones, evidencias, verificación con contradicción, versiones, corrección y trazabilidad audiovisual", async () => {
    const db = createEmptyDb();
    const client = createFakeDossierClient(db);
    createSupabaseServerClientMock.mockResolvedValue(client);

    // 1) Crear expediente
    const createRes = await postCreateDossierRoute(
      new Request("http://localhost:3000/api/admin/dossiers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Plan de movilidad eléctrica en Querétaro",
          summary: "Anuncio oficial de renovación de 120 unidades de transporte urbano.",
          category: "local",
          regionScope: "queretaro",
          editorialStatus: "open",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const { dossier } = await createRes.json();
    const dossierId = dossier.id as string;
    const newsItemId = dossier.news_item_id as string;
    expect(db.editorial_dossier_versions).toHaveLength(1);

    // Evitar duplicado para la misma noticia (409 DUPLICATE_DOSSIER)
    const dupRes = await postCreateDossierRoute(
      new Request("http://localhost:3000/api/admin/dossiers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          newsItemId,
          title: "Intento duplicado",
          summary: "No debe permitirse otro expediente para la misma noticia.",
          category: "local",
          regionScope: "queretaro",
        }),
      }),
    );
    expect(dupRes.status).toBe(409);
    expect((await dupRes.json()).code).toBe("DUPLICATE_DOSSIER");

    // 2) Asociar dos fuentes distintas con URL y fecha de consulta
    const src1Res = await postSourceRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/sources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceName: "Boletín Gobierno de Querétaro",
          sourceUrl: "https://queretaro.gob.mx/boletin-120",
          sourceType: "official",
          authorOrEntity: "Agencia de Movilidad",
          excerpt: "Confirma 120 autobuses eléctricos para Q1.",
          reliabilityTier: "high",
          availabilityStatus: "available",
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(src1Res.status).toBe(201);
    const { source: src1 } = await src1Res.json();

    const src2Res = await postSourceRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/sources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceName: "Diario Regional",
          sourceUrl: "https://diarioregional.mx/movilidad",
          sourceType: "press",
          authorOrEntity: "Redacción Local",
          excerpt: "Reporta que inicialmente operarán 95 unidades.",
          reliabilityTier: "standard",
          availabilityStatus: "available",
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(src2Res.status).toBe(201);
    const { source: src2 } = await src2Res.json();

    // 3) Clasificar afirmaciones (hecho + declaración atribuida)
    const claimRes = await postClaimRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/claims`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          claimText: "La primera etapa contempla 120 unidades eléctricas.",
          classification: "statement",
          attribution: "Director de la Agencia de Movilidad",
          verificationStatus: "supported",
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(claimRes.status).toBe(201);
    const { claim } = await claimRes.json();

    // 4) Registrar evidencia ligada a fuente y afirmación
    const evRes = await postEvidenceRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/evidences`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: src1.id,
          claimId: claim.id,
          evidenceType: "official_release",
          excerptOrData: "Párrafo 3 del comunicado oficial menciona 120 unidades.",
          reviewStatus: "supports",
          observations: "Documento verificado por editor",
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(evRes.status).toBe(201);
    const originalEvidenceText = db.editorial_dossier_evidences[0].excerpt_or_data;

    // 5) Registrar verificación contrastando ambas fuentes con contradicción
    const verRes = await postVerificationRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/verifications`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          claimId: claim.id,
          sourceUrl: "https://diarioregional.mx/movilidad",
          claimType: "statement",
          excerptSummary: "Contraste entre boletín oficial (120) y nota regional (95).",
          verificationResult: "contradicted",
          contrastedSourceIds: [src1.id, src2.id],
          agreementsSummary: "Ambos confirman arranque en primer trimestre.",
          contradictionsSummary: "Discrepancia en el número inicial de unidades (120 vs 95).",
          editorialCriteria: "Atribuir la cifra de 120 al boletín oficial y señalar cifra en contraste.",
          pendingItems: "Esperar anexo técnico de licitación.",
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(verRes.status).toBe(201);

    // 6) Guardar versión v2 del expediente
    const v2Res = await postVersionRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/versions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Plan de movilidad eléctrica en Querétaro",
          summary: "Anuncio oficial de 120 unidades, con contraste periodístico de 95 en primera fase.",
          editorialStatus: "in_verification",
          changeReason: "Incorporar contraste entre boletín oficial y prensa local",
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(v2Res.status).toBe(201);

    // 7) Registrar corrección editorial (genera v3, conserva v1 y v2 y evidencias intactas, gate=awaiting_approval)
    const corrRes = await postCorrectionRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}/corrections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          correctedField: "summary",
          detectedUpdateSummary: "Se confirma que 95 unidades entran en marzo y 25 en mayo.",
          proposedAction: "Actualizar mención en guion antes del ensamblaje.",
          correctionReason: "Anexo técnico oficial publicado",
          newSummary: "Renovación de 120 unidades: 95 en marzo y 25 en mayo.",
          affectedEditionIds: [EDITION_ID],
          affectedCapsuleIds: [CAPSULE_ID],
        }),
      }),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(corrRes.status).toBe(201);
    const { correction } = await corrRes.json();
    expect(correction.approval_gate).toBe("awaiting_approval");
    expect(db.editorial_dossier_versions).toHaveLength(3);
    expect(db.editorial_dossier_evidences[0].excerpt_or_data).toBe(originalEvidenceText);

    // 8) Vincular noticia a escaleta -> verificar relación con emisión, personaje, guion, cápsula, entregable y publicación
    db.rundown_segments.push({
      id: SEGMENT_ID,
      edition_id: EDITION_ID,
      position: 2,
      slot_role: "section",
      section_key: "local",
      news_item_id: newsItemId,
      character_version_id: CHAR_VER_ID,
    });

    const detailRes = await getDossierDetailRoute(
      new Request(`http://localhost:3000/api/admin/dossiers/${dossierId}`),
      { params: Promise.resolve({ id: dossierId }) },
    );
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.dossier.currentVersionNumber).toBe(3);
    expect(detail.sources).toHaveLength(2);
    expect(detail.claims).toHaveLength(1);
    expect(detail.evidences).toHaveLength(1);
    expect(detail.verifications).toHaveLength(1);
    expect(detail.versions).toHaveLength(3);
    expect(detail.corrections).toHaveLength(1);
    expect(detail.integrity.hasContradictions).toBe(true);
    expect(detail.integrity.canPublishDirectly).toBe(false);
    expect(detail.productionEditions).toHaveLength(1);
    expect(detail.productionEditions[0]).toMatchObject({
      editionCode: "MN-2026-12-14",
      segments: [expect.objectContaining({ characterCode: "CAT-02", sectionKey: "local" })],
      scripts: [expect.objectContaining({ scriptVersionId: SCRIPT_VER_ID })],
      capsules: [expect.objectContaining({ capsuleId: CAPSULE_ID })],
      deliverables: [expect.objectContaining({ deliverableVersionId: DELIV_VER_ID })],
      publications: [expect.objectContaining({ publicationId: PUB_ID, channelCode: "web-portal" })],
    });
    expect(detail.auditEvents.length).toBeGreaterThanOrEqual(7);
  });

  it("integridad: rechaza fuentes sin expediente válido y evidencias huérfanas o de otro expediente", async () => {
    const db = createEmptyDb();
    const client = createFakeDossierClient(db);

    // Fuente en expediente inexistente -> 404
    const orphanSource = await addDossierSource(
      client,
      HUMAN_ACTOR,
      "50000000-0000-4000-8000-999999999999",
      {
        editorialSourceId: null,
        sourceName: "Fuente huérfana",
        sourceUrl: "https://ejemplo.mx/1",
        sourceType: "web",
        authorOrEntity: null,
        publishedAt: null,
        consultedAt: null,
        excerpt: "Sin expediente",
        reliabilityTier: "standard",
        availabilityStatus: "available",
        editorNotes: null,
      },
    );
    expect(orphanSource.ok).toBe(false);
    if (!orphanSource.ok) expect(orphanSource.statusCode).toBe(404);

    // Crear dos expedientes distintos e intentar cruzar fuente -> 422 ORPHAN_EVIDENCE_FORBIDDEN
    const d1 = await createEditorialDossier(client, HUMAN_ACTOR, {
      newsItemId: null,
      title: "Noticia Uno",
      summary: "Resumen editorial uno de prueba",
      category: "economia",
      regionScope: "mexico",
      editorialStatus: "open",
      contextNotes: null,
      isTragic: false,
    });
    const d2 = await createEditorialDossier(client, HUMAN_ACTOR, {
      newsItemId: null,
      title: "Noticia Dos",
      summary: "Resumen editorial dos de prueba",
      category: "politica",
      regionScope: "cdmx",
      editorialStatus: "open",
      contextNotes: null,
      isTragic: false,
    });
    expect(d1.ok && d2.ok).toBe(true);
    if (!d1.ok || !d2.ok) return;

    const srcD2 = await addDossierSource(client, HUMAN_ACTOR, d2.data.id, {
      editorialSourceId: null,
      sourceName: "Fuente de D2",
      sourceUrl: "https://ejemplo.mx/d2",
      sourceType: "press",
      authorOrEntity: null,
      publishedAt: null,
      consultedAt: null,
      excerpt: "Pertenece a D2",
      reliabilityTier: "standard",
      availabilityStatus: "available",
      editorNotes: null,
    });
    expect(srcD2.ok).toBe(true);
    if (!srcD2.ok) return;

    const crossEvidence = await addDossierEvidence(client, HUMAN_ACTOR, d1.data.id, {
      sourceId: srcD2.data.id,
      claimId: null,
      evidenceType: "quote",
      excerptOrData: "Intento de evidencia cruzada entre expedientes",
      mediaAssetId: null,
      reviewStatus: "pending_review",
      observations: null,
    });
    expect(crossEvidence.ok).toBe(false);
    if (!crossEvidence.ok) {
      expect(crossEvidence.statusCode).toBe(422);
      expect(crossEvidence.code).toBe("ORPHAN_EVIDENCE_FORBIDDEN");
    }
  });

  it("seguridad: bloquea anónimos (401), no-admin/inactivos (403), workers/IA (403) y prohíbe service_role en capa editorial", async () => {
    const db = createEmptyDb();
    const client = createFakeDossierClient(db);
    createSupabaseServerClientMock.mockResolvedValue(client);

    // Anónimo -> 401
    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "unauthenticated",
      reason: "missing_session",
    });
    const anonRes = await getDossiersRoute(
      new Request("http://localhost:3000/api/admin/dossiers"),
    );
    expect(anonRes.status).toBe(401);

    // Admin inactivo / no autorizado -> 403
    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "forbidden",
      reason: "inactive_admin",
    });
    const inactiveRes = await postCreateDossierRoute(
      new Request("http://localhost:3000/api/admin/dossiers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Intento inactivo",
          summary: "Resumen no autorizado por perfil inactivo",
          category: "nacional",
          regionScope: "mexico",
        }),
      }),
    );
    expect(inactiveRes.status).toBe(403);

    // Worker / IA con encabezados de automatización -> 403 WORKER_EDITORIAL_FORBIDDEN
    const workerRes = await postCreateDossierRoute(
      new Request("http://localhost:3000/api/admin/dossiers", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ai-agent": "news-verifier-bot",
        },
        body: JSON.stringify({
          title: "Intento de IA",
          summary: "Un agente IA no puede suplantar al administrador",
          category: "nacional",
          regionScope: "mexico",
        }),
      }),
    );
    expect(workerRes.status).toBe(403);
    expect((await workerRes.json()).code).toBe("WORKER_EDITORIAL_FORBIDDEN");

    // Server Action con sesión válida sí crea y revalida
    const form = new FormData();
    form.set("title", "Expediente vía Server Action");
    form.set("summary", "Resumen creado por administrador autenticado activo.");
    form.set("category", "ciencia");
    form.set("regionScope", "mexico");
    const actionRes = await createDossierAction(INITIAL_DOSSIER_ACTION_STATE, form);
    expect(actionRes.status).toBe("success");
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/expedientes");

    // Frontera estática: ningún módulo US-007 importa service_role
    const dirs = [
      path.join(process.cwd(), "src", "lib", "dossier"),
      path.join(process.cwd(), "src", "app", "admin", "expedientes"),
      path.join(process.cwd(), "src", "app", "api", "admin", "dossiers"),
      path.join(process.cwd(), "src", "components", "dossier"),
    ];
    const files = dirs.flatMap((d) => collectTsFiles(d));
    expect(files.length).toBeGreaterThanOrEqual(12);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(/supabase\/admin/);
      expect(content).not.toMatch(/createSupabaseAdminClient/);
      expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    }
  });
});
