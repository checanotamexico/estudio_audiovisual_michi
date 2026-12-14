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

import { recordDoc06DecisionAction } from "@/app/admin/personajes/actions";
import { GET as getCharactersRoute } from "@/app/api/admin/characters/route";
import { GET as getCharacterDetailRoute } from "@/app/api/admin/characters/[code]/route";
import { POST as postCharacterVersionRoute } from "@/app/api/admin/characters/[code]/versions/route";
import { POST as postDoc06Route } from "@/app/api/admin/characters/[code]/doc06/route";
import { POST as postDoc06RevokeRoute } from "@/app/api/admin/characters/[code]/doc06/revoke/route";
import { POST as postActivateVersionRoute } from "@/app/api/admin/characters/[code]/activate/route";
import {
  GET as getMediaAssetsRoute,
  POST as postMediaAssetsRoute,
} from "@/app/api/admin/media-assets/route";
import { PATCH as patchMediaAssetRoute } from "@/app/api/admin/media-assets/[id]/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import type { EditorialActor } from "@/lib/editorial/types";
import {
  DeterministicVoiceContractAdapter,
  findForbiddenSecretKeys,
  voiceProfileSpecSchema,
} from "@/lib/providers/voice";
import {
  computeSha256Hex,
  LocalDeterministicStorageAdapter,
} from "@/lib/storage/local-adapter";
import {
  buildCharacterVersionSpecPayload,
  canonicalizeJsonValue,
  evaluateDoc06VersionStatus,
  validateAssetContract,
  validateCharacterEditorialRoleInvariants,
} from "@/lib/studio/governance";
import {
  activateCharacterVersion,
  createCharacterVersion,
  type DbAdminProfileNameRow,
  type DbCharacterInitialApprovalRow,
  type DbCharacterRow,
  type DbCharacterVersionRow,
  type DbMediaAssetRow,
  type DbProviderConfigRow,
  type DbStudioAuditRow,
  executeDoc06Decision,
  executeDoc06Revocation,
  getCharacterDetailByCode,
  getCharacterStudioSnapshot,
  registerStudioMediaAsset,
  resolveCharacterIdByCode,
  type StudioSupabaseClient,
  updateStudioMediaAssetMetadata,
} from "@/lib/studio/server";
import {
  DOC06_REVIEW_AREAS,
  INITIAL_STUDIO_ACTION_STATE,
  OFFICIAL_CHARACTER_CODES,
  type Doc06ReviewArea,
} from "@/lib/studio/types";

const ADMIN_PROFILE_ID = "90000000-0000-4000-8000-000000000001";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000001";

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

const VALID_VOICE_PROFILE = {
  language: "es-MX",
  accent: "Español mexicano neutro con matiz periodístico",
  pitch: "medium" as const,
  speakingPace: "measured" as const,
  timbre: "Claro, cálido, firme y confiable",
  toneGuidelines: "Sobrio en noticias trágicas, cercano y claro en apertura y cierre.",
  forbiddenStyles: ["burlón", "estridente"],
  pronunciationGlossary: { Michinoticiero: "mi-chi-no-ti-cie-ro" },
  sampleRateHz: 48000,
  targetLufs: -16,
  providerCode: null,
  providerVoiceRef: null,
};

const OFFICIAL_CHARACTER_SEEDS: ReadonlyArray<{
  id: string;
  code: string;
  name: string;
  editorial_function: string;
  section_key: string;
  default_segments: number[];
  region_affinity: string[];
}> = [
  {
    id: "c0000000-0000-4000-8000-000000000001",
    code: "CAT-01",
    name: "Gatalina Ríos",
    editorial_function: "Conductora; abre y cierra; noticias serias y trágicas con tratamiento sobrio.",
    section_key: "conduccion_central",
    default_segments: [1, 4],
    region_affinity: ["cdmx", "mexico"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000002",
    code: "CAT-02",
    name: "Michi Reportero",
    editorial_function: "Calle y vida urbana.",
    section_key: "calle_vida_urbana",
    default_segments: [2, 5],
    region_affinity: ["edomex", "valle_mexico", "queretaro"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000003",
    code: "CAT-03",
    name: "Lic. Garras",
    editorial_function: "Análisis político.",
    section_key: "analisis_politico",
    default_segments: [1, 3],
    region_affinity: ["edomex", "mexico"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000004",
    code: "CAT-04",
    name: "Michelle Michi",
    editorial_function: "Espectáculos y tendencias.",
    section_key: "espectaculos_tendencias",
    default_segments: [2],
    region_affinity: ["cdmx"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000005",
    code: "CAT-05",
    name: "Don Ronroneo",
    editorial_function: "Costumbres y vida local.",
    section_key: "costumbres_vida_local",
    default_segments: [4, 5],
    region_affinity: ["queretaro"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000006",
    code: "CAT-06",
    name: "La Checadora",
    editorial_function: "Verificación «¿Neta o fake?».",
    section_key: "verificacion_neta_o_fake",
    default_segments: [2, 5],
    region_affinity: ["cdmx", "mexico"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000007",
    code: "CAT-07",
    name: "Madame Miaurora",
    editorial_function: "Clima y horóscopo.",
    section_key: "clima_horoscopo",
    default_segments: [1, 4],
    region_affinity: ["edomex", "mexico"],
  },
  {
    id: "c0000000-0000-4000-8000-000000000008",
    code: "CAT-08",
    name: "Mimoso",
    editorial_function: "Deportes.",
    section_key: "deportes",
    default_segments: [2, 5],
    region_affinity: ["valle_mexico", "mexico"],
  },
];

interface InMemoryStudioDb {
  characters: DbCharacterRow[];
  character_versions: DbCharacterVersionRow[];
  character_initial_approvals: DbCharacterInitialApprovalRow[];
  media_assets: DbMediaAssetRow[];
  provider_configs: DbProviderConfigRow[];
  admin_profiles: DbAdminProfileNameRow[];
  audit_events: DbStudioAuditRow[];
}

function createStudioDbState(): InMemoryStudioDb {
  const now = "2026-12-14T08:00:00.000Z";
  return {
    characters: OFFICIAL_CHARACTER_SEEDS.map((seed) => ({
      ...seed,
      is_opener_closer: seed.code === "CAT-01",
      can_present_tragic_news: seed.code === "CAT-01",
      initial_governance_complete: false,
      active_version_id: null,
      is_official: true,
      is_active: true,
      created_at: now,
      updated_at: now,
    })),
    character_versions: [],
    character_initial_approvals: [],
    media_assets: [],
    provider_configs: [
      {
        id: "p0000000-0000-4000-8000-000000000001",
        capability: "voice",
        provider_code: "deterministic_voice_contract",
        display_name: "Contrato de Voz Determinista (Sin costo)",
        model_or_profile: "v1-contract",
        priority_order: 1,
        integration_stage: "designed",
        non_secret_config: { sampleRateHz: 48000, format: "audio/wav" },
        is_active: true,
      },
    ],
    admin_profiles: [
      { id: ADMIN_PROFILE_ID, display_name: "Dirección Editorial" },
    ],
    audit_events: [],
  };
}

let idCounter = 100;
function nextUuid(prefix: string): string {
  idCounter += 1;
  return `${prefix}0000000-0000-4000-8000-${String(idCounter).padStart(12, "0")}`;
}

function createMockStudioClient(db: InMemoryStudioDb): StudioSupabaseClient {
  const getTable = (name: string): Record<string, unknown>[] => {
    const table = (db as unknown as Record<string, Record<string, unknown>[]>)[name];
    if (!table) {
      throw new Error(`Unknown table in mock studio DB: ${name}`);
    }
    return table;
  };

  function recomputeDoc06ForCharacter(characterId: string, versionId: string): boolean {
    const approvals = db.character_initial_approvals.filter(
      (a) => a.character_version_id === versionId,
    );
    const revokedIds = new Set(
      approvals
        .filter((a) => a.decision === "revoked" && a.revokes_initial_approval_id)
        .map((a) => a.revokes_initial_approval_id!),
    );
    const activeAreas = new Set(
      approvals
        .filter((a) => a.decision === "approved" && !revokedIds.has(a.id))
        .map((a) => a.review_area),
    );
    const complete = DOC06_REVIEW_AREAS.every((area) => activeAreas.has(area));

    const charRow = db.characters.find((c) => c.id === characterId);
    if (charRow) {
      if (complete) {
        charRow.initial_governance_complete = true;
      } else if (charRow.active_version_id === versionId || !charRow.active_version_id) {
        charRow.initial_governance_complete = false;
        if (charRow.active_version_id === versionId) {
          charRow.active_version_id = null;
        }
      }
      charRow.updated_at = new Date().toISOString();
    }
    return complete;
  }

  return {
    from(table: string) {
      return {
        select() {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          let orderBy: { column: string; ascending: boolean } | null = null;
          let maxRows: number | null = null;

          const run = (): Record<string, unknown>[] => {
            let rows = getTable(table).filter((row) =>
              filters.every((fn) => fn(row)),
            );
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
            if (maxRows !== null) {
              rows = rows.slice(0, maxRows);
            }
            return rows.map((row) => ({ ...row }));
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
            contains(column: string, value: unknown) {
              filters.push((row) => {
                const arr = row[column];
                if (!Array.isArray(arr) || !Array.isArray(value)) {
                  return false;
                }
                return value.every((item) => arr.includes(item));
              });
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
                  error: { code: "PGRST116", message: "No rows found" },
                });
              }
              return Promise.resolve({ data: rows[0], error: null });
            },
            then<TResult1 = unknown, TResult2 = never>(
              onfulfilled?:
                | ((value: { data: unknown[]; error: null }) => TResult1 | PromiseLike<TResult1>)
                | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve({ data: run(), error: null }).then(
                onfulfilled,
                onrejected,
              );
            },
          };

          return chain as never;
        },

        insert(values: Record<string, unknown>) {
          const now = new Date().toISOString();
          let inserted: Record<string, unknown>;

          if (table === "audit_events") {
            inserted = {
              id: db.audit_events.length + 1,
              occurred_at: now,
              ...values,
            };
            db.audit_events.push(inserted as unknown as DbStudioAuditRow);
          } else {
            const prefix =
              table === "media_assets"
                ? "a"
                : table === "character_versions"
                  ? "b"
                  : "d";
            inserted = {
              id: nextUuid(prefix),
              created_at: now,
              updated_at: now,
              ...values,
            };
            getTable(table).push(inserted);
          }

          const chain = {
            eq() {
              return chain;
            },
            select() {
              return {
                single: () => Promise.resolve({ data: { ...inserted }, error: null }),
                maybeSingle: () =>
                  Promise.resolve({ data: { ...inserted }, error: null }),
              };
            },
            then<TResult1 = unknown, TResult2 = never>(
              onfulfilled?:
                | ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>)
                | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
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

          const applyUpdate = (): Record<string, unknown> | null => {
            const rows = getTable(table);
            const target = rows.find((row) => filters.every((fn) => fn(row)));
            if (!target) {
              return null;
            }
            Object.assign(target, values, { updated_at: new Date().toISOString() });
            return { ...target };
          };

          const chain = {
            eq(column: string, value: unknown) {
              filters.push((row) => row[column] === value);
              return chain;
            },
            select() {
              return {
                single: () => {
                  const updated = applyUpdate();
                  if (!updated) {
                    return Promise.resolve({
                      data: null,
                      error: { code: "PGRST116", message: "Not found" },
                    });
                  }
                  return Promise.resolve({ data: updated, error: null });
                },
                maybeSingle: () =>
                  Promise.resolve({ data: applyUpdate(), error: null }),
              };
            },
            then<TResult1 = unknown, TResult2 = never>(
              onfulfilled?:
                | ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>)
                | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve({ data: applyUpdate(), error: null }).then(
                onfulfilled,
                onrejected,
              );
            },
          };

          return chain as never;
        },
      };
    },

    rpc(fn: string, params: Record<string, unknown> = {}) {
      if (fn === "record_character_initial_approval") {
        const characterId = String(params.p_character_id);
        const versionId = String(params.p_character_version_id);
        const reviewArea = String(params.p_review_area) as Doc06ReviewArea;
        const decision = String(params.p_decision) as "approved" | "rejected";
        const reviewerName = (params.p_reviewer_name as string | null) ?? null;
        const notes = (params.p_notes as string | null) ?? null;

        const version = db.character_versions.find(
          (v) => v.id === versionId && v.character_id === characterId,
        );
        if (!version) {
          return Promise.resolve({
            data: null,
            error: {
              code: "23503",
              message: "character_version_id does not belong to character_id",
            },
          });
        }

        // Replica bloqueo H-01: no dos aprobaciones vigentes para (version_id, review_area)
        if (decision === "approved") {
          const revokedIds = new Set(
            db.character_initial_approvals
              .filter((a) => a.decision === "revoked" && a.revokes_initial_approval_id)
              .map((a) => a.revokes_initial_approval_id!),
          );
          const alreadyActive = db.character_initial_approvals.some(
            (a) =>
              a.character_version_id === versionId &&
              a.review_area === reviewArea &&
              a.decision === "approved" &&
              !revokedIds.has(a.id),
          );
          if (alreadyActive) {
            return Promise.resolve({
              data: null,
              error: {
                code: "23505",
                message: `Ya existe una aprobación DOC-06 vigente para ${reviewArea} en esta versión.`,
              },
            });
          }
        }

        const row: DbCharacterInitialApprovalRow = {
          id: nextUuid("e"),
          character_id: characterId,
          character_version_id: versionId,
          review_area: reviewArea,
          decision,
          revokes_initial_approval_id: null,
          reviewer_name: reviewerName,
          decided_by: ADMIN_PROFILE_ID,
          decided_at: new Date().toISOString(),
          notes,
        };
        db.character_initial_approvals.push(row);
        recomputeDoc06ForCharacter(characterId, versionId);
        return Promise.resolve({ data: { ...row }, error: null });
      }

      if (fn === "revoke_character_initial_approval") {
        const targetId = String(params.p_initial_approval_id);
        const notes = (params.p_notes as string | null) ?? null;

        const target = db.character_initial_approvals.find((a) => a.id === targetId);
        if (!target || target.decision !== "approved") {
          return Promise.resolve({
            data: null,
            error: { code: "23514", message: "Solo se puede revocar una aprobación DOC-06 vigente." },
          });
        }

        const alreadyRevoked = db.character_initial_approvals.some(
          (a) => a.decision === "revoked" && a.revokes_initial_approval_id === targetId,
        );
        if (alreadyRevoked) {
          return Promise.resolve({
            data: null,
            error: { code: "23505", message: "Esta aprobación DOC-06 ya fue revocada." },
          });
        }

        const revRow: DbCharacterInitialApprovalRow = {
          id: nextUuid("f"),
          character_id: target.character_id,
          character_version_id: target.character_version_id,
          review_area: target.review_area,
          decision: "revoked",
          revokes_initial_approval_id: target.id,
          reviewer_name: target.reviewer_name,
          decided_by: ADMIN_PROFILE_ID,
          decided_at: new Date().toISOString(),
          notes,
        };
        db.character_initial_approvals.push(revRow);
        recomputeDoc06ForCharacter(target.character_id, target.character_version_id);
        return Promise.resolve({ data: { ...revRow }, error: null });
      }

      return Promise.resolve({
        data: null,
        error: { code: "42883", message: `RPC no implementada en mock: ${fn}` },
      });
    },
  };
}

describe("US-015 / US-016 / US-017 — Estudio de personajes, activos y voces", () => {
  let db: InMemoryStudioDb;
  let client: StudioSupabaseClient;
  let storageAdapter: LocalDeterministicStorageAdapter;

  beforeEach(() => {
    vi.clearAllMocks();
    headersMock.mockResolvedValue(new Headers());
    db = createStudioDbState();
    client = createMockStudioClient(db);
    storageAdapter = new LocalDeterministicStorageAdapter();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authenticated",
      session: ACTIVE_SESSION,
    });
    createSupabaseServerClientMock.mockResolvedValue(client);
  });

  describe("US-015 — Catálogo oficial de 8 personajes y gobierno DOC-06", () => {
    it("mantiene paridad exacta entre la semilla oficial en 0004_characters_and_doc06_governance.sql y las pruebas (INT-05)", () => {
      const migration0004 = readFileSync(
        path.join(process.cwd(), "supabase/migrations/0004_characters_and_doc06_governance.sql"),
        "utf8",
      );
      for (const seed of OFFICIAL_CHARACTER_SEEDS) {
        expect(migration0004).toContain(`('${seed.code}', '${seed.name}'`);
      }
    });

    it("expone exactamente los 8 personajes oficiales CAT-01..CAT-08 e invariantes de Gatalina Ríos", async () => {
      const snapshot = await getCharacterStudioSnapshot(client, { storageAdapter });

      expect(snapshot.status).toBe("ready");
      expect(snapshot.summary.totalOfficial).toBe(8);
      expect(snapshot.characters.map((c) => c.code)).toEqual([...OFFICIAL_CHARACTER_CODES]);
      expect(snapshot.summary.governanceCompleteCount).toBe(0);
      expect(snapshot.summary.productionReadyCount).toBe(0);

      for (const character of snapshot.characters) {
        const check = validateCharacterEditorialRoleInvariants({
          code: character.code,
          isOpenerCloser: character.isOpenerCloser,
          canPresentTragicNews: character.canPresentTragicNews,
        });
        expect(check.valid).toBe(true);
      }

      // Intentar asignar apertura/cierre o noticias trágicas a CAT-02 debe fallar
      expect(
        validateCharacterEditorialRoleInvariants({
          code: "CAT-02",
          isOpenerCloser: true,
          canPresentTragicNews: false,
        }).valid,
      ).toBe(false);
      expect(
        validateCharacterEditorialRoleInvariants({
          code: "CAT-02",
          isOpenerCloser: false,
          canPresentTragicNews: true,
        }).valid,
      ).toBe(false);
    });

    it("garantiza spec_sha256 canónico determinista sin depender del orden de llaves JSON", () => {
      const a = canonicalizeJsonValue({ b: 2, a: { y: 1, x: 0 } });
      const b = canonicalizeJsonValue({ a: { x: 0, y: 1 }, b: 2 });
      expect(a).toBe(b);

      const payload1 = buildCharacterVersionSpecPayload({
        characterId: OFFICIAL_CHARACTER_SEEDS[0].id,
        versionNumber: 1,
        parentVersionId: null,
        canonicalColorsHex: { primary: "#1A2B3C", accent: "#EAB308" },
        wardrobeAndTraits: { jacket: "azul marino", glasses: "dorados" },
        narrativeStyle: { register: "formal", cadence: "pausada" },
        voiceProfileSpec: VALID_VOICE_PROFILE,
        visualRefAssetId: "a0000000-0000-4000-8000-000000000001",
        voiceRefAssetId: null,
        model3dAssetId: null,
      });
      const payload2 = buildCharacterVersionSpecPayload({
        characterId: OFFICIAL_CHARACTER_SEEDS[0].id,
        versionNumber: 1,
        parentVersionId: null,
        canonicalColorsHex: { accent: "#EAB308", primary: "#1A2B3C" },
        wardrobeAndTraits: { glasses: "dorados", jacket: "azul marino" },
        narrativeStyle: { cadence: "pausada", register: "formal" },
        voiceProfileSpec: VALID_VOICE_PROFILE,
        visualRefAssetId: "a0000000-0000-4000-8000-000000000001",
        voiceRefAssetId: null,
        model3dAssetId: null,
      });
      expect(computeSha256Hex(payload1)).toBe(computeSha256Hex(payload2));
    });

    it("ciclo DOC-06 completo: crea versión awaiting_approval, rechaza con notas, aprueba 4 áreas, activa y luego revoca bloqueando producción", async () => {
      const cat01 = db.characters[0];

      // 1. Registrar referencia visual y muestra de voz
      const visualRes = await registerStudioMediaAsset(
        client,
        HUMAN_ACTOR,
        {
          assetClass: "character_master_image",
          isOriginal: true,
          parentAssetId: null,
          characterId: cat01.id,
          sectionKey: "apertura_cierre",
          manualTags: ["gatalina", "master"],
          isReusable: true,
          fileName: "gatalina-v1.png",
          mimeType: "image/png",
          contentBase64: Buffer.from("fake-png-gatalina-v1").toString("base64"),
          durationMs: null,
          technicalMetadata: { width: 2048, height: 2048 },
        },
        { storageAdapter },
      );
      expect(visualRes.ok).toBe(true);
      if (!visualRes.ok) return;

      const voiceRes = await registerStudioMediaAsset(
        client,
        HUMAN_ACTOR,
        {
          assetClass: "voice_master_sample",
          isOriginal: true,
          parentAssetId: null,
          characterId: cat01.id,
          sectionKey: "apertura_cierre",
          manualTags: ["gatalina", "voz"],
          isReusable: true,
          fileName: "gatalina-voz-v1.wav",
          mimeType: "audio/wav",
          contentBase64: Buffer.from("RIFF-fake-wav-gatalina").toString("base64"),
          durationMs: 18500,
          technicalMetadata: { sampleRateHz: 48000 },
        },
        { storageAdapter },
      );
      expect(voiceRes.ok).toBe(true);
      if (!voiceRes.ok) return;

      // 2. Crear versión v1 -> siempre nace awaiting_approval sin heredar aprobaciones
      const verRes = await createCharacterVersion(client, HUMAN_ACTOR, {
        characterId: cat01.id,
        parentVersionId: null,
        canonicalColorsHex: { primary: "#1E293B", accent: "#D97706" },
        wardrobeAndTraits: { blazer: "azul noche", pañuelo: "ámbar" },
        narrativeStyle: { tono: "sobrio y cercano" },
        voiceProfileSpec: VALID_VOICE_PROFILE,
        visualRefAssetId: visualRes.data.id,
        voiceRefAssetId: voiceRes.data.id,
        model3dAssetId: null,
        changeReason: "Versión inicial canónica de Gatalina Ríos",
      });
      expect(verRes.ok).toBe(true);
      if (!verRes.ok) return;
      expect(verRes.data.version_number).toBe(1);
      expect(verRes.data.approval_gate).toBe("awaiting_approval");
      expect(verRes.data.approval_id).toBeNull();

      // 3. No se puede activar sin las 4 áreas DOC-06
      const earlyActivate = await activateCharacterVersion(client, HUMAN_ACTOR, {
        characterId: cat01.id,
        characterVersionId: verRes.data.id,
      });
      expect(earlyActivate.ok).toBe(false);
      if (!earlyActivate.ok) {
        expect(earlyActivate.code).toBe("DOC06_INCOMPLETE");
      }

      // 4. Rechazo sin notas debe fallar validación
      const badReject = await executeDoc06Decision(client, HUMAN_ACTOR, {
        characterId: cat01.id,
        characterVersionId: verRes.data.id,
        reviewArea: "produccion_visual",
        decision: "rejected",
        reviewerName: "Dirección de Arte",
        notes: null,
      });
      expect(badReject.ok).toBe(false);

      // 5. Rechazo con notas se guarda en historial append-only y permite re-aprobación posterior
      const rejectRes = await executeDoc06Decision(client, HUMAN_ACTOR, {
        characterId: cat01.id,
        characterVersionId: verRes.data.id,
        reviewArea: "produccion_visual",
        decision: "rejected",
        reviewerName: "Dirección de Arte",
        notes: "Ajustar contraste del pañuelo antes de aprobar.",
      });
      expect(rejectRes.ok).toBe(true);

      // 6. Aprobar las 4 áreas DOC-06 obligatorias
      const approvalIds: Partial<Record<Doc06ReviewArea, string>> = {};
      for (const area of DOC06_REVIEW_AREAS) {
        const res = await executeDoc06Decision(client, HUMAN_ACTOR, {
          characterId: cat01.id,
          characterVersionId: verRes.data.id,
          reviewArea: area,
          decision: "approved",
          reviewerName: "Comité Editorial",
          notes: `Aprobación formal del área ${area}.`,
        });
        expect(res.ok).toBe(true);
        if (res.ok) {
          approvalIds[area] = res.data.id;
        }
      }

      // 7. Aprobación duplicada vigente en misma área debe rechazarse (H-01)
      const dupRes = await executeDoc06Decision(client, HUMAN_ACTOR, {
        characterId: cat01.id,
        characterVersionId: verRes.data.id,
        reviewArea: "legal",
        decision: "approved",
        reviewerName: "Comité Legal",
        notes: "Intento duplicado",
      });
      expect(dupRes.ok).toBe(false);
      if (!dupRes.ok) {
        expect(dupRes.statusCode).toBe(409);
      }

      // 8. Activar versión v1 ahora sí procede (4/4 DOC-06 completas)
      const actRes = await activateCharacterVersion(client, HUMAN_ACTOR, {
        characterId: cat01.id,
        characterVersionId: verRes.data.id,
      });
      expect(actRes.ok).toBe(true);
      if (actRes.ok) {
        expect(actRes.data.active_version_id).toBe(verRes.data.id);
        expect(actRes.data.initial_governance_complete).toBe(true);
      }

      const detailBeforeRevoke = await getCharacterDetailByCode(client, "CAT-01", {
        storageAdapter,
      });
      expect(detailBeforeRevoke.character?.productionReady).toBe(true);
      expect(detailBeforeRevoke.character?.activeVersion?.doc06.approvedCount).toBe(4);
      // El rechazo previo sigue preservado en el historial inmutable (5 entradas: 1 rejected + 4 approved)
      expect(detailBeforeRevoke.character?.activeVersion?.doc06.history.length).toBe(5);

      // 9. Revocar una aprobación DOC-06 invalida gobernanza y limpia active_version_id (H-03)
      const revokeRes = await executeDoc06Revocation(client, HUMAN_ACTOR, {
        initialApprovalId: approvalIds.legal!,
        notes: "Se detectó pendiente documental de licencia de accesorio.",
      });
      expect(revokeRes.ok).toBe(true);

      const detailAfterRevoke = await getCharacterDetailByCode(client, "CAT-01", {
        storageAdapter,
      });
      expect(detailAfterRevoke.character?.initialGovernanceComplete).toBe(false);
      expect(detailAfterRevoke.character?.activeVersionId).toBeNull();
      expect(detailAfterRevoke.character?.productionReady).toBe(false);
      expect(detailAfterRevoke.character?.latestVersion?.doc06.approvedCount).toBe(3);
      expect(detailAfterRevoke.character?.latestVersion?.doc06.missingAreas).toEqual([
        "legal",
      ]);

      // 10. Revocar nuevamente la misma aprobación debe fallar (409)
      const secondRevoke = await executeDoc06Revocation(client, HUMAN_ACTOR, {
        initialApprovalId: approvalIds.legal!,
        notes: "Intento de doble revocación",
      });
      expect(secondRevoke.ok).toBe(false);
      if (!secondRevoke.ok) {
        expect(secondRevoke.statusCode).toBe(409);
      }
    });

    it("una nueva versión v2 nunca hereda aprobaciones DOC-06 de v1", () => {
      const v1Summary = evaluateDoc06VersionStatus("ver-1", [
        ...DOC06_REVIEW_AREAS.map((area, i) => ({
          id: `app-${i}`,
          characterId: OFFICIAL_CHARACTER_SEEDS[0].id,
          characterVersionId: "ver-1",
          reviewArea: area,
          decision: "approved" as const,
          revokesInitialApprovalId: null,
          reviewerName: "Admin",
          decidedBy: ADMIN_PROFILE_ID,
          decidedByName: "Dirección Editorial",
          decidedAt: "2026-12-14T09:00:00.000Z",
          notes: "ok",
          isActive: true,
          revokedByApprovalId: null,
        })),
      ]);
      expect(v1Summary.isComplete).toBe(true);

      const v2Summary = evaluateDoc06VersionStatus("ver-2", v1Summary.history);
      expect(v2Summary.isComplete).toBe(false);
      expect(v2Summary.approvedCount).toBe(0);
      expect(v2Summary.missingAreas).toEqual([...DOC06_REVIEW_AREAS]);
    });
  });

  describe("US-016 — Referencias visuales, modelos 3D y activos originales", () => {
    it("registra imagen maestra, modelo 3D y original con SHA-256 verificado y rechaza mismatch", async () => {
      const cat02 = db.characters[1];
      const modelBytes = Buffer.from("glTF-binary-payload-v1");
      const validSha = computeSha256Hex(modelBytes);

      const badShaRes = await registerStudioMediaAsset(
        client,
        HUMAN_ACTOR,
        {
          assetClass: "character_3d_model",
          isOriginal: true,
          parentAssetId: null,
          characterId: cat02.id,
          sectionKey: "politica",
          manualTags: ["rig-3d"],
          isReusable: false,
          fileName: "bigotes.glb",
          mimeType: "model/gltf-binary",
          contentBase64: modelBytes.toString("base64"),
          durationMs: null,
          technicalMetadata: { polygons: 42000 },
          expectedSha256: "0".repeat(64),
        },
        { storageAdapter },
      );
      expect(badShaRes.ok).toBe(false);
      if (!badShaRes.ok) {
        expect(badShaRes.statusCode).toBe(409);
        expect(badShaRes.code).toBe("SHA256_MISMATCH");
      }

      const goodRes = await registerStudioMediaAsset(
        client,
        HUMAN_ACTOR,
        {
          assetClass: "character_3d_model",
          isOriginal: true,
          parentAssetId: null,
          characterId: cat02.id,
          sectionKey: "politica",
          manualTags: ["rig-3d", "canonico"],
          isReusable: false,
          fileName: "bigotes.glb",
          mimeType: "model/gltf-binary",
          contentBase64: modelBytes.toString("base64"),
          durationMs: null,
          technicalMetadata: { polygons: 42000 },
          expectedSha256: validSha,
        },
        { storageAdapter },
      );
      expect(goodRes.ok).toBe(true);
      if (!goodRes.ok) return;
      expect(goodRes.data.sha256).toBe(validSha);
      expect(goodRes.data.retentionClass).toBe("character_canonical");
      expect(goodRes.data.expiresAt).toBeNull();
      expect(goodRes.data.signedPreview?.isProductive).toBe(false);

      // Actualización permitida solo sobre section_key, manual_tags e is_reusable
      const updateRes = await updateStudioMediaAssetMetadata(
        client,
        HUMAN_ACTOR,
        goodRes.data.id,
        {
          sectionKey: "politica_nacional",
          manualTags: ["rig-3d", "aprobado-borrador"],
          isReusable: true,
        },
        { storageAdapter },
      );
      expect(updateRes.ok).toBe(true);
      if (updateRes.ok) {
        expect(updateRes.data.sectionKey).toBe("politica_nacional");
        expect(updateRes.data.manualTags).toEqual(["rig-3d", "aprobado-borrador"]);
        expect(updateRes.data.isReusable).toBe(true);
        expect(updateRes.data.sha256).toBe(validSha);
      }
      // Rechaza cruzar muestra maestra de voz o modelo 3D de CAT-02 en una versión de CAT-01 (INT-03)
      const cat01 = db.characters[0];
      const cat01Visual = await registerStudioMediaAsset(
        client,
        HUMAN_ACTOR,
        {
          assetClass: "character_master_image",
          isOriginal: true,
          parentAssetId: null,
          characterId: cat01.id,
          sectionKey: "conduccion_central",
          manualTags: ["gatalina"],
          isReusable: true,
          fileName: "gatalina-cross-check.png",
          mimeType: "image/png",
          contentBase64: Buffer.from("cat01-png-cross").toString("base64"),
          durationMs: null,
          technicalMetadata: {},
        },
        { storageAdapter },
      );
      expect(cat01Visual.ok).toBe(true);
      const cat02Voice = await registerStudioMediaAsset(
        client,
        HUMAN_ACTOR,
        {
          assetClass: "voice_master_sample",
          isOriginal: true,
          parentAssetId: null,
          characterId: cat02.id,
          sectionKey: "calle_vida_urbana",
          manualTags: ["michi-reportero"],
          isReusable: true,
          fileName: "michi-voice.wav",
          mimeType: "audio/wav",
          contentBase64: Buffer.from("cat02-wav-cross").toString("base64"),
          durationMs: 12000,
          technicalMetadata: {},
        },
        { storageAdapter },
      );
      expect(cat02Voice.ok).toBe(true);

      if (cat01Visual.ok && cat02Voice.ok) {
        const badVoiceCross = await createCharacterVersion(client, HUMAN_ACTOR, {
          characterId: cat01.id,
          parentVersionId: null,
          canonicalColorsHex: { primary: "#1E293B" },
          wardrobeAndTraits: { blazer: "marino" },
          narrativeStyle: { tono: "sobrio" },
          voiceProfileSpec: VALID_VOICE_PROFILE,
          visualRefAssetId: cat01Visual.data.id,
          voiceRefAssetId: cat02Voice.data.id,
          model3dAssetId: null,
          changeReason: "Intento de cruzar voz de otro personaje",
        });
        expect(badVoiceCross.ok).toBe(false);
        if (!badVoiceCross.ok) {
          expect(badVoiceCross.statusCode).toBe(422);
          expect(badVoiceCross.code).toBe("VOICE_ASSET_CHARACTER_MISMATCH");
        }

        const bad3dCross = await createCharacterVersion(client, HUMAN_ACTOR, {
          characterId: cat01.id,
          parentVersionId: null,
          canonicalColorsHex: { primary: "#1E293B" },
          wardrobeAndTraits: { blazer: "marino" },
          narrativeStyle: { tono: "sobrio" },
          voiceProfileSpec: VALID_VOICE_PROFILE,
          visualRefAssetId: cat01Visual.data.id,
          voiceRefAssetId: null,
          model3dAssetId: goodRes.data.id,
          changeReason: "Intento de cruzar modelo 3D de otro personaje",
        });
        expect(bad3dCross.ok).toBe(false);
        if (!bad3dCross.ok) {
          expect(bad3dCross.statusCode).toBe(422);
          expect(bad3dCross.code).toBe("MODEL3D_ASSET_CHARACTER_MISMATCH");
        }
      }
    });

    it("rechaza tipos MIME inválidos y combinaciones incoherentes de retención", () => {
      expect(
        validateAssetContract({
          assetClass: "character_master_image",
          mimeType: "application/javascript",
          byteSize: 1024,
          retentionClass: "character_canonical",
          expiresAt: null,
          durationMs: null,
        }).valid,
      ).toBe(false);

      expect(
        validateAssetContract({
          assetClass: "voice_stem",
          mimeType: "audio/wav",
          byteSize: 1024,
          retentionClass: "intermediate_90d",
          expiresAt: null,
          durationMs: 5000,
        }).valid,
      ).toBe(false);

      expect(
        validateAssetContract({
          assetClass: "character_master_image",
          mimeType: "image/png",
          byteSize: 1024,
          retentionClass: "character_canonical",
          expiresAt: "2027-01-01T00:00:00.000Z",
          durationMs: null,
        }).valid,
      ).toBe(false);
    });
  });

  describe("US-017 — Perfiles de voz, muestras maestras y contratos sin credenciales", () => {
    it("rechaza credenciales o tokens embebidos dentro de voice_profile_spec y metadatos técnicos", () => {
      expect(
        findForbiddenSecretKeys({
          providerVoiceRef: "voice-01",
          apiKey: "should-not-pass",
        }).length,
      ).toBeGreaterThan(0);

      expect(
        findForbiddenSecretKeys({
          notes: "sk-live-secret-token-value",
        }).length,
      ).toBeGreaterThan(0);

      // Patrones reforzados INT-07: AWS AKIA, Bearer inline y tokens de proveedores
      expect(
        findForbiddenSecretKeys({
          notes: "credencial AKIAIOSFODNN7EXAMPLE detectada",
        }).length,
      ).toBeGreaterThan(0);
      expect(
        findForbiddenSecretKeys({
          notes: "Authorization: Bearer super_secret_token_123456",
        }).length,
      ).toBeGreaterThan(0);
      expect(
        findForbiddenSecretKeys({
          providerVoiceRef: "xi-1234567890abcdef123456",
        }).length,
      ).toBeGreaterThan(0);

      const parsedWithJwt = voiceProfileSpecSchema.safeParse({
        ...VALID_VOICE_PROFILE,
        providerVoiceRef:
          "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      });
      expect(parsedWithJwt.success).toBe(false);

      const validParsed = voiceProfileSpecSchema.safeParse(VALID_VOICE_PROFILE);
      expect(validParsed.success).toBe(true);
    });

    it("valida límites de duración de muestras maestras de voz y planifica síntesis dry-run sin costo externo", async () => {
      expect(
        validateAssetContract({
          assetClass: "voice_master_sample",
          mimeType: "audio/wav",
          byteSize: 4096,
          retentionClass: "character_canonical",
          expiresAt: null,
          durationMs: 500, // < 1 segundo
        }).valid,
      ).toBe(false);

      const voiceAdapter = new DeterministicVoiceContractAdapter();
      const health = await voiceAdapter.checkHealth();
      expect(health.isPaidExternal).toBe(false);
      expect(health.integrationStage).toBe("designed");

      const planWithoutRef = await voiceAdapter.planSynthesis({
        characterCode: "CAT-01",
        characterVersionId: "ver-1",
        voiceRefAssetId: null,
        voiceProfile: VALID_VOICE_PROFILE,
        text: "Buenas noches, bienvenidos al Michinoticiero.",
        idempotencyKey: "synth-test-1",
      });
      expect(planWithoutRef.isSimulated).toBe(true);
      expect(planWithoutRef.estimatedDurationMs).toBeGreaterThanOrEqual(1000);
      expect(planWithoutRef.warnings.length).toBe(1);
    });
  });

  describe("APIs protegidas de Bloque 1 y fronteras de seguridad", () => {
    it("bloquea usuarios no autenticados (401), no administradores (403) y encabezados de worker/IA (403)", async () => {
      getAdminAuthContextMock.mockResolvedValueOnce({ status: "unauthenticated" });
      const res401 = await getCharactersRoute(
        new Request("http://localhost:3000/api/admin/characters"),
      );
      expect(res401.status).toBe(401);

      getAdminAuthContextMock.mockResolvedValueOnce({
        status: "forbidden",
        reason: "no_profile",
      });
      const res403 = await getCharactersRoute(
        new Request("http://localhost:3000/api/admin/characters"),
      );
      expect(res403.status).toBe(403);

      // Intento de aprobación DOC-06 desde worker automatizado debe bloquearse
      const workerReq = new Request("http://localhost:3000/api/admin/characters/CAT-01/doc06", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-worker-id": "ai-pipeline-01",
        },
        body: JSON.stringify({
          characterVersionId: "b0000000-0000-4000-8000-000000000001",
          reviewArea: "legal",
          decision: "approved",
        }),
      });
      const resWorker = await postDoc06Route(workerReq, {
        params: Promise.resolve({ code: "CAT-01" }),
      });
      expect(resWorker.status).toBe(403);
      const workerBody = (await resWorker.json()) as { code: string };
      expect(workerBody.code).toBe("WORKER_APPROVAL_FORBIDDEN");

      // Server Action también bloquea encabezados de worker/IA (INT-02)
      headersMock.mockResolvedValueOnce(new Headers({ "x-worker-id": "ai-pipeline-sa" }));
      const fd = new FormData();
      fd.set("characterId", db.characters[0].id);
      fd.set("characterVersionId", "b0000000-0000-4000-8000-000000000001");
      fd.set("reviewArea", "legal");
      fd.set("decision", "approved");
      const saResult = await recordDoc06DecisionAction(INITIAL_STUDIO_ACTION_STATE, fd);
      expect(saResult.status).toBe("forbidden");

      // Helper liviano resolveCharacterIdByCode (INT-08)
      const resolved = await resolveCharacterIdByCode(client, "cat-01");
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.data.code).toBe("CAT-01");
      }
    });

    it("ejecuta flujo HTTP end-to-end contra APIs protegidas de personajes, activos, DOC-06 y activación", async () => {
      // GET /api/admin/characters
      const listRes = await getCharactersRoute(
        new Request("http://localhost:3000/api/admin/characters"),
      );
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get("cache-control")).toBe("private, no-store");
      const listJson = (await listRes.json()) as {
        characters: Array<{ id: string; code: string }>;
        storageStatus: { isProductive: boolean; activeProvider: string };
      };
      expect(listJson.characters).toHaveLength(8);
      expect(listJson.storageStatus.isProductive).toBe(false);
      expect(listJson.storageStatus.activeProvider).toBe("local_deterministic");

      const cat01Id = listJson.characters[0].id;

      // POST /api/admin/media-assets (imagen maestra)
      const assetRes = await postMediaAssetsRoute(
        new Request("http://localhost:3000/api/admin/media-assets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            assetClass: "character_master_image",
            isOriginal: true,
            characterId: cat01Id,
            fileName: "gatalina-api.png",
            mimeType: "image/png",
            contentBase64: Buffer.from("api-png-bytes").toString("base64"),
            manualTags: ["api", "canonico"],
          }),
        }),
      );
      expect(assetRes.status).toBe(201);
      const assetJson = (await assetRes.json()) as { asset: { id: string } };

      // GET /api/admin/media-assets
      const listAssetsRes = await getMediaAssetsRoute(
        new Request("http://localhost:3000/api/admin/media-assets?assetClass=character_master_image"),
      );
      expect(listAssetsRes.status).toBe(200);

      // PATCH /api/admin/media-assets/[id]
      const patchRes = await patchMediaAssetRoute(
        new Request(`http://localhost:3000/api/admin/media-assets/${assetJson.asset.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sectionKey: "apertura_cierre",
            manualTags: ["api", "editado"],
            isReusable: true,
          }),
        }),
        { params: Promise.resolve({ id: assetJson.asset.id }) },
      );
      expect(patchRes.status).toBe(200);

      // POST /api/admin/characters/CAT-01/versions
      const verRes = await postCharacterVersionRoute(
        new Request("http://localhost:3000/api/admin/characters/CAT-01/versions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            canonicalColorsHex: { primary: "#0F172A" },
            wardrobeAndTraits: { blazer: "marino" },
            narrativeStyle: { tono: "sobrio" },
            voiceProfileSpec: VALID_VOICE_PROFILE,
            visualRefAssetId: assetJson.asset.id,
            changeReason: "Primera versión vía API protegida",
          }),
        }),
        { params: Promise.resolve({ code: "CAT-01" }) },
      );
      expect(verRes.status).toBe(201);
      const verJson = (await verRes.json()) as { version: { id: string } };

      // POST /api/admin/characters/CAT-01/doc06 (4 áreas)
      let legalApprovalId = "";
      for (const area of DOC06_REVIEW_AREAS) {
        const dRes = await postDoc06Route(
          new Request("http://localhost:3000/api/admin/characters/CAT-01/doc06", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              characterVersionId: verJson.version.id,
              reviewArea: area,
              decision: "approved",
              notes: `Aprobado ${area}`,
            }),
          }),
          { params: Promise.resolve({ code: "CAT-01" }) },
        );
        expect(dRes.status).toBe(201);
        const dJson = (await dRes.json()) as { approval: { id: string } };
        if (area === "legal") {
          legalApprovalId = dJson.approval.id;
        }
      }

      // POST /api/admin/characters/CAT-01/activate
      const actRes = await postActivateVersionRoute(
        new Request("http://localhost:3000/api/admin/characters/CAT-01/activate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ characterVersionId: verJson.version.id }),
        }),
        { params: Promise.resolve({ code: "CAT-01" }) },
      );
      expect(actRes.status).toBe(200);

      // GET /api/admin/characters/CAT-01
      const detailRes = await getCharacterDetailRoute(
        new Request("http://localhost:3000/api/admin/characters/CAT-01"),
        { params: Promise.resolve({ code: "CAT-01" }) },
      );
      expect(detailRes.status).toBe(200);
      const detailJson = (await detailRes.json()) as {
        character: { productionReady: boolean };
      };
      expect(detailJson.character.productionReady).toBe(true);

      // POST /api/admin/characters/CAT-02/doc06/revoke con aprobación de CAT-01 debe rechazarse (INT-02)
      const crossRevRes = await postDoc06RevokeRoute(
        new Request("http://localhost:3000/api/admin/characters/CAT-02/doc06/revoke", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            initialApprovalId: legalApprovalId,
            notes: "Intento de revocación cruzada bajo CAT-02.",
          }),
        }),
        { params: Promise.resolve({ code: "CAT-02" }) },
      );
      expect(crossRevRes.status).toBe(422);
      const crossRevJson = (await crossRevRes.json()) as { code: string };
      expect(crossRevJson.code).toBe("APPROVAL_CHARACTER_MISMATCH");

      // POST /api/admin/characters/CAT-01/doc06/revoke (personaje correcto)
      const revRes = await postDoc06RevokeRoute(
        new Request("http://localhost:3000/api/admin/characters/CAT-01/doc06/revoke", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            initialApprovalId: legalApprovalId,
            notes: "Revocación legal vía API para verificación.",
          }),
        }),
        { params: Promise.resolve({ code: "CAT-01" }) },
      );
      expect(revRes.status).toBe(201);
    });

    it(
      "ESLint bloquea importación de @/lib/studio/server y @/lib/storage/local-adapter en componentes cliente",
      async () => {
        const eslint = new ESLint({ cwd: process.cwd() });
        const results = await eslint.lintText(
          `import { getCharacterStudioSnapshot } from "@/lib/studio/server";
import { createMediaStorageAdapter } from "@/lib/storage/local-adapter";
export function BadComponent() {
  return String(Boolean(getCharacterStudioSnapshot) && Boolean(createMediaStorageAdapter));
}
`,
          { filePath: path.join(process.cwd(), "src/components/studio/BadComponent.tsx") },
        );

        const ruleErrors = results[0].messages.filter(
          (m) => m.ruleId === "no-restricted-imports" && m.severity === 2,
        );
        expect(ruleErrors.length).toBeGreaterThanOrEqual(2);
      },
      60_000,
    );

    it("ningún archivo del Bloque 1 usa createSupabaseAdminClient, SUPABASE_SERVICE_ROLE_KEY ni localStorage", () => {
      const roots = [
        "src/lib/studio",
        "src/lib/storage",
        "src/lib/providers",
        "src/components/studio",
        "src/app/admin/personajes",
        "src/app/admin/activos",
        "src/app/api/admin/characters",
        "src/app/api/admin/media-assets",
      ];

      const collectFiles = (dir: string): string[] => {
        const abs = path.join(process.cwd(), dir);
        const entries = readdirSync(abs, { withFileTypes: true });
        const files: string[] = [];
        for (const entry of entries) {
          const rel = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            files.push(...collectFiles(rel));
          } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
            files.push(rel);
          }
        }
        return files;
      };

      const files = roots.flatMap((r) => collectFiles(r));
      expect(files.length).toBeGreaterThan(15);

      for (const relPath of files) {
        const content = readFileSync(path.join(process.cwd(), relPath), "utf8");
        expect(content.includes("createSupabaseAdminClient")).toBe(false);
        expect(content.includes("localStorage")).toBe(false);
        expect(content.includes("SUPABASE_SERVICE_ROLE_KEY")).toBe(false);
      }
    });
  });
});
