import { describe, expect, it, vi } from "vitest";
import {
  diffScriptVersions,
  formatGateLabel,
  formatSecondsAsMmSs,
  getDefaultEditionCode,
  getDefaultTargetPublishAt,
  getGateBadgeClass,
  getMissingOfficialCharacters,
  reorderIdsByDirection,
} from "@/lib/scripts/ui-helpers";
import type {
  OfficialCharacterCode,
  ScriptVersionRecord,
} from "@/lib/scripts/types";

vi.mock("server-only", () => ({}));

import {
  generateDeterministicDraftForEdition,
  getEditionWorkspaceCatalogs,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";

const ED_ID = "11111111-1111-4111-8111-111111111111";
const SEG_1 = "22222222-2222-4222-8222-222222222221";
const SEG_2 = "22222222-2222-4222-8222-222222222222";
const CHAR_V1 = "33333333-3333-4333-8333-333333333331";
const NEWS_1 = "44444444-4444-4444-8444-444444444441";
const DOSSIER_1 = "55555555-5555-4555-8555-555555555551";
const SRC_1 = "66666666-6666-4666-8666-666666666661";
const CLAIM_1 = "77777777-7777-4777-8777-777777777771";
const EVID_1 = "88888888-8888-4888-8888-888888888881";

function makeScriptVersion(
  versionNumber: number,
  overrides?: {
    headline?: string;
    blockText?: string;
    durationSec?: number;
    rundownFp?: string;
    sha?: string;
  },
): ScriptVersionRecord {
  const sha = overrides?.sha ?? String(versionNumber).repeat(64);
  const rundownFp = overrides?.rundownFp ?? "a".repeat(64);
  return {
    id: `99999999-9999-4999-8999-99999999999${versionNumber}`,
    editionId: ED_ID,
    versionNumber,
    parentVersionId: null,
    contentSha256: sha,
    lifecycleStatus: versionNumber === 1 ? "superseded" : "awaiting_approval",
    approvalGate: "awaiting_approval",
    approvalId: null,
    createdBy: null,
    createdAt: "2026-12-15T08:00:00Z",
    scriptBody: {
      schemaVersion: "script-body-v1",
      editionId: ED_ID,
      editionCode: "MN-2026-12-15",
      editionType: "daily_regular",
      targetDurationSec: 900,
      rundownFingerprintSha256: rundownFp,
      editorialStateFingerprintSha256: "b".repeat(64),
      generatedMode: "deterministic_assisted",
      changeReason: `v${versionNumber}`,
      segments: [
        {
          rundownSegmentId: SEG_1,
          position: 1,
          slotRole: "opening",
          sectionKey: "conduccion_central",
          coverageSectionKey: null,
          coverageMode: "institutional",
          characterCode: "CAT-01",
          characterVersionId: CHAR_V1,
          cameoCharacterVersionId: null,
          assignmentOverrideReason: null,
          sceneryItemId: null,
          sceneryVersionId: null,
          timing: {
            startSec: 0,
            endSec: overrides?.durationSec ?? 60,
            segmentAudiovisualDurationSec: overrides?.durationSec ?? 60,
            estimatedSpeechDurationSec: 12,
            visualBufferSec: (overrides?.durationSec ?? 60) - 12,
          },
          editorialRefs: {
            newsItemId: null,
            dossierId: null,
            dossierVersionId: null,
            dossierVersionNumber: null,
            dossierVersionSha256: null,
            verificationReportId: null,
            verificationStatus: null,
            evaluationId: null,
            coverageProposalId: null,
            pendingUpdateProposalIds: [],
            isTragic: false,
          },
          headline: overrides?.headline ?? "Apertura",
          toneDirective: "informative",
          forbiddenHumor: false,
          blocks: [
            {
              blockId: "seg-1-b1",
              order: 1,
              speakerCharacterCode: "CAT-01",
              blockKind: "transition",
              text: overrides?.blockText ?? "Bienvenidos a El Michinoticiero.",
              attribution: null,
              verificationCaveat: null,
              statementBasis: null,
              claimIds: [],
              sourceIds: [],
              evidenceIds: [],
              estimatedSpeechSec: 5,
            },
          ],
          sources: [],
          evidences: [],
          productionNotes: {
            lowerThirdText: "Gatalina Ríos · conduccion_central",
            cameraFramingHint: "Plano medio estudio",
            visualCues: ["Cortinilla de entrada"],
          },
        },
      ],
    },
  };
}

describe("US-020 UI helpers", () => {
  it("formatea segundos a MM:SS con recorte seguro en cero", () => {
    expect(formatSecondsAsMmSs(0)).toBe("00:00");
    expect(formatSecondsAsMmSs(65)).toBe("01:05");
    expect(formatSecondsAsMmSs(900)).toBe("15:00");
    expect(formatSecondsAsMmSs(-25)).toBe("00:00");
  });

  it("reordena arreglos de IDs hacia arriba y abajo sin mutar el original", () => {
    const original = ["a", "b", "c"];
    expect(reorderIdsByDirection(original, 1, "up")).toEqual(["b", "a", "c"]);
    expect(reorderIdsByDirection(original, 1, "down")).toEqual(["a", "c", "b"]);
    expect(reorderIdsByDirection(original, 0, "up")).toEqual(["a", "b", "c"]);
    expect(reorderIdsByDirection(original, 2, "down")).toEqual(["a", "b", "c"]);
    expect(original).toEqual(["a", "b", "c"]);
  });

  it("detecta diferencias entre versiones inmutables de guion", () => {
    const v1 = makeScriptVersion(1);
    const v2 = makeScriptVersion(2, {
      headline: "Apertura actualizada",
      blockText: "Bienvenidos a la emisión especial verificada.",
      durationSec: 75,
      rundownFp: "c".repeat(64),
    });

    const diff = diffScriptVersions(v1, v2);
    expect(diff.fromVersionNumber).toBe(1);
    expect(diff.toVersionNumber).toBe(2);
    expect(diff.rundownFingerprintChanged).toBe(true);
    expect(diff.contentShaChanged).toBe(true);
    expect(diff.segments).toHaveLength(1);
    expect(diff.segments[0].status).toBe("modified");
    expect(diff.segments[0].changes).toEqual(
      expect.arrayContaining([
        "Titular actualizado",
        "Duración: 60s → 75s",
        "1 bloque editado",
      ]),
    );
  });

  it("calcula personajes faltantes y valores por defecto de edición", () => {
    const required: OfficialCharacterCode[] = ["CAT-01", "CAT-02", "CAT-03"];
    expect(getMissingOfficialCharacters(["CAT-01", "CAT-03"], required)).toEqual([
      "CAT-02",
    ]);
    expect(getDefaultEditionCode("2026-12-16")).toBe("MN-2026-12-16");
    expect(getDefaultTargetPublishAt("2026-12-16")).toBe(
      "2026-12-16T08:00:00-06:00",
    );
    expect(formatGateLabel("approved")).toBe("Aprobada");
    expect(getGateBadgeClass("approved")).toContain("emerald");
  });
});

function createChainableMock(resolvedValue: { data: unknown; error: null }) {
  const chain: Record<string, unknown> = {};
  const methods = ["select", "eq", "neq", "in", "order", "limit", "maybeSingle"];
  for (const m of methods) {
    chain[m] = () => chain;
  }
  chain.then = (onFulfilled: (v: unknown) => unknown) =>
    Promise.resolve(resolvedValue).then(onFulfilled);
  return chain;
}

describe("US-020 server helpers para UI (catálogos y borrador determinista)", () => {
  it("carga catálogos de personajes DOC-06, noticias elegibles y propuestas US-013", async () => {
    const tableResponses: Record<string, unknown> = {
      characters: [
        {
          id: "c1",
          code: "CAT-01",
          name: "Gatalina Ríos",
          section_key: "conduccion_central",
          is_opener_closer: true,
          can_present_tragic_news: true,
          initial_governance_complete: true,
          active_version_id: CHAR_V1,
        },
      ],
      character_versions: [
        {
          id: CHAR_V1,
          character_id: "c1",
          version_number: 1,
          approval_gate: "approved",
        },
      ],
      news_items: [
        {
          id: NEWS_1,
          title: "Anuncio oficial verificado",
          summary: "Resumen editorial",
          region_scope: "nacional",
          suggested_section_key: "nacional",
          is_tragic: false,
          selection_gate: "approved",
          lifecycle_status: "selected",
        },
      ],
      editorial_dossiers: [
        {
          id: DOSSIER_1,
          dossier_code: "EXP-2026-001",
          news_item_id: NEWS_1,
          editorial_status: "ready_for_script",
        },
      ],
      dossier_verification_reports: [
        {
          news_item_id: NEWS_1,
          verification_status: "verificado",
          created_at: "2026-12-15T06:00:00Z",
        },
      ],
      rundown_coverage_proposals: [
        {
          id: "prop-1",
          section_key: "queretaro",
          coverage_reason: "Sin notas suficientes",
          duration_reduction_proposal: null,
          approval_gate: "approved",
          created_at: "2026-12-15T05:00:00Z",
        },
      ],
    };

    const mockSupabase = {
      from: (table: string) =>
        createChainableMock({
          data: tableResponses[table] ?? [],
          error: null,
        }),
    } as unknown as ScriptsSupabaseClient;

    const res = await getEditionWorkspaceCatalogs(mockSupabase);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.characters).toHaveLength(1);
    expect(res.data.characters[0].versions[0].isActiveVersion).toBe(true);
    expect(res.data.eligibleNews[0].dossierCode).toBe("EXP-2026-001");
    expect(res.data.eligibleNews[0].verificationStatus).toBe("verificado");
    expect(res.data.approvedCoverageProposals).toHaveLength(1);
  });

  it("rechaza generar borrador determinista si la escaleta está vacía (422 RUNDOWN_EMPTY)", async () => {
    const mockSupabase = {
      from: (table: string) => {
        if (table === "editions") {
          return createChainableMock({
            data: {
              id: ED_ID,
              code: "MN-2026-12-15",
              title: "Emisión vacía",
              edition_type: "daily_regular",
              broadcast_date: "2026-12-15",
              target_publish_at: "2026-12-15T08:00:00-06:00",
              target_duration_sec: 900,
              approved_character_codes: null,
              proposal_gate: "not_required",
              proposal_approval_id: null,
              rundown_gate: "awaiting_approval",
              rundown_approval_id: null,
              status: "in_preparation",
              created_by: "admin-1",
              created_at: "2026-12-15T06:00:00Z",
              updated_at: "2026-12-15T06:00:00Z",
            },
            error: null,
          });
        }
        return createChainableMock({ data: [], error: null });
      },
    } as unknown as ScriptsSupabaseClient;

    const res = await generateDeterministicDraftForEdition(
      mockSupabase,
      "MN-2026-12-15",
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.statusCode).toBe(422);
    expect(res.code).toBe("RUNDOWN_EMPTY");
  });

  it("hidrata fuentes (excerpt), afirmaciones y evidencias al generar borrador determinista (cost_usd = 0)", async () => {
    const mockSupabase = {
      from: (table: string) => {
        if (table === "editions") {
          return createChainableMock({
            data: {
              id: ED_ID,
              code: "MN-2026-12-15",
              title: "Emisión regular",
              edition_type: "daily_regular",
              broadcast_date: "2026-12-15",
              target_publish_at: "2026-12-15T08:00:00-06:00",
              target_duration_sec: 900,
              approved_character_codes: null,
              proposal_gate: "not_required",
              proposal_approval_id: null,
              rundown_gate: "awaiting_approval",
              rundown_approval_id: null,
              status: "in_preparation",
              created_by: "admin-1",
              created_at: "2026-12-15T06:00:00Z",
              updated_at: "2026-12-15T06:00:00Z",
            },
            error: null,
          });
        }
        if (table === "rundown_segments") {
          return createChainableMock({
            data: [
              {
                id: SEG_1,
                edition_id: ED_ID,
                position: 1,
                slot_role: "opening",
                section_key: "conduccion_central",
                coverage_section_key: null,
                coverage_mode: "institutional",
                news_item_id: null,
                character_version_id: CHAR_V1,
                cameo_character_version_id: null,
                target_duration_sec: 60,
                editorial_notes: null,
                created_at: "2026-12-15T06:00:00Z",
                updated_at: "2026-12-15T06:00:00Z",
              },
              {
                id: SEG_2,
                edition_id: ED_ID,
                position: 2,
                slot_role: "section",
                section_key: "conduccion_central",
                coverage_section_key: "nacional",
                coverage_mode: "news",
                news_item_id: NEWS_1,
                character_version_id: CHAR_V1,
                cameo_character_version_id: null,
                target_duration_sec: 120,
                editorial_notes: null,
                created_at: "2026-12-15T06:00:00Z",
                updated_at: "2026-12-15T06:00:00Z",
              },
            ],
            error: null,
          });
        }
        if (table === "script_versions") {
          return createChainableMock({ data: [], error: null });
        }
        if (table === "news_items") {
          return createChainableMock({
            data: [
              {
                id: NEWS_1,
                title: "Aprobación de plan hídrico nacional",
                summary: "Resumen verificado",
              },
            ],
            error: null,
          });
        }
        if (table === "editorial_dossier_sources") {
          return createChainableMock({
            data: [
              {
                id: SRC_1,
                dossier_id: DOSSIER_1,
                news_item_id: NEWS_1,
                source_name: "Boletín Oficial",
                source_url: "https://ejemplo.gob.mx/boletin",
                consulted_at: "2026-12-15T05:30:00Z",
                excerpt: "Extracto literal exacto de base de datos.",
                reliability_tier: "high",
              },
            ],
            error: null,
          });
        }
        if (table === "editorial_dossier_claims") {
          return createChainableMock({
            data: [
              {
                id: CLAIM_1,
                dossier_id: DOSSIER_1,
                news_item_id: NEWS_1,
                claim_text: "Se aprobó el plan hídrico con inversión pública.",
                classification: "fact",
                attribution: null,
                verification_status: "supported",
              },
            ],
            error: null,
          });
        }
        if (table === "editorial_dossier_evidences") {
          return createChainableMock({
            data: [
              {
                id: EVID_1,
                dossier_id: DOSSIER_1,
                news_item_id: NEWS_1,
                source_id: SRC_1,
                claim_id: CLAIM_1,
                evidence_type: "official_release",
                excerpt_or_data: "Acuerdo firmado #123.",
                review_status: "supports",
                media_asset_id: null,
              },
            ],
            error: null,
          });
        }
        return createChainableMock({ data: [], error: null });
      },
      rpc: () =>
        Promise.resolve({
          data: {
            edition: null,
            segments: [
              {
                id: SEG_1,
                position: 1,
                slot_role: "opening",
                section_key: "conduccion_central",
                coverage_section_key: null,
                coverage_mode: "institutional",
                target_duration_sec: 60,
                news_item_id: null,
                character_id: "c1",
                character_code: "CAT-01",
                character_version_id: CHAR_V1,
                character_version_number: 1,
                character_spec_sha256: "a".repeat(64),
                character_visual_ref_asset_id: "asset-1",
                character_voice_ref_asset_id: null,
                character_model_3d_asset_id: null,
                character_voice_profile_spec: {},
                cameo_character_version_id: null,
                news_is_tragic: null,
                news_lifecycle_status: null,
                news_selection_gate: null,
                dossier_id: null,
                dossier_code: null,
                dossier_editorial_status: null,
                dossier_current_version_number: null,
                dossier_current_version_sha256: null,
              },
              {
                id: SEG_2,
                position: 2,
                slot_role: "section",
                section_key: "conduccion_central",
                coverage_section_key: "nacional",
                coverage_mode: "news",
                target_duration_sec: 120,
                news_item_id: NEWS_1,
                character_id: "c1",
                character_code: "CAT-01",
                character_version_id: CHAR_V1,
                character_version_number: 1,
                character_spec_sha256: "a".repeat(64),
                character_visual_ref_asset_id: "asset-1",
                character_voice_ref_asset_id: null,
                character_model_3d_asset_id: null,
                character_voice_profile_spec: {},
                cameo_character_version_id: null,
                news_is_tragic: false,
                news_lifecycle_status: "selected",
                news_selection_gate: "approved",
                dossier_id: DOSSIER_1,
                dossier_code: "EXP-2026-001",
                dossier_editorial_status: "ready_for_script",
                dossier_current_version_number: 2,
                dossier_current_version_sha256: "d".repeat(64),
              },
            ],
            latestScriptVersion: null,
            approvals: [],
            characterDoc06: [
              {
                character_version_id: CHAR_V1,
                character_code: "CAT-01",
                is_active: true,
                initial_governance_complete: true,
                approval_gate: "approved",
                active_doc06_areas_count: 4,
              },
            ],
            newsSelectionApprovals: [],
            dossierSources: [],
            verificationReports: [
              {
                id: "verif-1",
                dossier_id: DOSSIER_1,
                news_item_id: NEWS_1,
                verification_status: "verificado",
              },
            ],
            pendingCriticalUpdates: [],
            openCorrections: [],
            sceneryVersions: [],
          },
          error: null,
        }),
    } as unknown as ScriptsSupabaseClient;

    const res = await generateDeterministicDraftForEdition(
      mockSupabase,
      "MN-2026-12-15",
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.costUsd).toBe(0);
    expect(res.data.scriptBody.segments).toHaveLength(2);
    const newsSeg = res.data.scriptBody.segments[1];
    expect(newsSeg.sources[0].excerpt).toBe(
      "Extracto literal exacto de base de datos.",
    );
    expect(newsSeg.blocks[0].blockKind).toBe("fact");
    expect(newsSeg.blocks[0].evidenceIds).toEqual([EVID_1]);
  });
});
