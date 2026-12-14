import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  revalidatePathMock,
  headersMock,
  getAdminAuthContextMock,
  createSupabaseServerClientMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  headersMock: vi.fn(async () => new Headers()),
  getAdminAuthContextMock: vi.fn(),
  createSupabaseServerClientMock: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock("next/headers", () => ({
  headers: headersMock,
}));

vi.mock("@/lib/auth/server", () => ({
  getAdminAuthContext: getAdminAuthContextMock,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: createSupabaseServerClientMock,
}));

import {
  createSceneryItemAction,
  recordSceneryDecisionAction,
  updateSceneryItemMetadataAction,
} from "@/app/admin/escenarios/actions";
import {
  GET as getSceneryRoute,
  POST as postSceneryRoute,
} from "@/app/api/admin/scenery/route";
import {
  GET as getSceneryDetailRoute,
  PATCH as patchSceneryDetailRoute,
} from "@/app/api/admin/scenery/[code]/route";
import { POST as postSceneryVersionRoute } from "@/app/api/admin/scenery/[code]/versions/route";
import { POST as postSceneryApprovalRoute } from "@/app/api/admin/scenery/[code]/approvals/route";
import { POST as postSceneryRevokeRoute } from "@/app/api/admin/scenery/[code]/approvals/revoke/route";
import { POST as postSceneryActivateRoute } from "@/app/api/admin/scenery/[code]/activate/route";
import {
  DELETE as deleteSceneryLinkRoute,
  POST as postSceneryLinkRoute,
} from "@/app/api/admin/scenery/[code]/links/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import type { EditorialActor } from "@/lib/editorial/types";
import {
  buildSceneryVersionSpecPayload,
  evaluateSceneryVersionReviewReadiness,
  isCategoryValidForKind,
  validateSceneryAssetOwnership,
  validateSceneryLinkRule,
  validateSceneryMediaReference,
} from "@/lib/scenery/rules";
import {
  activateSceneryVersion,
  createSceneryItem,
  createSceneryLink,
  createSceneryVersion,
  type DbSceneryApprovalRow,
  type DbSceneryItemRow,
  type DbSceneryLinkRow,
  type DbSceneryVersionRow,
  deleteSceneryLink,
  executeSceneryApprovalDecision,
  executeSceneryApprovalRevocation,
  getSceneryStudioSnapshot,
  registerSceneryMediaAsset,
  type ScenerySupabaseClient,
  updateSceneryItemMetadata,
} from "@/lib/scenery/server";
import { INITIAL_SCENERY_ACTION_STATE } from "@/lib/scenery/types";
import {
  computeSha256Hex,
  LocalDeterministicStorageAdapter,
} from "@/lib/storage/local-adapter";
import type {
  DbAdminProfileNameRow,
  DbCharacterRow,
  DbMediaAssetRow,
  DbStudioAuditRow,
} from "@/lib/studio/server";

const ADMIN_PROFILE_ID = "90000000-0000-4000-8000-000000000001";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000001";
const CAT01_ID = "c0000000-0000-4000-8000-000000000001";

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

interface InMemorySceneryDb {
  studio_scenery_items: DbSceneryItemRow[];
  studio_scenery_versions: DbSceneryVersionRow[];
  studio_scenery_links: DbSceneryLinkRow[];
  editorial_approvals: DbSceneryApprovalRow[];
  media_assets: DbMediaAssetRow[];
  characters: Pick<DbCharacterRow, "id" | "code" | "name" | "section_key">[];
  admin_profiles: DbAdminProfileNameRow[];
  audit_events: DbStudioAuditRow[];
}

function createSceneryDbState(): InMemorySceneryDb {
  return {
    studio_scenery_items: [],
    studio_scenery_versions: [],
    studio_scenery_links: [],
    editorial_approvals: [],
    media_assets: [],
    characters: [
      {
        id: CAT01_ID,
        code: "CAT-01",
        name: "Gatalina Ríos",
        section_key: "conduccion_central",
      },
    ],
    admin_profiles: [
      { id: ADMIN_PROFILE_ID, display_name: "Dirección Editorial" },
    ],
    audit_events: [],
  };
}

let seq = 500;
function nextUuid(prefix: string): string {
  seq += 1;
  return `${prefix}0000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
}

function createMockSceneryClient(db: InMemorySceneryDb): ScenerySupabaseClient {
  const getTable = (name: string): Record<string, unknown>[] => {
    const tbl = (db as unknown as Record<string, Record<string, unknown>[]>)[name];
    if (!tbl) throw new Error(`Unknown table in scenery mock: ${name}`);
    return tbl;
  };

  return {
    from(table: string) {
      return {
        select() {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          let orderBy: { column: string; ascending: boolean } | null = null;
          let maxRows: number | null = null;

          const run = (): Record<string, unknown>[] => {
            let rows = getTable(table).filter((r) => filters.every((fn) => fn(r)));
            if (orderBy) {
              const { column, ascending } = orderBy;
              rows = [...rows].sort((a, b) => {
                const av = a[column];
                const bv = b[column];
                if (typeof av === "number" && typeof bv === "number") {
                  return ascending ? av - bv : bv - av;
                }
                return ascending
                  ? String(av ?? "").localeCompare(String(bv ?? ""))
                  : String(bv ?? "").localeCompare(String(av ?? ""));
              });
            }
            if (maxRows !== null) rows = rows.slice(0, maxRows);
            return rows.map((r) => ({ ...r }));
          };

          const chain = {
            eq(column: string, value: unknown) {
              filters.push((r) => r[column] === value);
              return chain;
            },
            in(column: string, values: unknown[]) {
              filters.push((r) => values.includes(r[column]));
              return chain;
            },
            order(column: string, options?: { ascending?: boolean }) {
              orderBy = { column, ascending: options?.ascending ?? true };
              return chain;
            },
            limit(count: number) {
              maxRows = count;
              return chain;
            },
            maybeSingle() {
              const rows = run();
              return Promise.resolve({ data: rows[0] ?? null, error: null });
            },
            single() {
              const rows = run();
              if (!rows[0]) {
                return Promise.resolve({
                  data: null,
                  error: { code: "PGRST116", message: "Not found" },
                });
              }
              return Promise.resolve({ data: rows[0], error: null });
            },
            then<T1 = unknown, T2 = never>(
              onfulfilled?: ((v: { data: unknown[]; error: null }) => T1 | PromiseLike<T1>) | null,
              onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
            ) {
              return Promise.resolve({ data: run(), error: null }).then(onfulfilled, onrejected);
            },
          };

          return chain as never;
        },

        insert(values: Record<string, unknown>) {
          const now = new Date().toISOString();
          let inserted: Record<string, unknown>;

          if (table === "studio_scenery_items") {
            const dup = db.studio_scenery_items.some((i) => i.code === values.code);
            if (dup) {
              const errRes = {
                data: null,
                error: { code: "23505", message: "Código duplicado." },
              };
              const errChain = {
                eq() { return errChain; },
                select() {
                  return {
                    single: () => Promise.resolve(errRes),
                    maybeSingle: () => Promise.resolve(errRes),
                  };
                },
                then<T1 = unknown, T2 = never>(
                  onfulfilled?: ((v: typeof errRes) => T1 | PromiseLike<T1>) | null,
                  onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
                ) {
                  return Promise.resolve(errRes).then(onfulfilled, onrejected);
                },
              };
              return errChain as never;
            }
          }

          if (table === "audit_events") {
            inserted = { id: db.audit_events.length + 1, occurred_at: now, ...values };
            db.audit_events.push(inserted as unknown as DbStudioAuditRow);
          } else {
            const prefix =
              table === "studio_scenery_items"
                ? "1"
                : table === "studio_scenery_versions"
                  ? "2"
                  : table === "studio_scenery_links"
                    ? "3"
                    : "a";
            inserted = {
              id: nextUuid(prefix),
              created_at: now,
              updated_at: now,
              ...values,
            };
            getTable(table).push(inserted);
          }

          const chain = {
            eq() { return chain; },
            select() {
              return {
                single: () => Promise.resolve({ data: { ...inserted }, error: null }),
                maybeSingle: () => Promise.resolve({ data: { ...inserted }, error: null }),
              };
            },
            then<T1 = unknown, T2 = never>(
              onfulfilled?: ((v: { data: unknown; error: null }) => T1 | PromiseLike<T1>) | null,
              onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
            ) {
              return Promise.resolve({ data: { ...inserted }, error: null }).then(
                onfulfilled,
                onrejected,
              );
            },
          };
          return chain as never;
        },

        update(values: Record<string, unknown>) {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          const apply = () => {
            const target = getTable(table).find((r) => filters.every((fn) => fn(r)));
            if (!target) return null;
            Object.assign(target, values, { updated_at: new Date().toISOString() });
            return { ...target };
          };

          const chain = {
            eq(column: string, value: unknown) {
              filters.push((r) => r[column] === value);
              return chain;
            },
            select() {
              return {
                single: () => {
                  const res = apply();
                  return Promise.resolve(
                    res
                      ? { data: res, error: null }
                      : { data: null, error: { code: "PGRST116", message: "Not found" } },
                  );
                },
                maybeSingle: () => Promise.resolve({ data: apply(), error: null }),
              };
            },
            then<T1 = unknown, T2 = never>(
              onfulfilled?: ((v: { data: unknown; error: null }) => T1 | PromiseLike<T1>) | null,
              onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
            ) {
              return Promise.resolve({ data: apply(), error: null }).then(onfulfilled, onrejected);
            },
          };
          return chain as never;
        },

        delete() {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          const chain = {
            eq(column: string, value: unknown) {
              filters.push((r) => r[column] === value);
              return chain;
            },
            then<T1 = unknown, T2 = never>(
              onfulfilled?: ((v: { data: null; error: null }) => T1 | PromiseLike<T1>) | null,
              onrejected?: ((r: unknown) => T2 | PromiseLike<T2>) | null,
            ) {
              const tbl = getTable(table);
              const idx = tbl.findIndex((r) => filters.every((fn) => fn(r)));
              if (idx >= 0) tbl.splice(idx, 1);
              return Promise.resolve({ data: null, error: null }).then(onfulfilled, onrejected);
            },
          };
          return chain as never;
        },
      };
    },

    rpc(fn: string, params: Record<string, unknown> = {}) {
      if (fn === "record_editorial_decision") {
        const scope = String(params.p_approval_scope);
        const targetId = String(params.p_target_id);
        const decision = String(params.p_decision) as "approved" | "rejected";
        const versionNum = Number(params.p_target_version_number);
        const sha = String(params.p_target_sha256);
        const rationale = (params.p_rationale as string | null) ?? null;

        if (scope !== "scenery_version") {
          return Promise.resolve({
            data: null,
            error: { code: "23514", message: `Scope inesperado en mock: ${scope}` },
          });
        }

        const version = db.studio_scenery_versions.find((v) => v.id === targetId);
        if (!version || version.version_number !== versionNum || version.spec_sha256 !== sha) {
          return Promise.resolve({
            data: null,
            error: { code: "23514", message: "Versión o spec_sha256 no coincide." },
          });
        }
        if (version.approval_gate === "rejected") {
          return Promise.resolve({
            data: null,
            error: { code: "23514", message: "Una versión rechazada no puede recibir nuevas decisiones." },
          });
        }
        const hasActiveApproval = db.editorial_approvals.some(
          (a) =>
            a.scenery_version_id === targetId &&
            a.decision === "approved" &&
            !db.editorial_approvals.some(
              (r) => r.decision === "revoked" && r.revokes_approval_id === a.id,
            ),
        );
        if (hasActiveApproval) {
          return Promise.resolve({
            data: null,
            error: {
              code: decision === "approved" ? "23505" : "23514",
              message:
                decision === "approved"
                  ? "La versión de escenario/utilería ya cuenta con una aprobación vigente."
                  : "No se puede rechazar una versión con aprobación vigente; revoca primero.",
            },
          });
        }

        const row: DbSceneryApprovalRow = {
          id: nextUuid("4"),
          approval_scope: "scenery_version",
          scenery_version_id: targetId,
          revokes_approval_id: null,
          target_version_number: versionNum,
          target_sha256: sha,
          decision,
          decided_by: ADMIN_PROFILE_ID,
          decided_at: new Date().toISOString(),
          rationale,
        };
        db.editorial_approvals.push(row);
        version.approval_gate = decision === "approved" ? "approved" : "rejected";
        version.approval_id = decision === "approved" ? row.id : null;
        return Promise.resolve({ data: { ...row }, error: null });
      }

      if (fn === "revoke_editorial_approval") {
        const appId = String(params.p_approval_id);
        const rationale = String(params.p_rationale ?? "");
        const orig = db.editorial_approvals.find((a) => a.id === appId);
        if (!orig || orig.decision !== "approved") {
          return Promise.resolve({
            data: null,
            error: { code: "23514", message: "Aprobación no válida para revocar." },
          });
        }
        const alreadyRevoked = db.editorial_approvals.some(
          (a) => a.decision === "revoked" && a.revokes_approval_id === appId,
        );
        if (alreadyRevoked) {
          return Promise.resolve({
            data: null,
            error: { code: "23505", message: "Aprobación ya revocada." },
          });
        }

        const revRow: DbSceneryApprovalRow = {
          id: nextUuid("5"),
          approval_scope: orig.approval_scope,
          scenery_version_id: orig.scenery_version_id,
          revokes_approval_id: orig.id,
          target_version_number: orig.target_version_number,
          target_sha256: orig.target_sha256,
          decision: "revoked",
          decided_by: ADMIN_PROFILE_ID,
          decided_at: new Date().toISOString(),
          rationale,
        };
        db.editorial_approvals.push(revRow);

        const ver = db.studio_scenery_versions.find(
          (v) => v.id === orig.scenery_version_id,
        );
        if (ver && ver.approval_id === orig.id) {
          ver.approval_gate = "awaiting_approval";
          ver.approval_id = null;
        }
        for (const item of db.studio_scenery_items) {
          if (item.active_version_id === orig.scenery_version_id) {
            item.active_version_id = null;
            if (item.lifecycle_status === "active") {
              item.lifecycle_status = "draft";
            }
          }
        }
        return Promise.resolve({ data: { ...revRow }, error: null });
      }

      return Promise.resolve({
        data: null,
        error: { code: "42883", message: `RPC no implementada en mock: ${fn}` },
      });
    },
  };
}

describe("US-018 — Escenarios, entornos y utilería audiovisual", () => {
  let db: InMemorySceneryDb;
  let client: ScenerySupabaseClient;
  let storageAdapter: LocalDeterministicStorageAdapter;

  beforeEach(() => {
    vi.clearAllMocks();
    headersMock.mockResolvedValue(new Headers());
    db = createSceneryDbState();
    client = createMockSceneryClient(db);
    storageAdapter = new LocalDeterministicStorageAdapter();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authenticated",
      session: ACTIVE_SESSION,
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  it("crea y consulta escenarios y utilería validando correspondencia tipo/categoría y metadatos", async () => {
    expect(isCategoryValidForKind("environment", "tv_set")).toBe(true);
    expect(isCategoryValidForKind("environment", "furniture")).toBe(false);
    expect(isCategoryValidForKind("prop", "prop_object")).toBe(true);
    expect(isCategoryValidForKind("prop", "exterior_scene")).toBe(false);

    const badCombo = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-BAD-01",
      itemKind: "environment",
      category: "furniture",
      name: "Combinación inválida",
      description: "Intento de asignar categoría de mobiliario a un escenario.",
    });
    expect(badCombo.ok).toBe(false);
    if (!badCombo.ok) expect(badCombo.statusCode).toBe(422);

    const envRes = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-SET-01",
      itemKind: "environment",
      category: "tv_set",
      name: "Set Principal El Michinoticiero",
      description: "Estudio principal de conducción nocturna con fondo azul profundo y escritorio central.",
      regionTags: ["cdmx", "estudio"],
      sectionKeys: ["conduccion_central"],
      manualTags: ["set", "principal"],
    });
    expect(envRes.ok).toBe(true);

    const propRes = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "PROP-MIC-01",
      itemKind: "prop",
      category: "prop_object",
      name: "Micrófono de escritorio canónico",
      description: "Micrófono condensador dorado con insignia discreta de El Michinoticiero.",
      manualTags: ["audio", "escritorio"],
    });
    expect(propRes.ok).toBe(true);
    if (!propRes.ok) return;

    const snap = await getSceneryStudioSnapshot(client, undefined, { storageAdapter });
    expect(snap.status).toBe("ready");
    expect(snap.summary.totalItems).toBe(2);
    expect(snap.summary.totalEnvironments).toBe(1);
    expect(snap.summary.totalProps).toBe(1);
    expect(snap.summary.pendingCount).toBe(2);
    expect(snap.storageStatus.isProductive).toBe(false);
    expect(snap.storageStatus.activeProvider).toBe("local_deterministic");

    // Editar metadatos y archivar utilería
    const upd = await updateSceneryItemMetadata(client, HUMAN_ACTOR, propRes.data.id, {
      category: "decorative_element",
      name: "Micrófono decorativo de reserva",
      description: "Elemento actualizado y archivado conservando su trazabilidad histórica.",
      lifecycleStatus: "archived",
      manualTags: ["archivado"],
    });
    expect(upd.ok).toBe(true);
    if (upd.ok) {
      expect(upd.data.lifecycle_status).toBe("archived");
    }
  });

  it("valida asociaciones válidas e inválidas entre escenarios, utilería, personajes y secciones", async () => {
    const env1 = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-CDMX-01",
      itemKind: "environment",
      category: "urban_regional_ambient",
      name: "Calle Reforma CDMX",
      description: "Ambiente urbano de Paseo de la Reforma para cápsulas de Michi Reportero.",
    });
    const env2 = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-QRO-01",
      itemKind: "environment",
      category: "exterior_scene",
      name: "Plaza de Armas Querétaro",
      description: "Exterior regional en Querétaro para crónicas locales.",
    });
    const prop1 = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "PROP-SILLA-01",
      itemKind: "prop",
      category: "furniture",
      name: "Silla ergonómica de conducción",
      description: "Silla ejecutiva gris grafito para el escritorio principal.",
    });
    expect(env1.ok && env2.ok && prop1.ok).toBe(true);
    if (!env1.ok || !env2.ok || !prop1.ok) return;

    // Inválidas: env -> env, prop -> env, auto-enlace
    expect(
      validateSceneryLinkRule({
        sourceItemId: env1.data.id,
        sourceKind: "environment",
        linkType: "environment_prop",
        relatedItemId: env1.data.id,
        relatedKind: "environment",
      }).valid,
    ).toBe(false);

    const badEnvToEnv = await createSceneryLink(client, HUMAN_ACTOR, {
      sceneryItemId: env1.data.id,
      linkType: "environment_prop",
      relatedSceneryItemId: env2.data.id,
    });
    expect(badEnvToEnv.ok).toBe(false);
    if (!badEnvToEnv.ok) expect(badEnvToEnv.code).toBe("INVALID_SCENERY_LINK");

    const badPropToEnv = await createSceneryLink(client, HUMAN_ACTOR, {
      sceneryItemId: prop1.data.id,
      linkType: "environment_prop",
      relatedSceneryItemId: env1.data.id,
    });
    expect(badPropToEnv.ok).toBe(false);

    // Válidas: environment -> prop, character_scenery, section_scenery
    const goodEnvProp = await createSceneryLink(client, HUMAN_ACTOR, {
      sceneryItemId: env1.data.id,
      linkType: "environment_prop",
      relatedSceneryItemId: prop1.data.id,
      placementNotes: "Lateral derecho del encuadre.",
    });
    expect(goodEnvProp.ok).toBe(true);

    const goodChar = await createSceneryLink(client, HUMAN_ACTOR, {
      sceneryItemId: env1.data.id,
      linkType: "character_scenery",
      characterId: CAT01_ID,
    });
    expect(goodChar.ok).toBe(true);

    const goodSec = await createSceneryLink(client, HUMAN_ACTOR, {
      sceneryItemId: env1.data.id,
      linkType: "section_scenery",
      sectionKey: "conduccion_central",
    });
    expect(goodSec.ok).toBe(true);

    if (goodEnvProp.ok) {
      const del = await deleteSceneryLink(client, HUMAN_ACTOR, goodEnvProp.data.id, env1.data.id);
      expect(del.ok).toBe(true);
    }
  });

  it("exige integridad de referencias, impide herencia de aprobaciones y rechaza activaciones sin aprobación vigente", async () => {
    expect(
      validateSceneryMediaReference({
        role: "visual",
        assetClass: "scene_background",
        mimeType: "image/png",
      }).valid,
    ).toBe(true);
    expect(
      validateSceneryMediaReference({
        role: "visual",
        assetClass: "voice_master_sample",
        mimeType: "audio/wav",
      }).valid,
    ).toBe(false);
    expect(
      validateSceneryMediaReference({
        role: "model3d",
        assetClass: "original_source",
        mimeType: "model/gltf-binary",
      }).valid,
    ).toBe(true);

    const envRes = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-MAIN-01",
      itemKind: "environment",
      category: "tv_set",
      name: "Estudio Central Nocturno",
      description: "Set principal para apertura y cierre de Gatalina Ríos.",
    });
    expect(envRes.ok).toBe(true);
    if (!envRes.ok) return;

    const imgRes = await registerSceneryMediaAsset(
      client,
      HUMAN_ACTOR,
      {
        sceneryItemId: envRes.data.id,
        entityCode: "ENV-MAIN-01",
        itemKind: "environment",
        assetClass: "scene_background",
        fileName: "set-central-v1.png",
        mimeType: "image/png",
        contentBase64: Buffer.from("fake-png-set-central").toString("base64"),
        manualTags: ["set-central"],
      },
      { storageAdapter },
    );
    expect(imgRes.ok).toBe(true);
    if (!imgRes.ok) return;
    expect(imgRes.data.signedPreview?.isProductive).toBe(false);
    expect(imgRes.data.signedPreview?.existsInLocalMemory).toBe(true);

    const glbRes = await registerSceneryMediaAsset(
      client,
      HUMAN_ACTOR,
      {
        sceneryItemId: envRes.data.id,
        entityCode: "ENV-MAIN-01",
        itemKind: "environment",
        assetClass: "original_source",
        fileName: "set-central-v1.glb",
        mimeType: "model/gltf-binary",
        contentBase64: Buffer.from("fake-glb-set-central").toString("base64"),
      },
      { storageAdapter },
    );
    expect(glbRes.ok).toBe(true);
    if (!glbRes.ok) return;

    // Rechaza secretos embebidos en visualStyleSpec
    const badSecretVer = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      visualStyleSpec: { notes: "AKIAIOSFODNN7EXAMPLE" },
      spatialAndPropsSpec: {},
      technicalMetadata: {},
      visualRefAssetId: imgRes.data.id,
      changeReason: "Intento con secreto",
    });
    expect(badSecretVer.ok).toBe(false);

    // Crear v1 -> nace en awaiting_approval sin approval_id
    const v1 = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      visualStyleSpec: { lighting: "3200K cálida", palette: "azul marino y ámbar" },
      spatialAndPropsSpec: { cameraFraming: "plano medio 16:9" },
      technicalMetadata: { aspectRatio: "16:9" },
      visualRefAssetId: imgRes.data.id,
      model3dAssetId: glbRes.data.id,
      changeReason: "Versión inicial canónica v1",
    });
    expect(v1.ok).toBe(true);
    if (!v1.ok) return;
    expect(v1.data.approval_gate).toBe("awaiting_approval");
    expect(v1.data.approval_id).toBeNull();

    // Spec determinista
    const expectedPayload = buildSceneryVersionSpecPayload({
      sceneryItemId: envRes.data.id,
      versionNumber: 1,
      parentVersionId: null,
      visualStyleSpec: { palette: "azul marino y ámbar", lighting: "3200K cálida" },
      spatialAndPropsSpec: { cameraFraming: "plano medio 16:9" },
      technicalMetadata: { aspectRatio: "16:9" },
      visualRefAssetId: imgRes.data.id,
      model3dAssetId: glbRes.data.id,
      additionalRefAssetIds: [],
    });
    expect(v1.data.spec_sha256).toBe(computeSha256Hex(expectedPayload));

    // Activación ANTES de aprobación -> rechazada (409 APPROVAL_REQUIRED)
    const earlyActivate = await activateSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      sceneryVersionId: v1.data.id,
    });
    expect(earlyActivate.ok).toBe(false);
    if (!earlyActivate.ok) {
      expect(earlyActivate.statusCode).toBe(409);
      expect(earlyActivate.code).toBe("APPROVAL_REQUIRED");
    }

    // Aprobar v1 en editorial_approvals (ámbito scenery_version)
    const appRes = await executeSceneryApprovalDecision(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      sceneryVersionId: v1.data.id,
      decision: "approved",
      expectedVersionNumber: 1,
      expectedSpecSha256: v1.data.spec_sha256,
      rationale: "Aprobación visual y técnica del set principal.",
    });
    expect(appRes.ok).toBe(true);
    if (!appRes.ok) return;

    // Ahora activar v1 sí procede
    const actRes = await activateSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      sceneryVersionId: v1.data.id,
    });
    expect(actRes.ok).toBe(true);
    if (actRes.ok) {
      expect(actRes.data.active_version_id).toBe(v1.data.id);
      expect(actRes.data.lifecycle_status).toBe("active");
    }

    // Crear v2 -> NO hereda aprobación de v1 y no puede activarse sin nueva aprobación
    const v2 = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      visualStyleSpec: { lighting: "4500K neutra" },
      spatialAndPropsSpec: { cameraFraming: "plano general" },
      technicalMetadata: { aspectRatio: "16:9" },
      visualRefAssetId: imgRes.data.id,
      changeReason: "Ajuste de iluminación para edición vespertina",
    });
    expect(v2.ok).toBe(true);
    if (!v2.ok) return;
    expect(v2.data.version_number).toBe(2);
    expect(v2.data.approval_gate).toBe("awaiting_approval");
    expect(v2.data.approval_id).toBeNull();

    const activateV2Unapproved = await activateSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envRes.data.id,
      sceneryVersionId: v2.data.id,
    });
    expect(activateV2Unapproved.ok).toBe(false);

    // Revocar aprobación de v1 desactiva automáticamente v1
    const revRes = await executeSceneryApprovalRevocation(
      client,
      HUMAN_ACTOR,
      {
        approvalId: appRes.data.id,
        rationale: "Corrección de identidad visual pendiente.",
      },
      { expectedSceneryItemId: envRes.data.id },
    );
    expect(revRes.ok).toBe(true);
    expect(db.studio_scenery_items[0].active_version_id).toBeNull();
    expect(db.studio_scenery_items[0].lifecycle_status).toBe("draft");
  });

  it("protege APIs y Server Actions contra no autenticados, no admins, workers/IA y revocaciones cruzadas", async () => {
    getAdminAuthContextMock.mockResolvedValueOnce({ status: "unauthenticated" });
    const res401 = await getSceneryRoute(new Request("http://localhost:3000/api/admin/scenery"));
    expect(res401.status).toBe(401);

    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "forbidden",
      reason: "inactive_profile",
    });
    const res403 = await getSceneryRoute(new Request("http://localhost:3000/api/admin/scenery"));
    expect(res403.status).toBe(403);

    // Worker bloqueado en API y en Server Action
    const resWorker = await postSceneryRoute(
      new Request("http://localhost:3000/api/admin/scenery", {
        method: "POST",
        headers: { "content-type": "application/json", "x-worker-id": "render-bot" },
        body: JSON.stringify({}),
      }),
    );
    expect(resWorker.status).toBe(403);

    headersMock.mockResolvedValueOnce(new Headers({ "x-worker-id": "ai-agent" }));
    const fd = new FormData();
    fd.set("code", "ENV-BOT-01");
    const saWorker = await createSceneryItemAction(INITIAL_SCENERY_ACTION_STATE, fd);
    expect(saWorker.status).toBe("forbidden");

    headersMock.mockResolvedValueOnce(new Headers({ "x-actor-type": "worker" }));
    const saApproveWorker = await recordSceneryDecisionAction(
      INITIAL_SCENERY_ACTION_STATE,
      new FormData(),
    );
    expect(saApproveWorker.status).toBe("forbidden");

    // Flujo HTTP end-to-end
    const postEnv = await postSceneryRoute(
      new Request("http://localhost:3000/api/admin/scenery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: "ENV-API-01",
          itemKind: "environment",
          category: "interior_scene",
          name: "Redacción Michinoticiero",
          description: "Escenario interior de redacción periodística con escritorios y pantallas.",
        }),
      }),
    );
    expect(postEnv.status).toBe(201);
    expect(postEnv.headers.get("cache-control")).toBe("private, no-store");

    const postProp = await postSceneryRoute(
      new Request("http://localhost:3000/api/admin/scenery", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: "PROP-API-01",
          itemKind: "prop",
          category: "prop_object",
          name: "Carpeta editorial",
          description: "Carpeta física con guion impreso para toma de escritorio.",
        }),
      }),
    );
    expect(postProp.status).toBe(201);
    const propJson = (await postProp.json()) as { item: { id: string } };

    // PATCH metadatos
    const patchRes = await patchSceneryDetailRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          category: "interior_scene",
          name: "Redacción Central Michinoticiero",
          description: "Escenario interior actualizado con iluminación de redacción.",
          manualTags: ["redaccion"],
        }),
      }),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(patchRes.status).toBe(200);

    // POST link y DELETE link
    const linkRes = await postSceneryLinkRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01/links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          linkType: "environment_prop",
          relatedSceneryItemId: propJson.item.id,
        }),
      }),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(linkRes.status).toBe(201);
    const linkJson = (await linkRes.json()) as { link: { id: string } };

    const delLinkRes = await deleteSceneryLinkRoute(
      new Request(
        `http://localhost:3000/api/admin/scenery/ENV-API-01/links?linkId=${linkJson.link.id}`,
        { method: "DELETE" },
      ),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(delLinkRes.status).toBe(200);

    // Registrar imagen, crear versión, aprobar, activar y probar revocación cruzada bloqueada
    const assetRes = await registerSceneryMediaAsset(
      client,
      HUMAN_ACTOR,
      {
        entityCode: "ENV-API-01",
        itemKind: "environment",
        assetClass: "scene_background",
        fileName: "redaccion.png",
        mimeType: "image/png",
        contentBase64: Buffer.from("api-redaccion-png").toString("base64"),
      },
      { storageAdapter },
    );
    expect(assetRes.ok).toBe(true);
    if (!assetRes.ok) return;

    const verRes = await postSceneryVersionRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01/versions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          visualRefAssetId: assetRes.data.id,
          changeReason: "Versión inicial vía API",
        }),
      }),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(verRes.status).toBe(201);
    const verJson = (await verRes.json()) as { version: { id: string; spec_sha256: string } };

    const appRes = await postSceneryApprovalRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sceneryVersionId: verJson.version.id,
          decision: "approved",
          expectedVersionNumber: 1,
          expectedSpecSha256: verJson.version.spec_sha256,
          rationale: "Aprobación vía API",
        }),
      }),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(appRes.status).toBe(201);
    const appJson = (await appRes.json()) as { approval: { id: string } };

    const actRes = await postSceneryActivateRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sceneryVersionId: verJson.version.id }),
      }),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(actRes.status).toBe(200);

    const detRes = await getSceneryDetailRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01"),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(detRes.status).toBe(200);

    // Revocación cruzada bajo PROP-API-01 debe fallar con 422 APPROVAL_ITEM_MISMATCH
    const badRev = await postSceneryRevokeRoute(
      new Request("http://localhost:3000/api/admin/scenery/PROP-API-01/approvals/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          approvalId: appJson.approval.id,
          rationale: "Intento cruzado de revocación.",
        }),
      }),
      { params: Promise.resolve({ code: "PROP-API-01" }) },
    );
    expect(badRev.status).toBe(422);

    const goodRev = await postSceneryRevokeRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-API-01/approvals/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          approvalId: appJson.approval.id,
          rationale: "Revocación editorial verificada.",
        }),
      }),
      { params: Promise.resolve({ code: "ENV-API-01" }) },
    );
    expect(goodRev.status).toBe(201);
  });

  it("AUD-02: preserva section_keys al guardar etiquetas/metadatos sin el campo y valida edición explícita", async () => {
    const createFd = new FormData();
    createFd.set("code", "ENV-SEC-01");
    createFd.set("itemKind", "environment");
    createFd.set("category", "tv_set");
    createFd.set("name", "Set con Secciones");
    createFd.set("description", "Escenario principal asociado a conducción central y deportes.");
    createFd.set("regionTags", "cdmx, estudio");
    createFd.set("manualTags", "principal");
    createFd.append("sectionKeys", "conduccion_central");
    createFd.append("sectionKeys", "deportes");

    const createdAction = await createSceneryItemAction(
      INITIAL_SCENERY_ACTION_STATE,
      createFd,
    );
    expect(createdAction.status).toBe("success");
    const item = db.studio_scenery_items.find((i) => i.code === "ENV-SEC-01");
    expect(item?.section_keys).toEqual(["conduccion_central", "deportes"]);
    if (!item) return;

    // 1) Guardar metadatos/etiquetas vía Server Action SIN enviar sectionKeys ni sectionKeysSubmitted -> NO debe limpiar section_keys
    const partialFd = new FormData();
    partialFd.set("sceneryItemId", item.id);
    partialFd.set("sceneryCode", item.code);
    partialFd.set("category", "tv_set");
    partialFd.set("name", "Set con Secciones Actualizado");
    partialFd.set("description", "Se editan solo nombre y etiquetas manuales sin tocar secciones.");
    partialFd.set("manualTags", "principal, nocturno");

    const partialRes = await updateSceneryItemMetadataAction(
      INITIAL_SCENERY_ACTION_STATE,
      partialFd,
    );
    expect(partialRes.status).toBe("success");
    expect(item.section_keys).toEqual(["conduccion_central", "deportes"]);
    expect(item.region_tags).toEqual(["cdmx", "estudio"]);
    expect(item.manual_tags).toEqual(["principal", "nocturno"]);

    // 2) PATCH HTTP omitiendo sectionKeys -> también preserva section_keys existentes
    const patchRes = await patchSceneryDetailRoute(
      new Request("http://localhost:3000/api/admin/scenery/ENV-SEC-01", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          category: "tv_set",
          name: "Set vía PATCH sin sectionKeys",
          description: "PATCH parcial conserva section_keys existentes en base de datos.",
        }),
      }),
      { params: Promise.resolve({ code: "ENV-SEC-01" }) },
    );
    expect(patchRes.status).toBe(200);
    expect(item.section_keys).toEqual(["conduccion_central", "deportes"]);

    // 3) Edición explícita con sectionKeysSubmitted=1 actualiza section_keys y rechaza claves fuera del catálogo canónico
    const badSecFd = new FormData();
    badSecFd.set("sceneryItemId", item.id);
    badSecFd.set("sceneryCode", item.code);
    badSecFd.set("category", "tv_set");
    badSecFd.set("name", "Set con sección inválida");
    badSecFd.set("description", "Intento de guardar una sección editorial inexistente.");
    badSecFd.set("sectionKeysSubmitted", "1");
    badSecFd.append("sectionKeys", "seccion_inventada");

    const badSecRes = await updateSceneryItemMetadataAction(
      INITIAL_SCENERY_ACTION_STATE,
      badSecFd,
    );
    expect(badSecRes.status).toBe("validation_error");
    expect(item.section_keys).toEqual(["conduccion_central", "deportes"]);

    const explicitFd = new FormData();
    explicitFd.set("sceneryItemId", item.id);
    explicitFd.set("sceneryCode", item.code);
    explicitFd.set("category", "tv_set");
    explicitFd.set("name", "Set con Secciones Editadas");
    explicitFd.set("description", "Actualización explícita y validada de section_keys.");
    explicitFd.set("sectionKeysSubmitted", "1");
    explicitFd.append("sectionKeys", "analisis_politico");

    const explicitRes = await updateSceneryItemMetadataAction(
      INITIAL_SCENERY_ACTION_STATE,
      explicitFd,
    );
    expect(explicitRes.status).toBe("success");
    expect(item.section_keys).toEqual(["analisis_politico"]);
  });

  it("AUD-03 y AUD-05: valida existencia, clase, MIME y propiedad de referencias adicionales y evalúa disponibilidad antes de aprobar", async () => {
    expect(
      validateSceneryMediaReference({
        role: "additional",
        assetClass: "scene_background",
        mimeType: "image/webp",
      }).valid,
    ).toBe(true);
    expect(
      validateSceneryMediaReference({
        role: "additional",
        assetClass: "voice_master_sample",
        mimeType: "audio/wav",
      }).valid,
    ).toBe(false);
    expect(
      validateSceneryAssetOwnership({
        sceneryItemId: "10000000-0000-4000-8000-000000000001",
        assetId: "a0000000-0000-4000-8000-000000000001",
        role: "additional",
        characterId: CAT01_ID,
        isReusable: true,
        technicalMetadata: {},
      }).valid,
    ).toBe(false);

    const envA = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-AUD05-A",
      itemKind: "environment",
      category: "tv_set",
      name: "Escenario A AUD-05",
      description: "Escenario principal para probar validación de referencias adicionales.",
    });
    const envB = await createSceneryItem(client, HUMAN_ACTOR, {
      code: "ENV-AUD05-B",
      itemKind: "environment",
      category: "exterior_scene",
      name: "Escenario B AUD-05",
      description: "Segundo escenario con activo privado no reutilizable.",
    });
    expect(envA.ok && envB.ok).toBe(true);
    if (!envA.ok || !envB.ok) return;

    const mainImg = await registerSceneryMediaAsset(
      client,
      HUMAN_ACTOR,
      {
        sceneryItemId: envA.data.id,
        entityCode: envA.data.code,
        itemKind: "environment",
        assetClass: "scene_background",
        fileName: "env-a-main.png",
        mimeType: "image/png",
        contentBase64: Buffer.from("env-a-main").toString("base64"),
      },
      { storageAdapter },
    );
    const extraGoodImg = await registerSceneryMediaAsset(
      client,
      HUMAN_ACTOR,
      {
        sceneryItemId: envA.data.id,
        entityCode: envA.data.code,
        itemKind: "environment",
        assetClass: "original_source",
        fileName: "env-a-lateral.webp",
        mimeType: "image/webp",
        contentBase64: Buffer.from("env-a-lateral").toString("base64"),
      },
      { storageAdapter },
    );
    const privateEnvBImg = await registerSceneryMediaAsset(
      client,
      HUMAN_ACTOR,
      {
        sceneryItemId: envB.data.id,
        entityCode: envB.data.code,
        itemKind: "environment",
        assetClass: "scene_background",
        isReusable: false,
        fileName: "env-b-private.png",
        mimeType: "image/png",
        contentBase64: Buffer.from("env-b-private").toString("base64"),
      },
      { storageAdapter },
    );
    expect(mainImg.ok && extraGoodImg.ok && privateEnvBImg.ok).toBe(true);
    if (!mainImg.ok || !extraGoodImg.ok || !privateEnvBImg.ok) return;

    // Insertar activo de audio y activo de personaje en media_assets para casos negativos AUD-05
    const audioAssetId = nextUuid("a");
    db.media_assets.push({
      id: audioAssetId,
      asset_class: "voice_master_sample",
      is_original: true,
      parent_asset_id: null,
      character_id: null,
      section_key: null,
      manual_tags: [],
      is_reusable: true,
      storage_provider: "local_deterministic",
      storage_bucket: "studio-final-indefinite",
      storage_key: "voices/test.wav",
      mime_type: "audio/wav",
      byte_size: 1200,
      duration_ms: 1500,
      technical_metadata: {},
      sha256: "a".repeat(64),
      retention_class: "final_indefinite",
      expires_at: null,
      created_by: ADMIN_PROFILE_ID,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const charOwnedAssetId = nextUuid("a");
    db.media_assets.push({
      id: charOwnedAssetId,
      asset_class: "original_source",
      is_original: true,
      parent_asset_id: null,
      character_id: CAT01_ID,
      section_key: null,
      manual_tags: [],
      is_reusable: true,
      storage_provider: "local_deterministic",
      storage_bucket: "studio-character-canonical",
      storage_key: "characters/cat-01/ref.png",
      mime_type: "image/png",
      byte_size: 1024,
      duration_ms: null,
      technical_metadata: {},
      sha256: "b".repeat(64),
      retention_class: "character_canonical",
      expires_at: null,
      created_by: ADMIN_PROFILE_ID,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Negativo 1: audio incompatible en additionalRefAssetIds -> rechazado 422
    const badAudio = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      visualRefAssetId: mainImg.data.id,
      additionalRefAssetIds: [audioAssetId],
      changeReason: "Intento con audio en referencia adicional",
    });
    expect(badAudio.ok).toBe(false);
    if (!badAudio.ok) expect(badAudio.code).toBe("INVALID_ADDITIONAL_REFERENCE");

    // Negativo 2: activo propiedad de un personaje (character_id != null) -> rechazado 422
    const badCharOwned = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      visualRefAssetId: mainImg.data.id,
      additionalRefAssetIds: [charOwnedAssetId],
      changeReason: "Intento con activo de personaje CAT-01",
    });
    expect(badCharOwned.ok).toBe(false);
    if (!badCharOwned.ok) expect(badCharOwned.code).toBe("INVALID_ADDITIONAL_REFERENCE");

    // Negativo 3: activo exclusivo (is_reusable=false) de otro escenario ENV-B -> rechazado 422
    const badOtherScenery = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      visualRefAssetId: mainImg.data.id,
      additionalRefAssetIds: [privateEnvBImg.data.id],
      changeReason: "Intento con activo exclusivo de otro escenario",
    });
    expect(badOtherScenery.ok).toBe(false);
    if (!badOtherScenery.ok) expect(badOtherScenery.code).toBe("INVALID_ADDITIONAL_REFERENCE");

    // Negativo 4: UUID forjado por cliente en parentVersionId -> rechazado 422
    const badParent = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      parentVersionId: "20000000-0000-4000-8000-999999999999",
      visualRefAssetId: mainImg.data.id,
      changeReason: "Intento con parentVersionId forjado",
    });
    expect(badParent.ok).toBe(false);
    if (!badParent.ok) expect(badParent.code).toBe("INVALID_PARENT_VERSION");

    // Positivo: referencia adicional compatible del mismo escenario -> aceptada y verificada en snapshot + readiness AUD-03
    const goodVer = await createSceneryVersion(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      visualStyleSpec: { lighting: "3200K", palette: "azul y ámbar" },
      spatialAndPropsSpec: { cameraFraming: "16:9", dimensionsOrScale: "3m x 2m" },
      technicalMetadata: { aspectRatio: "16:9" },
      visualRefAssetId: mainImg.data.id,
      additionalRefAssetIds: [extraGoodImg.data.id],
      changeReason: "Versión con referencia adicional validada",
    });
    expect(goodVer.ok).toBe(true);
    if (!goodVer.ok) return;

    // AUD-06: aprobar una vez funciona; segunda aprobación duplicada falla (409)
    const firstApp = await executeSceneryApprovalDecision(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      sceneryVersionId: goodVer.data.id,
      decision: "approved",
      expectedVersionNumber: 1,
      expectedSpecSha256: goodVer.data.spec_sha256,
      rationale: "Primera aprobación válida",
    });
    expect(firstApp.ok).toBe(true);

    const dupApp = await executeSceneryApprovalDecision(client, HUMAN_ACTOR, {
      sceneryItemId: envA.data.id,
      sceneryVersionId: goodVer.data.id,
      decision: "approved",
      expectedVersionNumber: 1,
      expectedSpecSha256: goodVer.data.spec_sha256,
      rationale: "Segunda aprobación duplicada",
    });
    expect(dupApp.ok).toBe(false);
    if (!dupApp.ok) expect(dupApp.statusCode).toBe(409);

    // AUD-03: readiness detecta disponibilidad en memoria vs adaptador reiniciado y activos faltantes
    const snapLive = await getSceneryStudioSnapshot(client, undefined, { storageAdapter });
    const verLive = snapLive.items.find((i) => i.id === envA.data.id)?.versions[0];
    expect(verLive).toBeDefined();
    if (!verLive) return;

    const liveReadiness = evaluateSceneryVersionReviewReadiness(verLive);
    expect(liveReadiness.hasCompleteMetadataRecord).toBe(true);
    expect(liveReadiness.hasLiveProductiveVisualPreview).toBe(false);
    expect(liveReadiness.ephemeralMissingInMemoryIds).toEqual([]);

    // Simular reinicio del proceso (adaptador local vacío) -> advierte binarios no disponibles en memoria
    const restartedAdapter = new LocalDeterministicStorageAdapter();
    const snapRestarted = await getSceneryStudioSnapshot(client, undefined, {
      storageAdapter: restartedAdapter,
    });
    const verRestarted = snapRestarted.items.find((i) => i.id === envA.data.id)?.versions[0];
    expect(verRestarted).toBeDefined();
    if (!verRestarted) return;

    const restartedReadiness = evaluateSceneryVersionReviewReadiness(verRestarted);
    expect(restartedReadiness.hasCompleteMetadataRecord).toBe(true);
    expect(restartedReadiness.ephemeralMissingInMemoryIds).toContain(mainImg.data.id);
    expect(restartedReadiness.ephemeralMissingInMemoryIds).toContain(extraGoodImg.data.id);

    // Simular registro faltante en media_assets -> bloquea revisión informada
    const missingReadiness = evaluateSceneryVersionReviewReadiness({
      ...verLive,
      visualRefAsset: null,
    });
    expect(missingReadiness.hasCompleteMetadataRecord).toBe(false);
    expect(missingReadiness.missingAssetIds).toContain(mainImg.data.id);
  });

  it(
    "ESLint bloquea importación de @/lib/scenery/server en componentes cliente y US-018 no usa service_role ni localStorage",
    async () => {
      const eslint = new ESLint({ cwd: process.cwd() });
      const results = await eslint.lintText(
        `import { getSceneryStudioSnapshot } from "@/lib/scenery/server";
export function BadSceneryComponent() {
  return String(Boolean(getSceneryStudioSnapshot));
}
`,
        { filePath: path.join(process.cwd(), "src/components/studio/BadSceneryComponent.tsx") },
      );

      const ruleErrors = results[0].messages.filter(
        (m) => m.ruleId === "no-restricted-imports" && m.severity === 2,
      );
      expect(ruleErrors.length).toBeGreaterThanOrEqual(1);

      const roots = [
        "src/lib/scenery",
        "src/app/admin/escenarios",
        "src/app/api/admin/scenery",
      ];
      const collect = (dir: string): string[] => {
        const abs = path.join(process.cwd(), dir);
        const entries = readdirSync(abs, { withFileTypes: true });
        return entries.flatMap((entry) => {
          const rel = path.join(dir, entry.name);
          if (entry.isDirectory()) return collect(rel);
          if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
            return [rel];
          }
          return [];
        });
      };

      const files = [
        ...roots.flatMap(collect),
        "src/components/studio/SceneryCatalogWorkspace.tsx",
        "src/components/studio/SceneryDetailWorkspace.tsx",
      ];
      expect(files.length).toBeGreaterThanOrEqual(13);

      for (const relPath of files) {
        const content = readFileSync(path.join(process.cwd(), relPath), "utf8");
        expect(content.includes("createSupabaseAdminClient")).toBe(false);
        expect(content.includes("SUPABASE_SERVICE_ROLE_KEY")).toBe(false);
        expect(content.includes("localStorage")).toBe(false);
      }
    },
    60_000,
  );
});
