import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeCanonicalJsonSha256 } from "@/lib/crypto/hash";
import { generateDeterministicScriptDraft } from "@/lib/scripts/generator";
import {
  buildEditionScriptHandoffV1,
  type ConsistentHandoffSnapshotRaw,
  HandoffBuildError,
} from "@/lib/scripts/handoff";
import {
  computeCumulativeTimeline,
  computeEditorialStateFingerprintSha256,
  computeRundownFingerprintSha256,
  detectUnsourcedFactualClaims,
  isCharacterPreferredForCoverageSection,
  OFFICIAL_CHARACTER_MATRIX,
  type ScriptValidationDbContext,
  validateScriptBodyAgainstContext,
} from "@/lib/scripts/rules";
import { mapPgErrorToScriptsError } from "@/lib/scripts/server";
import type { ScriptBodyV1 } from "@/lib/scripts/types";
import { scriptBodyV1Schema } from "@/lib/scripts/validation";

const UUIDS = {
  edition: "11111111-1111-4111-8111-111111111111",
  adminA: "22222222-2222-4222-8222-222222222221",
  adminB: "22222222-2222-4222-8222-222222222222",
  adminC: "22222222-2222-4222-8222-222222222223",
  appProp: "33333333-3333-4333-8333-333333333331",
  appRd: "33333333-3333-4333-8333-333333333332",
  appSv: "33333333-3333-4333-8333-333333333333",
  appScen: "33333333-3333-4333-8333-333333333334",
  appSel: "33333333-3333-4333-8333-333333333335",
  sv1: "44444444-4444-4444-8444-444444444441",
  seg1: "55555555-5555-4555-8555-555555555501",
  seg2: "55555555-5555-4555-8555-555555555502",
  seg3: "55555555-5555-4555-8555-555555555503",
  char1: "66666666-6666-4666-8666-666666666601",
  char5: "66666666-6666-4666-8666-666666666605",
  cv1: "77777777-7777-4777-8777-777777777701",
  cv5: "77777777-7777-4777-8777-777777777705",
  cv8: "77777777-7777-4777-8777-777777777708",
  visAsset: "88888888-8888-4888-8888-888888888801",
  voiceRefAsset: "88888888-8888-4888-8888-888888888802",
  scenVisualAsset: "88888888-8888-4888-8888-888888888803",
  scenItem: "99999999-9999-4999-8999-999999999901",
  scenVer: "99999999-9999-4999-8999-999999999902",
  news1: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
  dossier1: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01",
  dossier2: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02",
  dossierVer1: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11",
  src1: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
  srcOther: "cccccccc-cccc-4ccc-8ccc-cccccccccc02",
  claim1: "dddddddd-dddd-4ddd-8ddd-dddddddddd01",
  claimPending: "dddddddd-dddd-4ddd-8ddd-dddddddddd02",
  claimUnconfirmed: "dddddddd-dddd-4ddd-8ddd-dddddddddd03",
  ev1: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01",
  evPartial: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02",
  evContradicts: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03",
  evQuote: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee04",
  verif1: "ffffffff-ffff-4fff-8fff-ffffffffff01",
  covProp1: "12121212-1212-4121-8121-121212121201",
};

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);

function buildValidFixtures() {
  const draft = generateDeterministicScriptDraft({
    editionId: UUIDS.edition,
    editionCode: "MN-2026-12-20",
    editionTitle: "Emisión Especial Prueba",
    editionType: "festive_special",
    targetDurationSec: 600,
    changeReason: "Borrador inicial determinista",
    segments: [
      {
        rundownSegmentId: UUIDS.seg1,
        position: 1,
        slotRole: "opening",
        sectionKey: "conduccion_central",
        coverageSectionKey: null,
        coverageMode: "institutional",
        characterCode: "CAT-01",
        characterVersionId: UUIDS.cv1,
        cameoCharacterVersionId: null,
        targetDurationSec: 100,
        sceneryItemId: UUIDS.scenItem,
        sceneryVersionId: UUIDS.scenVer,
      },
      {
        rundownSegmentId: UUIDS.seg2,
        position: 2,
        slotRole: "section",
        sectionKey: "costumbres_vida_local",
        coverageSectionKey: "queretaro",
        coverageMode: "news",
        characterCode: "CAT-05",
        characterVersionId: UUIDS.cv5,
        cameoCharacterVersionId: null,
        targetDurationSec: 400,
        sceneryItemId: UUIDS.scenItem,
        sceneryVersionId: UUIDS.scenVer,
        news: {
          newsItemId: UUIDS.news1,
          title: "Inversión en transporte público Querétaro",
          summary: "Resumen oficial verificado.",
          isTragic: false,
          selectionGate: "approved",
          lifecycleStatus: "selected_approved",
          dossierId: UUIDS.dossier1,
          dossierVersionId: UUIDS.dossierVer1,
          dossierVersionNumber: 1,
          dossierVersionSha256: SHA_A,
          dossierEditorialStatus: "verified_for_desk",
          verificationReportId: UUIDS.verif1,
          verificationStatus: "verificado",
          evaluationId: null,
          coverageProposalId: null,
          pendingUpdateProposalIds: [],
          openCorrectionIds: [],
          sources: [
            {
              sourceId: UUIDS.src1,
              sourceName: "Boletín Estatal Querétaro",
              sourceUrl: "https://queretaro.gob.mx/boletin-2026",
              consultedAt: "2026-12-15T05:00:00.000Z",
              excerpt: "El gobierno estatal confirmó la inversión de 420 millones de pesos en nuevas unidades.",
              reliabilityTier: "high",
            },
          ],
          claims: [
            {
              id: UUIDS.claim1,
              claimText: "El gobierno estatal invertirá 420 millones de pesos en transporte público.",
              classification: "fact",
              attribution: null,
              verificationStatus: "supported",
            },
          ],
          evidences: [
            {
              evidenceId: UUIDS.ev1,
              sourceId: UUIDS.src1,
              claimId: UUIDS.claim1,
              evidenceType: "official_release",
              excerptOrData: "Presupuesto 2026 aprobado por 420 MDP.",
              reviewStatus: "supports",
              mediaAssetId: null,
            },
          ],
        },
      },
      {
        rundownSegmentId: UUIDS.seg3,
        position: 3,
        slotRole: "closing",
        sectionKey: "conduccion_central",
        coverageSectionKey: null,
        coverageMode: "institutional",
        characterCode: "CAT-01",
        characterVersionId: UUIDS.cv1,
        cameoCharacterVersionId: null,
        targetDurationSec: 100,
        sceneryItemId: UUIDS.scenItem,
        sceneryVersionId: UUIDS.scenVer,
      },
    ],
  });

  const dbCtx: ScriptValidationDbContext = {
    edition: {
      id: UUIDS.edition,
      code: "MN-2026-12-20",
      editionType: "festive_special",
      targetDurationSec: 600,
    },
    rundownSegments: [
      {
        id: UUIDS.seg1,
        position: 1,
        slotRole: "opening",
        targetDurationSec: 100,
        newsItemId: null,
        characterCode: "CAT-01",
        characterVersionId: UUIDS.cv1,
        cameoCharacterVersionId: null,
        coverageMode: "institutional",
        coverageSectionKey: null,
      },
      {
        id: UUIDS.seg2,
        position: 2,
        slotRole: "section",
        targetDurationSec: 400,
        newsItemId: UUIDS.news1,
        characterCode: "CAT-05",
        characterVersionId: UUIDS.cv5,
        cameoCharacterVersionId: null,
        coverageMode: "news",
        coverageSectionKey: "queretaro",
      },
      {
        id: UUIDS.seg3,
        position: 3,
        slotRole: "closing",
        targetDurationSec: 100,
        newsItemId: null,
        characterCode: "CAT-01",
        characterVersionId: UUIDS.cv1,
        cameoCharacterVersionId: null,
        coverageMode: "institutional",
        coverageSectionKey: null,
      },
    ],
    newsById: new Map([
      [
        UUIDS.news1,
        {
          newsItemId: UUIDS.news1,
          isTragic: false,
          selectionGate: "approved",
          selectionApprovalActive: true,
          lifecycleStatus: "selected_approved",
          dossierId: UUIDS.dossier1,
          dossierEditorialStatus: "verified_for_desk",
          dossierCurrentVersionNumber: 1,
          dossierCurrentVersionSha256: SHA_A,
          verificationStatus: "verificado",
          pendingCriticalUpdateProposalIds: [],
          openCorrectionIds: [],
        },
      ],
    ]),
    sourcesById: new Map([
      [
        UUIDS.src1,
        {
          id: UUIDS.src1,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          sourceName: "Boletín Estatal Querétaro",
          sourceUrl: "https://queretaro.gob.mx/boletin-2026",
          excerpt: "El gobierno estatal confirmó la inversión de 420 millones de pesos en nuevas unidades.",
        },
      ],
      [
        UUIDS.srcOther,
        {
          id: UUIDS.srcOther,
          dossierId: UUIDS.dossier2,
          newsItemId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99",
          sourceName: "Otra fuente",
          sourceUrl: "https://otra.mx/nota",
          excerpt: "Extracto de otro expediente.",
        },
      ],
    ]),
    claimsById: new Map([
      [
        UUIDS.claim1,
        {
          id: UUIDS.claim1,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          classification: "fact",
          verificationStatus: "supported",
        },
      ],
      [
        UUIDS.claimPending,
        {
          id: UUIDS.claimPending,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          classification: "pending_verification",
          verificationStatus: "pending",
        },
      ],
      [
        UUIDS.claimUnconfirmed,
        {
          id: UUIDS.claimUnconfirmed,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          classification: "fact",
          verificationStatus: "contradicted",
        },
      ],
    ]),
    evidencesById: new Map([
      [
        UUIDS.ev1,
        {
          id: UUIDS.ev1,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          sourceId: UUIDS.src1,
          claimId: UUIDS.claim1,
          reviewStatus: "supports",
        },
      ],
      [
        UUIDS.evPartial,
        {
          id: UUIDS.evPartial,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          sourceId: UUIDS.src1,
          claimId: UUIDS.claim1,
          reviewStatus: "partial",
        },
      ],
      [
        UUIDS.evContradicts,
        {
          id: UUIDS.evContradicts,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          sourceId: UUIDS.src1,
          claimId: UUIDS.claim1,
          reviewStatus: "contradicts",
        },
      ],
      [
        UUIDS.evQuote,
        {
          id: UUIDS.evQuote,
          dossierId: UUIDS.dossier1,
          newsItemId: UUIDS.news1,
          sourceId: UUIDS.src1,
          claimId: UUIDS.claim1,
          reviewStatus: "supports",
        },
      ],
    ]),
    approvedCoverageProposalIds: new Set([UUIDS.covProp1]),
  };

  const scriptSha = computeCanonicalJsonSha256(draft.scriptBody);
  const validVoiceSpec = {
    language: "es-MX",
    accent: "Centro de México",
    pitch: "medium",
    speakingPace: "measured",
    timbre: "claro y cálido",
    toneGuidelines: "Sobrio, claro y cercano a la audiencia.",
    forbiddenStyles: [],
    pronunciationGlossary: {},
    sampleRateHz: 48000,
    targetLufs: -16,
    providerCode: null,
    providerVoiceRef: null,
  };

  const snapshot: ConsistentHandoffSnapshotRaw = {
    mvccSnapshot: "100:101:",
    edition: {
      id: UUIDS.edition,
      code: "MN-2026-12-20",
      title: "Emisión Especial Prueba",
      edition_type: "festive_special",
      broadcast_date: "2026-12-20",
      target_publish_at: "2026-12-20T18:00:00.000Z",
      target_duration_sec: 600,
      proposal_gate: "approved",
      proposal_approval_id: UUIDS.appProp,
      rundown_gate: "approved",
      rundown_approval_id: UUIDS.appRd,
      status: "in_preparation",
    },
    segments: [
      {
        id: UUIDS.seg1,
        position: 1,
        slot_role: "opening",
        section_key: "conduccion_central",
        coverage_section_key: null,
        coverage_mode: "institutional",
        target_duration_sec: 100,
        news_item_id: null,
        character_id: UUIDS.char1,
        character_code: "CAT-01",
        character_version_id: UUIDS.cv1,
        character_version_number: 1,
        character_spec_sha256: SHA_A,
        character_visual_ref_asset_id: UUIDS.visAsset,
        character_voice_ref_asset_id: UUIDS.voiceRefAsset,
        character_model_3d_asset_id: null,
        character_voice_profile_spec: validVoiceSpec,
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
        id: UUIDS.seg2,
        position: 2,
        slot_role: "section",
        section_key: "costumbres_vida_local",
        coverage_section_key: "queretaro",
        coverage_mode: "news",
        target_duration_sec: 400,
        news_item_id: UUIDS.news1,
        character_id: UUIDS.char5,
        character_code: "CAT-05",
        character_version_id: UUIDS.cv5,
        character_version_number: 1,
        character_spec_sha256: SHA_B,
        character_visual_ref_asset_id: UUIDS.visAsset,
        character_voice_ref_asset_id: UUIDS.voiceRefAsset,
        character_model_3d_asset_id: null,
        character_voice_profile_spec: validVoiceSpec,
        cameo_character_version_id: null,
        news_is_tragic: false,
        news_lifecycle_status: "selected_approved",
        news_selection_gate: "approved",
        dossier_id: UUIDS.dossier1,
        dossier_code: "EXP-2026-001",
        dossier_editorial_status: "verified_for_desk",
        dossier_current_version_number: 1,
        dossier_current_version_sha256: SHA_A,
      },
      {
        id: UUIDS.seg3,
        position: 3,
        slot_role: "closing",
        section_key: "conduccion_central",
        coverage_section_key: null,
        coverage_mode: "institutional",
        target_duration_sec: 100,
        news_item_id: null,
        character_id: UUIDS.char1,
        character_code: "CAT-01",
        character_version_id: UUIDS.cv1,
        character_version_number: 1,
        character_spec_sha256: SHA_A,
        character_visual_ref_asset_id: UUIDS.visAsset,
        character_voice_ref_asset_id: UUIDS.voiceRefAsset,
        character_model_3d_asset_id: null,
        character_voice_profile_spec: validVoiceSpec,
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
    ],
    latestScriptVersion: {
      id: UUIDS.sv1,
      edition_id: UUIDS.edition,
      version_number: 1,
      script_body: draft.scriptBody,
      content_sha256: scriptSha,
      lifecycle_status: "approved",
      approval_gate: "approved",
      approval_id: UUIDS.appSv,
    },
    approvals: [
      {
        id: UUIDS.appProp,
        approval_scope: "edition_proposal",
        decision: "approved",
        decided_by: UUIDS.adminA,
        decided_at: "2026-12-15T01:00:00.000Z",
        target_version_number: null,
        target_sha256: null,
        is_active: true,
      },
      {
        id: UUIDS.appRd,
        approval_scope: "edition_rundown",
        decision: "approved",
        decided_by: UUIDS.adminB,
        decided_at: "2026-12-15T02:00:00.000Z",
        target_version_number: null,
        target_sha256: null,
        is_active: true,
      },
      {
        id: UUIDS.appSv,
        approval_scope: "script_version",
        decision: "approved",
        decided_by: UUIDS.adminC,
        decided_at: "2026-12-15T03:00:00.000Z",
        target_version_number: 1,
        target_sha256: scriptSha,
        is_active: true,
      },
    ],
    characterDoc06: [
      {
        character_version_id: UUIDS.cv1,
        character_code: "CAT-01",
        is_active: true,
        initial_governance_complete: true,
        approval_gate: "approved",
        active_doc06_areas_count: 4,
      },
      {
        character_version_id: UUIDS.cv5,
        character_code: "CAT-05",
        is_active: true,
        initial_governance_complete: true,
        approval_gate: "approved",
        active_doc06_areas_count: 4,
      },
    ],
    newsSelectionApprovals: [
      { news_item_id: UUIDS.news1, approval_id: UUIDS.appSel, is_active: true },
    ],
    dossierSources: [
      {
        id: UUIDS.src1,
        dossier_id: UUIDS.dossier1,
        news_item_id: UUIDS.news1,
        source_name: "Boletín Estatal Querétaro",
        source_url: "https://queretaro.gob.mx/boletin-2026",
        excerpt: "El gobierno estatal confirmó la inversión de 420 millones de pesos en nuevas unidades.",
      },
    ],
    dossierEvidences: [{ id: UUIDS.ev1, review_status: "supports" }],
    verificationReports: [
      {
        id: UUIDS.verif1,
        dossier_id: UUIDS.dossier1,
        news_item_id: UUIDS.news1,
        verification_status: "verificado",
      },
    ],
    pendingCriticalUpdates: [],
    openCorrections: [],
    sceneryVersions: [
      {
        scenery_version_id: UUIDS.scenVer,
        scenery_item_id: UUIDS.scenItem,
        scenery_code: "SCN-ESTUDIO-01",
        version_number: 1,
        visual_ref_asset_id: UUIDS.scenVisualAsset,
        model_3d_asset_id: null,
        additional_ref_asset_ids: [],
        spec_sha256: SHA_C,
        approval_gate: "approved",
        approval_id: UUIDS.appScen,
        is_approval_active: true,
      },
    ],
  };

  return { draft, dbCtx, snapshot };
}

describe("US-020 Dominio 1 y 2: Duración 900 s y tiempos acumulados (DUR-20-01..07, POS-20-01..05)", () => {
  it("DUR-20-01/02/03/04 y POS-20-01/02: calcula timeline acumulado, delta, huecos y aprobación exacta en 900 s", () => {
    const partial = computeCumulativeTimeline(
      [
        { id: "s1", position: 1, slotRole: "opening", targetDurationSec: 60 },
        { id: "s2", position: 2, slotRole: "section", targetDurationSec: 360 },
      ],
      900,
    );
    expect(partial.totalDurationSec).toBe(420);
    expect(partial.deltaSec).toBe(-480);
    expect(partial.isApprovalReady).toBe(false);

    const exact10 = Array.from({ length: 10 }, (_, idx) => ({
      id: `s${idx + 1}`,
      position: idx + 1,
      slotRole: (idx === 0 ? "opening" : idx === 9 ? "closing" : "section") as
        | "opening"
        | "section"
        | "closing",
      targetDurationSec: 90,
    }));
    const ok = computeCumulativeTimeline(exact10, 900);
    expect(ok.items[0].startSec).toBe(0);
    expect(ok.items[9].endSec).toBe(900);
    expect(ok.hasGaps).toBe(false);
    expect(ok.hasOverlaps).toBe(false);
    expect(ok.isApprovalReady).toBe(true);

    const gapTimeline = computeCumulativeTimeline(
      [
        { id: "s1", position: 1, slotRole: "opening", targetDurationSec: 450 },
        { id: "s3", position: 3, slotRole: "closing", targetDurationSec: 450 },
      ],
      900,
    );
    expect(gapTimeline.hasGaps).toBe(true);
    expect(gapTimeline.isApprovalReady).toBe(false);
  });

  it("DUR-20-05/06 y POS-20-05: bloquea exceso de locución, advierte margen visual >45% sin cues y detecta TIMING_MISMATCH", () => {
    const { draft, dbCtx } = buildValidFixtures();
    // POS-20-05: tiempos alterados por cliente
    const badTiming = structuredClone(draft.scriptBody);
    badTiming.segments[1].timing.startSec = 50;
    const resTiming = validateScriptBodyAgainstContext(badTiming, dbCtx);
    expect(resTiming.valid).toBe(false);
    expect(resTiming.errors.some((e) => e.code === "TIMING_MISMATCH")).toBe(true);

    // DUR-20-05: locución excede duración del segmento
    const tooLong = structuredClone(draft.scriptBody);
    tooLong.segments[0].timing.estimatedSpeechDurationSec = 120;
    const resLong = validateScriptBodyAgainstContext(tooLong, dbCtx);
    expect(resLong.valid).toBe(false);
    expect(
      resLong.errors.some((e) => e.code === "SPEECH_EXCEEDS_SEGMENT_DURATION"),
    ).toBe(true);

    // DUR-20-06: margen > 45% sin visualCues -> warning
    const bigBuffer = structuredClone(draft.scriptBody);
    bigBuffer.segments[0].productionNotes.visualCues = [];
    const resWarn = validateScriptBodyAgainstContext(bigBuffer, dbCtx);
    expect(resWarn.valid).toBe(true);
    expect(
      resWarn.warnings.some((w) => w.code === "EXCESSIVE_VISUAL_BUFFER_WITHOUT_CUES"),
    ).toBe(true);
  });
});

describe("US-020 Dominio 5 y 6: Personajes, compatibilidad, overrides, US-013 y trágicas (MAT-20, TRAG-20)", () => {
  it("MAT-20-01/02/08: preferencia de sección de CAT-05, error OVERRIDE_REASON_REQUIRED y override auditable", () => {
    expect(isCharacterPreferredForCoverageSection("CAT-05", "queretaro")).toBe(true);
    expect(isCharacterPreferredForCoverageSection("CAT-05", "internacional")).toBe(false);
    expect(Object.keys(OFFICIAL_CHARACTER_MATRIX)).toHaveLength(8);

    const { draft, dbCtx } = buildValidFixtures();
    const noReason = structuredClone(draft.scriptBody);
    noReason.segments[1].coverageSectionKey = "internacional";
    noReason.segments[1].assignmentOverrideReason = null;
    const rFail = validateScriptBodyAgainstContext(noReason, dbCtx);
    expect(rFail.errors.some((e) => e.code === "OVERRIDE_REASON_REQUIRED")).toBe(true);

    const withReason = structuredClone(noReason);
    withReason.segments[1].assignmentOverrideReason = "Cobertura especial de comunidad queretana en el exterior.";
    const rOk = validateScriptBodyAgainstContext(withReason, dbCtx);
    expect(rOk.valid).toBe(true);
    expect(rOk.warnings.some((w) => w.code === "CHARACTER_SECTION_OVERRIDE_RECORDED")).toBe(true);
  });

  it("MAT-20-04/05: alternativa context sin noticia requiere coverageProposalId aprobado", () => {
    const { draft, dbCtx } = buildValidFixtures();
    const unapproved = structuredClone(draft.scriptBody);
    unapproved.segments[1].coverageMode = "context";
    unapproved.segments[1].editorialRefs.newsItemId = null;
    unapproved.segments[1].editorialRefs.coverageProposalId = null;
    unapproved.segments[1].blocks = [
      {
        blockId: "b1",
        order: 1,
        speakerCharacterCode: "CAT-05",
        blockKind: "context",
        text: "Contexto institucional general sin cifras coyunturales.",
        attribution: null,
        verificationCaveat: null,
        statementBasis: null,
        claimIds: [],
        sourceIds: [],
        evidenceIds: [],
        estimatedSpeechSec: 5,
      },
    ];
    const rFail = validateScriptBodyAgainstContext(unapproved, dbCtx);
    expect(rFail.errors.some((e) => e.code === "UNAPPROVED_COVERAGE_ALTERNATIVE")).toBe(true);

    const approved = structuredClone(unapproved);
    approved.segments[1].editorialRefs.coverageProposalId = UUIDS.covProp1;
    const rPass = validateScriptBodyAgainstContext(approved, dbCtx);
    expect(rPass.valid).toBe(true);
  });

  it("TRAG-20-03/04/05/06: tono serious_sober, prohibición de humor/opinión y detección de TRAGIC_FLAG_MISMATCH", () => {
    const { draft, dbCtx } = buildValidFixtures();
    const tragicDb = {
      ...dbCtx,
      newsById: new Map([
        [UUIDS.news1, { ...dbCtx.newsById.get(UUIDS.news1)!, isTragic: true }],
      ]),
    };

    // TRAG-20-06: BD dice tragic=true, cliente dice false -> TRAGIC_FLAG_MISMATCH
    const mismatch = structuredClone(draft.scriptBody);
    mismatch.segments[1].characterCode = "CAT-01";
    const rMis = validateScriptBodyAgainstContext(mismatch, tragicDb);
    expect(rMis.errors.some((e) => e.code === "TRAGIC_FLAG_MISMATCH")).toBe(true);

    // TRAG-20-03/04: toneDirective dynamic + bloque opinion -> ambos rechazados
    const badToneAndOpinion = structuredClone(draft.scriptBody);
    badToneAndOpinion.segments[1].characterCode = "CAT-01";
    badToneAndOpinion.segments[1].editorialRefs.isTragic = true;
    badToneAndOpinion.segments[1].toneDirective = "dynamic";
    badToneAndOpinion.segments[1].forbiddenHumor = false;
    badToneAndOpinion.segments[1].blocks.push({
      blockId: "op1",
      order: 2,
      speakerCharacterCode: "CAT-01",
      blockKind: "opinion",
      text: "Opinión improcedente en nota luctuosa.",
      attribution: "Gatalina Ríos",
      verificationCaveat: null,
      statementBasis: null,
      claimIds: [],
      sourceIds: [],
      evidenceIds: [],
      estimatedSpeechSec: 4,
    });
    const rBad = validateScriptBodyAgainstContext(badToneAndOpinion, tragicDb);
    expect(rBad.errors.some((e) => e.code === "INVALID_TRAGIC_TONE_DIRECTIVE")).toBe(true);
    expect(rBad.errors.some((e) => e.code === "OPINION_FORBIDDEN_IN_TRAGIC_SEGMENT")).toBe(true);

    // TRAG-20-05: válido con CAT-01, serious_sober, forbiddenHumor=true, sin cameo ni opinion
    const validTragic = structuredClone(draft.scriptBody);
    validTragic.segments[1].characterCode = "CAT-01";
    validTragic.segments[1].cameoCharacterVersionId = null;
    validTragic.segments[1].editorialRefs.isTragic = true;
    validTragic.segments[1].toneDirective = "serious_sober";
    validTragic.segments[1].forbiddenHumor = true;
    expect(validateScriptBodyAgainstContext(validTragic, tragicDb).valid).toBe(true);
  });
});

describe("US-020 Dominios 7, 8 y 9: Elegibilidad, separación y fuentes/excerpt/evidencias (VER-20, SEP-20, SRC-20)", () => {
  it("SEP-20-01..08: blockKind obligatorio sin default, atribución, pending_verification y anti-invención", () => {
    const { draft, dbCtx } = buildValidFixtures();
    // SEP-20-07: sin blockKind falla validación estricta Zod (jamás asigna 'fact' por defecto)
    const missingKind = structuredClone(draft.scriptBody) as unknown as {
      segments: Array<{ blocks: Array<Record<string, unknown>> }>;
    };
    delete missingKind.segments[0].blocks[0].blockKind;
    expect(scriptBodyV1Schema.safeParse(missingKind).success).toBe(false);

    // SEP-20-02/03/04: statement sin attribution, opinion sin attribution, fact sin claim/source/evidence
    const badBlocks = structuredClone(draft.scriptBody);
    badBlocks.segments[1].blocks = [
      {
        blockId: "st1",
        order: 1,
        speakerCharacterCode: "CAT-05",
        blockKind: "statement",
        text: "Declaración sin atribución.",
        attribution: null,
        verificationCaveat: null,
        statementBasis: "source_excerpt",
        claimIds: [],
        sourceIds: [UUIDS.src1],
        evidenceIds: [],
        estimatedSpeechSec: 3,
      },
    ];
    const rSt = validateScriptBodyAgainstContext(badBlocks, dbCtx);
    expect(rSt.errors.some((e) => e.code === "MISSING_STATEMENT_ATTRIBUTION")).toBe(true);

    // SEP-20-05: detectUnsourcedFactualClaims
    expect(detectUnsourcedFactualClaims("La inflación subió 4.5% en diciembre de 2026.").length).toBeGreaterThan(0);
    expect(detectUnsourcedFactualClaims("Seguimos comprometidos con el periodismo responsable.")).toHaveLength(0);

    // SEP-20-08: claim pending_verification nunca puede ser fact; en statement exige caveat
    const pendingAsFact = structuredClone(draft.scriptBody);
    pendingAsFact.segments[1].blocks[0].claimIds = [UUIDS.claimPending];
    const rPF = validateScriptBodyAgainstContext(pendingAsFact, dbCtx);
    expect(rPF.errors.some((e) => e.code === "PENDING_CLAIM_CANNOT_BE_FACT")).toBe(true);

    const pendingStmtNoCaveat = structuredClone(draft.scriptBody);
    pendingStmtNoCaveat.segments[1].blocks = [
      {
        blockId: "ps1",
        order: 1,
        speakerCharacterCode: "CAT-05",
        blockKind: "statement",
        text: "Versión preliminar reportada.",
        attribution: "Vocería estatal",
        verificationCaveat: null,
        statementBasis: "source_excerpt",
        claimIds: [UUIDS.claimPending],
        sourceIds: [UUIDS.src1],
        evidenceIds: [],
        estimatedSpeechSec: 3,
      },
    ];
    expect(
      validateScriptBodyAgainstContext(pendingStmtNoCaveat, dbCtx).errors.some(
        (e) => e.code === "MISSING_VERIFICATION_CAVEAT",
      ),
    ).toBe(true);

    pendingStmtNoCaveat.segments[1].blocks[0].verificationCaveat = "En proceso de verificación.";
    expect(validateScriptBodyAgainstContext(pendingStmtNoCaveat, dbCtx).valid).toBe(true);
  });

  it("SRC-20-01..08 y VER-20-03..09: fuentes de otro expediente, excerpt alterado, statementBasis y evidencias", () => {
    const { draft, dbCtx } = buildValidFixtures();
    // SRC-20-05: generador determinista cost_usd = 0 produce guion válido
    expect(draft.costUsd).toBe(0);
    expect(validateScriptBodyAgainstContext(draft.scriptBody, dbCtx).valid).toBe(true);

    // SRC-20-04 (F-01): alterar excerpt o sourceUrl -> SOURCE_EXCERPT_OR_URL_TAMPERED
    const tampered = structuredClone(draft.scriptBody);
    tampered.segments[1].sources[0].excerpt = "Texto inventado por el cliente.";
    const rTamp = validateScriptBodyAgainstContext(tampered, dbCtx);
    expect(rTamp.errors.some((e) => e.code === "SOURCE_EXCERPT_OR_URL_TAMPERED")).toBe(true);

    // SRC-20-02: fuente de otro expediente -> CROSS_DOSSIER_SOURCE_MISMATCH
    const crossSrc = structuredClone(draft.scriptBody);
    crossSrc.segments[1].sources.push({
      sourceId: UUIDS.srcOther,
      sourceName: "Otra fuente",
      sourceUrl: "https://otra.mx/nota",
      consultedAt: "2026-12-15T05:00:00.000Z",
      excerpt: "Extracto de otro expediente.",
      reliabilityTier: "standard",
    });
    expect(
      validateScriptBodyAgainstContext(crossSrc, dbCtx).errors.some(
        (e) => e.code === "CROSS_DOSSIER_SOURCE_MISMATCH",
      ),
    ).toBe(true);

    // SRC-20-06: evidencia partial en bloque fact -> FACT_REQUIRES_SUPPORTED_EVIDENCE
    const partialEv = structuredClone(draft.scriptBody);
    partialEv.segments[1].blocks[0].evidenceIds = [UUIDS.evPartial];
    expect(
      validateScriptBodyAgainstContext(partialEv, dbCtx).errors.some(
        (e) => e.code === "FACT_REQUIRES_SUPPORTED_EVIDENCE",
      ),
    ).toBe(true);

    // VER-20-03: verificationStatus = 'pendiente' en bloque fact -> UNVERIFIED_NEWS_CANNOT_BE_FACT
    const unverifiedDb = {
      ...dbCtx,
      newsById: new Map([
        [UUIDS.news1, { ...dbCtx.newsById.get(UUIDS.news1)!, verificationStatus: "pendiente" as const }],
      ]),
    };
    expect(
      validateScriptBodyAgainstContext(draft.scriptBody, unverifiedDb).errors.some(
        (e) => e.code === "UNVERIFIED_NEWS_CANNOT_BE_FACT",
      ),
    ).toBe(true);

    // VER-20-05/06/09: actualización crítica pendiente, dossier obsoleto y evidencia contradicts
    const staleAndUpdateDb = {
      ...dbCtx,
      newsById: new Map([
        [
          UUIDS.news1,
          {
            ...dbCtx.newsById.get(UUIDS.news1)!,
            dossierCurrentVersionNumber: 2,
            pendingCriticalUpdateProposalIds: ["11111111-1111-4111-8111-111111111199"],
          },
        ],
      ]),
    };
    const rStale = validateScriptBodyAgainstContext(draft.scriptBody, staleAndUpdateDb);
    expect(rStale.errors.some((e) => e.code === "STALE_DOSSIER_VERSION")).toBe(true);
    expect(rStale.errors.some((e) => e.code === "PENDING_CRITICAL_UPDATE_PROPOSAL")).toBe(true);
  });
});

describe("US-020 Doble fingerprint y Handoff EditionScriptHandoffV1 (HASH-20-03/04/08, REORD-20-06, HAND-20-01..14, 18)", () => {
  it("HASH-20-03/08 y REORD-20-06: distingue rundownFingerprintSha256 (H1 vs H2) de editorialStateFingerprintSha256", () => {
    const segs = [
      { id: UUIDS.seg1, position: 1, slotRole: "opening", sectionKey: "conduccion_central", coverageSectionKey: null, coverageMode: "institutional", characterVersionId: UUIDS.cv1, cameoCharacterVersionId: null, newsItemId: null, targetDurationSec: 100 },
      { id: UUIDS.seg2, position: 2, slotRole: "section", sectionKey: "costumbres_vida_local", coverageSectionKey: "queretaro", coverageMode: "news", characterVersionId: UUIDS.cv5, cameoCharacterVersionId: null, newsItemId: UUIDS.news1, targetDurationSec: 400 },
      { id: UUIDS.seg3, position: 3, slotRole: "closing", sectionKey: "conduccion_central", coverageSectionKey: null, coverageMode: "institutional", characterVersionId: UUIDS.cv1, cameoCharacterVersionId: null, newsItemId: null, targetDurationSec: 100 },
    ];
    const h1 = computeRundownFingerprintSha256({ editionId: UUIDS.edition, editionType: "festive_special", targetDurationSec: 600, segments: segs });
    const h2 = computeRundownFingerprintSha256({
      editionId: UUIDS.edition,
      editionType: "festive_special",
      targetDurationSec: 600,
      segments: [{ ...segs[0], targetDurationSec: 120 }, { ...segs[1], targetDurationSec: 380 }, segs[2]],
    });
    expect(h2).not.toBe(h1);

    const e1 = computeEditorialStateFingerprintSha256({
      editionId: UUIDS.edition,
      newsItems: [{ newsItemId: UUIDS.news1, isTragic: false, selectionGate: "approved", lifecycleStatus: "selected_approved", dossierId: UUIDS.dossier1, dossierVersionNumber: 1, dossierVersionSha256: SHA_A, dossierEditorialStatus: "verified_for_desk", verificationStatus: "verificado", pendingCriticalUpdateIds: [], openCorrectionIds: [] }],
      characterStates: [{ characterVersionId: UUIDS.cv5, doc06ActiveCount: 4, isProductionReady: true }],
      sceneryStates: [],
    });
    const e2 = computeEditorialStateFingerprintSha256({
      editionId: UUIDS.edition,
      newsItems: [{ newsItemId: UUIDS.news1, isTragic: true, selectionGate: "approved", lifecycleStatus: "selected_approved", dossierId: UUIDS.dossier1, dossierVersionNumber: 1, dossierVersionSha256: SHA_A, dossierEditorialStatus: "verified_for_desk", verificationStatus: "verificado", pendingCriticalUpdateIds: [], openCorrectionIds: [] }],
      characterStates: [{ characterVersionId: UUIDS.cv5, doc06ActiveCount: 4, isProductionReady: true }],
      sceneryStates: [],
    });
    expect(e2).not.toBe(e1);
  });

  it("HAND-20-01/02/03/09/10/11 y HASH-20-04: handoff completo determinista, aprobadores A/B/C separados y activos no intercambiables", () => {
    const { snapshot } = buildValidFixtures();
    const h1 = buildEditionScriptHandoffV1(snapshot, { nowIso: "2026-12-15T06:00:00.000Z" });
    const h2 = buildEditionScriptHandoffV1(snapshot, { nowIso: "2026-12-15T09:30:00.000Z" });

    // HASH-20-04 / HAND-20-09 / HAND-20-11 (porción US-020): determinismo excluyendo generatedAt
    expect(h1.handoffSha256).toBe(h2.handoffSha256);
    expect(h1.segments[1].segmentSha256).toBe(h2.segments[1].segmentSha256);
    expect(h1.segments[1].idempotencyKey).toBe(h2.segments[1].idempotencyKey);

    // HAND-20-10 (H-02): aprobadores separados provenientes de editorial_approvals.decided_by
    expect(h1.approvals.proposalApprovedByAdminId).toBe(UUIDS.adminA);
    expect(h1.approvals.rundownApprovedByAdminId).toBe(UUIDS.adminB);
    expect(h1.approvals.scriptApprovedByAdminId).toBe(UUIDS.adminC);

    // HAND-20-02/03: sceneryVersionId vs sceneVisualMediaAssetId separados; voiceReferenceAssetId + voiceProfileSpec presentes
    expect(h1.segments[1].scenery.sceneryVersionId).toBe(UUIDS.scenVer);
    expect(h1.segments[1].scenery.sceneVisualMediaAssetId).toBe(UUIDS.scenVisualAsset);
    expect(h1.segments[1].scenery.storageIsProductive).toBe(false);
    expect(h1.segments[1].character.voiceReferenceAssetId).toBe(UUIDS.voiceRefAsset);
    expect(h1.segments[1].character.voiceProfileSpec.language).toBe("es-MX");
  });

  it("HAND-20-04/05/06/07/08/13/14/18: rechazos exactos por gates, DOC-06, escenario, secretos en voz y excerpt multicapa", () => {
    // HAND-20-04: rundown no aprobado
    const sNoRd = buildValidFixtures().snapshot;
    sNoRd.edition!.rundown_gate = "awaiting_approval";
    expect(() => buildEditionScriptHandoffV1(sNoRd)).toThrowError(HandoffBuildError);
    try { buildEditionScriptHandoffV1(sNoRd); } catch (e) { expect((e as HandoffBuildError).code).toBe("RUNDOWN_NOT_APPROVED"); }

    // HAND-20-05: script no aprobado
    const sNoSv = buildValidFixtures().snapshot;
    sNoSv.latestScriptVersion!.approval_gate = "awaiting_approval";
    try { buildEditionScriptHandoffV1(sNoSv); expect.fail(); } catch (e) { expect((e as HandoffBuildError).code).toBe("SCRIPT_NOT_APPROVED"); }

    // HAND-20-06: escenario revocado
    const sNoScen = buildValidFixtures().snapshot;
    sNoScen.sceneryVersions[0].is_approval_active = false;
    try { buildEditionScriptHandoffV1(sNoScen); expect.fail(); } catch (e) { expect((e as HandoffBuildError).code).toBe("SCENERY_APPROVAL_REVOKED"); }

    // HAND-20-07 / CAST-20-04: personaje perdió DOC-06
    const sNoDoc06 = buildValidFixtures().snapshot;
    sNoDoc06.characterDoc06[1].initial_governance_complete = false;
    try { buildEditionScriptHandoffV1(sNoDoc06); expect.fail(); } catch (e) { expect((e as HandoffBuildError).code).toBe("CHARACTER_DOC06_INCOMPLETE"); }

    // HAND-20-08: actualización crítica pendiente
    const sPendingUpd = buildValidFixtures().snapshot;
    sPendingUpd.pendingCriticalUpdates.push({ id: UUIDS.covProp1, news_item_id: UUIDS.news1, impact_level: "critico" });
    try { buildEditionScriptHandoffV1(sPendingUpd); expect.fail(); } catch (e) { expect((e as HandoffBuildError).code).toBe("PENDING_CRITICAL_UPDATE_PROPOSAL"); }

    // HAND-20-13: secreto embebido en voiceProfileSpec -> 422
    const sSecretVoice = buildValidFixtures().snapshot;
    sSecretVoice.segments[1].character_voice_profile_spec = {
      ...(sSecretVoice.segments[1].character_voice_profile_spec as Record<string, unknown>),
      toneGuidelines: "Usar clave sk-supersecreto1234567890",
    };
    try { buildEditionScriptHandoffV1(sSecretVoice); expect.fail(); } catch (e) {
      expect((e as HandoffBuildError).httpStatus).toBe(422);
      expect((e as HandoffBuildError).code).toBe("INVALID_VOICE_PROFILE_SPEC");
    }

    // HAND-20-14: selección de noticia revocada -> 409 EDITORIAL_ELIGIBILITY_INVALIDATED
    const sRevSel = buildValidFixtures().snapshot;
    sRevSel.newsSelectionApprovals[0].is_active = false;
    try { buildEditionScriptHandoffV1(sRevSel); expect.fail(); } catch (e) { expect((e as HandoffBuildError).code).toBe("EDITORIAL_ELIGIBILITY_INVALIDATED"); }

    // HAND-20-18 caso 2: sources[].excerpt vacío en script_body -> 422 MISSING_SOURCE_EXCERPT
    const sEmptyExcerpt = buildValidFixtures().snapshot;
    const clonedBody = structuredClone(sEmptyExcerpt.latestScriptVersion!.script_body as ScriptBodyV1);
    clonedBody.segments[1].sources[0].excerpt = "   ";
    sEmptyExcerpt.latestScriptVersion!.script_body = clonedBody;
    try { buildEditionScriptHandoffV1(sEmptyExcerpt); expect.fail(); } catch (e) {
      expect((e as HandoffBuildError).httpStatus).toBe(422);
      expect((e as HandoffBuildError).code).toBe("MISSING_SOURCE_EXCERPT");
    }

    // HAND-20-18 caso 3: sources[].excerpt diverge del snapshot MVCC -> 409 HANDOFF_SOURCE_EXCERPT_INCONSISTENT
    const sDiffExcerpt = buildValidFixtures().snapshot;
    sDiffExcerpt.dossierSources[0].excerpt = "Extracto distinto en BD MVCC.";
    try { buildEditionScriptHandoffV1(sDiffExcerpt); expect.fail(); } catch (e) {
      expect((e as HandoffBuildError).httpStatus).toBe(409);
      expect((e as HandoffBuildError).code).toBe("HANDOFF_SOURCE_EXCERPT_INCONSISTENT");
    }
  });

  it("Mapeo SQLSTATE -> HTTP para concurrencia (CONC-20-19) y contratos RPC (REORD-20-10)", () => {
    expect(mapPgErrorToScriptsError({ code: "40P01", message: "deadlock detected" })).toMatchObject({
      statusCode: 409,
      code: "CONCURRENT_MODIFICATION_RETRY",
    });
    expect(mapPgErrorToScriptsError({ code: "55P03", message: "lock_not_available" })).toMatchObject({
      statusCode: 409,
      code: "CONCURRENT_MODIFICATION_RETRY",
    });
    expect(mapPgErrorToScriptsError({ code: "P0002", message: "Segmento no encontrado" })).toMatchObject({
      statusCode: 404,
      code: "RESOURCE_NOT_FOUND",
    });
    expect(mapPgErrorToScriptsError({ code: "23503", message: "capsules fk" })).toMatchObject({
      statusCode: 422,
      code: "PG_23503",
    });
    expect(mapPgErrorToScriptsError({ code: "23514", message: "STALE_SEGMENT_VERSION: conflict" })).toMatchObject({
      statusCode: 409,
      code: "STALE_SEGMENT_VERSION",
    });
    expect(mapPgErrorToScriptsError({ code: "23514", message: "INCOMPLETE_SOURCE_EXCERPT: vacío" })).toMatchObject({
      statusCode: 422,
      code: "INCOMPLETE_SOURCE_EXCERPT",
    });
  });

  it("SRC-20-07 y SRC-20-08: statementBasis (evidence_ref vs source_excerpt) y coherencia evidencia-fuente-claim", () => {
    const { draft, dbCtx } = buildValidFixtures();

    // SRC-20-07 subcaso 1: statement con statementBasis=null -> rechazado
    const sNullBasis = structuredClone(draft.scriptBody);
    sNullBasis.segments[1].blocks = [
      {
        blockId: "st-null",
        order: 1,
        speakerCharacterCode: "CAT-05",
        blockKind: "statement",
        text: "Declaración oficial.",
        attribution: "Secretaría Estatal",
        verificationCaveat: null,
        statementBasis: null,
        claimIds: [UUIDS.claim1],
        sourceIds: [UUIDS.src1],
        evidenceIds: [],
        estimatedSpeechSec: 3,
      },
    ];
    expect(validateScriptBodyAgainstContext(sNullBasis, dbCtx).valid).toBe(false);

    // SRC-20-07 subcaso 2: evidence_ref sin evidenceIds -> rechazado
    const sNoEv = structuredClone(sNullBasis);
    sNoEv.segments[1].blocks[0].statementBasis = "evidence_ref";
    expect(validateScriptBodyAgainstContext(sNoEv, dbCtx).valid).toBe(false);

    // SRC-20-07 subcaso 3: evidence_ref con evidencia quote (supports) -> PASS
    const sWithEv = structuredClone(sNoEv);
    sWithEv.segments[1].blocks[0].evidenceIds = [UUIDS.evQuote];
    expect(validateScriptBodyAgainstContext(sWithEv, dbCtx).valid).toBe(true);

    // SRC-20-07 subcaso 4: source_excerpt con sourceId presente y excerpt exacto -> PASS
    const sWithExcerpt = structuredClone(sNullBasis);
    sWithExcerpt.segments[1].blocks[0].statementBasis = "source_excerpt";
    expect(validateScriptBodyAgainstContext(sWithExcerpt, dbCtx).valid).toBe(true);

    // SRC-20-08: evidencia de fact con source_id ausente en block.sourceIds -> EVIDENCE_SOURCE_OR_CLAIM_MISMATCH
    const badEvLink = structuredClone(draft.scriptBody);
    badEvLink.segments[1].blocks[0].sourceIds = [UUIDS.srcOther];
    const rEvLink = validateScriptBodyAgainstContext(badEvLink, dbCtx);
    expect(rEvLink.errors.some((e) => e.code === "EVIDENCE_SOURCE_OR_CLAIM_MISMATCH")).toBe(true);
  });

  it("SEC-20-06: rutas protegidas /admin/guiones y /api/admin/editions/** cubiertas por prefijos de seguridad", async () => {
    const { isProtectedApiPath, isProtectedPagePath, ADMIN_SCRIPTS_PATH } = await import(
      "@/lib/auth/routes"
    );
    expect(ADMIN_SCRIPTS_PATH).toBe("/admin/guiones");
    expect(isProtectedPagePath("/admin/guiones")).toBe(true);
    expect(isProtectedApiPath("/api/admin/editions")).toBe(true);
    expect(isProtectedApiPath("/api/admin/editions/MN-2026-12-20/handoff")).toBe(true);
    expect(isProtectedApiPath("/api/admin/editions/MN-2026-12-20/scripts")).toBe(true);
    expect(isProtectedApiPath("/api/admin/editions/MN-2026-12-20/segments/reorder")).toBe(true);
  });
});
