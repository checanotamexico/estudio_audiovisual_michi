import "server-only";
import { computeCanonicalJsonSha256 } from "@/lib/crypto/hash";
import { recordCostLedgerNonBlocking } from "@/lib/gemini/cost";
import {
  type CapsuleScriptGeneratorFn,
  type DeterministicDraftInput,
  type DeterministicDraftOutput,
  type DeterministicDraftSegmentInput,
  type GeminiDraftOutput,
  generateDeterministicScriptDraft,
  generateScriptDraftWithGemini,
} from "@/lib/scripts/generator";
import {
  buildEditionScriptHandoffV1,
  type ConsistentHandoffSnapshotRaw,
  HandoffBuildError,
} from "@/lib/scripts/handoff";
import {
  computeCumulativeTimeline,
  computeRundownFingerprintSha256,
  type DbClaimRecord,
  type DbEvidenceRecord,
  type DbNewsValidationRecord,
  type DbSourceRecord,
  type ScriptValidationDbContext,
  validateScriptBodyAgainstContext,
} from "@/lib/scripts/rules";
import type {
  CanonicalCharacterSectionKey,
  CoverageMode,
  EditionRecord,
  EditionScriptHandoffV1,
  OfficialCharacterCode,
  RundownSegmentRecord,
  RundownTimelineResult,
  ScriptBodyV1,
  ScriptEvidenceReviewStatus,
  ScriptEvidenceType,
  ScriptValidationIssue,
  ScriptVerificationStatus,
  ScriptVersionRecord,
  SourceReliabilityTier,
} from "@/lib/scripts/types";
import type { RundownSectionKey } from "@/lib/rundown/coverage";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ScriptsSupabaseClient = SupabaseClient;

export interface ScriptsServiceError {
  ok: false;
  statusCode: number;
  code: string;
  message: string;
  issues?: ScriptValidationIssue[];
}

export interface ScriptsServiceSuccess<T> {
  ok: true;
  data: T;
  warnings?: ScriptValidationIssue[];
}

export type ScriptsServiceResult<T> =
  | ScriptsServiceSuccess<T>
  | ScriptsServiceError;

interface PgErrorLike {
  code?: string;
  message?: string;
  details?: string;
}

export function mapPgErrorToScriptsError(err: PgErrorLike): ScriptsServiceError {
  const sqlstate = err.code ?? "";
  const msg = err.message ?? "Error de base de datos.";

  if (sqlstate === "40P01" || sqlstate === "55P03") {
    return {
      ok: false,
      statusCode: 409,
      code: "CONCURRENT_MODIFICATION_RETRY",
      message:
        "Conflicto de concurrencia al adquirir bloqueo; vuelve a consultar el estado actual antes de reintentar.",
    };
  }

  if (sqlstate === "P0002") {
    return {
      ok: false,
      statusCode: 404,
      code: "RESOURCE_NOT_FOUND",
      message: msg,
    };
  }

  if (sqlstate === "42501") {
    return {
      ok: false,
      statusCode: 403,
      code: "FORBIDDEN_OR_LOCKED",
      message: msg,
    };
  }

  if (sqlstate === "23505") {
    return {
      ok: false,
      statusCode: 409,
      code: "UNIQUE_CONFLICT",
      message: msg,
    };
  }

  const extractedCode =
    msg.match(
      /\b(STALE_SEGMENT_VERSION|STALE_PARENT_SCRIPT_VERSION|SUPERSEDED_BY_NEW_VERSION|RUNDOWN_EMPTY_CANNOT_REORDER|INCOMPLETE_SOURCE_EXCERPT)\b/,
    )?.[1] ?? null;

  if (
    extractedCode === "STALE_SEGMENT_VERSION" ||
    extractedCode === "STALE_PARENT_SCRIPT_VERSION" ||
    extractedCode === "SUPERSEDED_BY_NEW_VERSION"
  ) {
    return {
      ok: false,
      statusCode: 409,
      code: extractedCode,
      message: msg,
    };
  }

  if (
    sqlstate === "23514" ||
    sqlstate === "22023" ||
    sqlstate === "23503" ||
    sqlstate === "22003"
  ) {
    return {
      ok: false,
      statusCode: 422,
      code: extractedCode ?? `PG_${sqlstate}`,
      message: msg,
    };
  }

  return {
    ok: false,
    statusCode: 500,
    code: "SCRIPTS_DATABASE_ERROR",
    message: msg,
  };
}

function mapEditionRow(row: Record<string, unknown>): EditionRecord {
  return {
    id: String(row.id),
    code: String(row.code),
    title: String(row.title),
    editionType: row.edition_type as EditionRecord["editionType"],
    broadcastDate: String(row.broadcast_date),
    targetPublishAt: String(row.target_publish_at),
    targetDurationSec: Number(row.target_duration_sec),
    approvedCharacterCodes: Array.isArray(row.approved_character_codes)
      ? (row.approved_character_codes as OfficialCharacterCode[])
      : null,
    proposalGate: row.proposal_gate as EditionRecord["proposalGate"],
    proposalApprovalId: row.proposal_approval_id
      ? String(row.proposal_approval_id)
      : null,
    rundownGate: row.rundown_gate as EditionRecord["rundownGate"],
    rundownApprovalId: row.rundown_approval_id
      ? String(row.rundown_approval_id)
      : null,
    status: String(row.status),
    createdBy: String(row.created_by),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSegmentRow(row: Record<string, unknown>): RundownSegmentRecord {
  return {
    id: String(row.id),
    editionId: String(row.edition_id),
    position: Number(row.position),
    slotRole: row.slot_role as RundownSegmentRecord["slotRole"],
    sectionKey: String(row.section_key),
    coverageSectionKey: row.coverage_section_key
      ? (String(row.coverage_section_key) as RundownSectionKey)
      : null,
    coverageMode: row.coverage_mode as RundownSegmentRecord["coverageMode"],
    newsItemId: row.news_item_id ? String(row.news_item_id) : null,
    characterVersionId: String(row.character_version_id),
    cameoCharacterVersionId: row.cameo_character_version_id
      ? String(row.cameo_character_version_id)
      : null,
    targetDurationSec: Number(row.target_duration_sec),
    editorialNotes: row.editorial_notes ? String(row.editorial_notes) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapScriptVersionRow(row: Record<string, unknown>): ScriptVersionRecord {
  return {
    id: String(row.id),
    editionId: String(row.edition_id),
    versionNumber: Number(row.version_number),
    parentVersionId: row.parent_version_id ? String(row.parent_version_id) : null,
    scriptBody: row.script_body as ScriptBodyV1,
    contentSha256: String(row.content_sha256),
    lifecycleStatus: row.lifecycle_status as ScriptVersionRecord["lifecycleStatus"],
    approvalGate: row.approval_gate as ScriptVersionRecord["approvalGate"],
    approvalId: row.approval_id ? String(row.approval_id) : null,
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at),
  };
}

export async function listEditions(
  supabase: ScriptsSupabaseClient,
): Promise<ScriptsServiceResult<EditionRecord[]>> {
  const { data, error } = await supabase
    .from("editions")
    .select("*")
    .order("broadcast_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return mapPgErrorToScriptsError(error);
  }

  return {
    ok: true,
    data: (data ?? []).map((row) =>
      mapEditionRow(row as Record<string, unknown>),
    ),
  };
}

export interface EditionWorkspaceDetail {
  edition: EditionRecord;
  segments: RundownSegmentRecord[];
  timeline: RundownTimelineResult;
  currentRundownFingerprintSha256: string;
  scriptVersions: ScriptVersionRecord[];
  latestScriptRequiresNewVersion: boolean;
}

export async function getEditionWorkspaceByCode(
  supabase: ScriptsSupabaseClient,
  editionCode: string,
): Promise<ScriptsServiceResult<EditionWorkspaceDetail>> {
  const { data: edRow, error: edErr } = await supabase
    .from("editions")
    .select("*")
    .eq("code", editionCode)
    .maybeSingle();

  if (edErr) return mapPgErrorToScriptsError(edErr);
  if (!edRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "EDITION_NOT_FOUND",
      message: `Edición ${editionCode} no encontrada.`,
    };
  }

  const edition = mapEditionRow(edRow as Record<string, unknown>);

  const [{ data: segRows, error: segErr }, { data: svRows, error: svErr }] =
    await Promise.all([
      supabase
        .from("rundown_segments")
        .select("*")
        .eq("edition_id", edition.id)
        .order("position", { ascending: true }),
      supabase
        .from("script_versions")
        .select("*")
        .eq("edition_id", edition.id)
        .order("version_number", { ascending: false }),
    ]);

  if (segErr) return mapPgErrorToScriptsError(segErr);
  if (svErr) return mapPgErrorToScriptsError(svErr);

  const segments = (segRows ?? []).map((r) =>
    mapSegmentRow(r as Record<string, unknown>),
  );
  const scriptVersions = (svRows ?? []).map((r) =>
    mapScriptVersionRow(r as Record<string, unknown>),
  );

  const timeline = computeCumulativeTimeline(
    segments.map((s) => ({
      id: s.id,
      position: s.position,
      slotRole: s.slotRole,
      targetDurationSec: s.targetDurationSec,
    })),
    edition.targetDurationSec,
  );

  const currentRundownFingerprintSha256 = computeRundownFingerprintSha256({
    editionId: edition.id,
    editionType: edition.editionType,
    targetDurationSec: edition.targetDurationSec,
    segments,
  });

  // REORD-20-06: compara v1.script_body.rundownFingerprintSha256 (H1) vs H2 en servidor.
  const latestSv = scriptVersions[0] ?? null;
  const latestScriptRequiresNewVersion =
    latestSv !== null &&
    latestSv.scriptBody?.rundownFingerprintSha256 !== currentRundownFingerprintSha256;

  return {
    ok: true,
    data: {
      edition,
      segments,
      timeline,
      currentRundownFingerprintSha256,
      scriptVersions,
      latestScriptRequiresNewVersion,
    },
  };
}

export async function createEdition(
  supabase: ScriptsSupabaseClient,
  adminProfileId: string,
  input: {
    code: string;
    title: string;
    editionType: EditionRecord["editionType"];
    broadcastDate: string;
    targetPublishAt: string;
    targetDurationSec: number;
    approvedCharacterCodes?: OfficialCharacterCode[] | null;
    specialProposalPayload?: Record<string, unknown> | null;
  },
): Promise<ScriptsServiceResult<EditionRecord>> {
  const isRegular = input.editionType === "daily_regular";
  const { data, error } = await supabase
    .from("editions")
    .insert({
      code: input.code,
      title: input.title,
      edition_type: input.editionType,
      broadcast_date: input.broadcastDate,
      target_publish_at: input.targetPublishAt,
      target_duration_sec: input.targetDurationSec,
      proposal_gate: isRegular ? "not_required" : "awaiting_approval",
      status: isRegular ? "in_preparation" : "proposal_pending",
      approved_character_codes: isRegular
        ? null
        : input.approvedCharacterCodes ?? null,
      special_proposal_payload: isRegular
        ? null
        : input.specialProposalPayload ?? null,
      created_by: adminProfileId,
    })
    .select("*")
    .single();

  if (error) return mapPgErrorToScriptsError(error);
  return {
    ok: true,
    data: mapEditionRow(data as Record<string, unknown>),
  };
}

export async function createRundownSegmentViaRpc(
  supabase: ScriptsSupabaseClient,
  editionId: string,
  input: {
    position: number;
    slotRole: RundownSegmentRecord["slotRole"];
    sectionKey: string;
    characterVersionId: string;
    targetDurationSec: number;
    coverageMode: RundownSegmentRecord["coverageMode"];
    coverageSectionKey?: RundownSectionKey | null;
    newsItemId?: string | null;
    cameoCharacterVersionId?: string | null;
    editorialNotes?: string | null;
  },
): Promise<ScriptsServiceResult<RundownSegmentRecord>> {
  const { data, error } = await supabase.rpc("create_edition_rundown_segment", {
    p_edition_id: editionId,
    p_position: input.position,
    p_slot_role: input.slotRole,
    p_section_key: input.sectionKey,
    p_character_version_id: input.characterVersionId,
    p_target_duration_sec: input.targetDurationSec,
    p_coverage_mode: input.coverageMode,
    p_coverage_section_key: input.coverageSectionKey ?? null,
    p_news_item_id: input.newsItemId ?? null,
    p_cameo_character_version_id: input.cameoCharacterVersionId ?? null,
    p_editorial_notes: input.editorialNotes ?? null,
  });

  if (error) return mapPgErrorToScriptsError(error);
  return {
    ok: true,
    data: mapSegmentRow(data as Record<string, unknown>),
  };
}

export async function updateRundownSegmentViaRpc(
  supabase: ScriptsSupabaseClient,
  editionId: string,
  segmentId: string,
  input: {
    expectedUpdatedAt: string;
    slotRole: RundownSegmentRecord["slotRole"];
    sectionKey: string;
    characterVersionId: string;
    targetDurationSec: number;
    coverageMode: RundownSegmentRecord["coverageMode"];
    coverageSectionKey?: RundownSectionKey | null;
    newsItemId?: string | null;
    cameoCharacterVersionId?: string | null;
    editorialNotes?: string | null;
  },
): Promise<ScriptsServiceResult<RundownSegmentRecord>> {
  const { data, error } = await supabase.rpc("update_edition_rundown_segment", {
    p_edition_id: editionId,
    p_segment_id: segmentId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_slot_role: input.slotRole,
    p_section_key: input.sectionKey,
    p_character_version_id: input.characterVersionId,
    p_target_duration_sec: input.targetDurationSec,
    p_coverage_mode: input.coverageMode,
    p_coverage_section_key: input.coverageSectionKey ?? null,
    p_news_item_id: input.newsItemId ?? null,
    p_cameo_character_version_id: input.cameoCharacterVersionId ?? null,
    p_editorial_notes: input.editorialNotes ?? null,
  });

  if (error) return mapPgErrorToScriptsError(error);
  return {
    ok: true,
    data: mapSegmentRow(data as Record<string, unknown>),
  };
}

export async function deleteRundownSegmentViaRpc(
  supabase: ScriptsSupabaseClient,
  editionId: string,
  segmentId: string,
): Promise<ScriptsServiceResult<{ deletedSegmentId: string }>> {
  const { data, error } = await supabase.rpc("delete_edition_rundown_segment", {
    p_edition_id: editionId,
    p_segment_id: segmentId,
  });

  if (error) return mapPgErrorToScriptsError(error);
  return {
    ok: true,
    data: { deletedSegmentId: String(data) },
  };
}

export async function reorderRundownSegmentsViaRpc(
  supabase: ScriptsSupabaseClient,
  editionId: string,
  orderedSegmentIds: string[],
): Promise<ScriptsServiceResult<RundownSegmentRecord[]>> {
  const { data, error } = await supabase.rpc(
    "reorder_edition_rundown_segments",
    {
      p_edition_id: editionId,
      p_ordered_segment_ids: orderedSegmentIds,
    },
  );

  if (error) return mapPgErrorToScriptsError(error);
  const rows = Array.isArray(data) ? data : [];
  return {
    ok: true,
    data: rows.map((r) => mapSegmentRow(r as Record<string, unknown>)),
  };
}

export async function createValidatedScriptVersion(
  supabase: ScriptsSupabaseClient,
  editionCode: string,
  expectedParentVersionId: string | null,
  rawScriptBody: unknown,
): Promise<ScriptsServiceResult<ScriptVersionRecord>> {
  const ws = await getEditionWorkspaceByCode(supabase, editionCode);
  if (!ws.ok) return ws;

  const { data: snapData, error: snapErr } = await supabase.rpc(
    "get_edition_handoff_consistent_snapshot",
    { p_edition_id: ws.data.edition.id },
  );
  if (snapErr) return mapPgErrorToScriptsError(snapErr);

  const snap = snapData as ConsistentHandoffSnapshotRaw;
  const newsSelMap = new Map(
    snap.newsSelectionApprovals.map((n) => [n.news_item_id, Boolean(n.is_active)]),
  );
  const verifByNews = new Map(
    snap.verificationReports.map((v) => [v.news_item_id, v.verification_status]),
  );
  const updatesByNews = new Map<string, string[]>();
  for (const u of snap.pendingCriticalUpdates) {
    const arr = updatesByNews.get(u.news_item_id) ?? [];
    arr.push(u.id);
    updatesByNews.set(u.news_item_id, arr);
  }
  const corrByNews = new Map<string, string[]>();
  for (const c of snap.openCorrections) {
    const arr = corrByNews.get(c.news_item_id) ?? [];
    arr.push(c.id);
    corrByNews.set(c.news_item_id, arr);
  }

  const newsById = new Map<string, DbNewsValidationRecord>();
  for (const seg of snap.segments) {
    if (seg.news_item_id && !newsById.has(seg.news_item_id)) {
      newsById.set(seg.news_item_id, {
        newsItemId: seg.news_item_id,
        isTragic: Boolean(seg.news_is_tragic),
        selectionGate: seg.news_selection_gate ?? "awaiting_approval",
        selectionApprovalActive: newsSelMap.get(seg.news_item_id) ?? false,
        lifecycleStatus: seg.news_lifecycle_status ?? "detected",
        dossierId: seg.dossier_id,
        dossierEditorialStatus: seg.dossier_editorial_status,
        dossierCurrentVersionNumber: seg.dossier_current_version_number,
        dossierCurrentVersionSha256: seg.dossier_current_version_sha256,
        verificationStatus: verifByNews.get(seg.news_item_id) ?? null,
        pendingCriticalUpdateProposalIds: updatesByNews.get(seg.news_item_id) ?? [],
        openCorrectionIds: corrByNews.get(seg.news_item_id) ?? [],
      });
    }
  }

  const sourcesById = new Map<string, DbSourceRecord>(
    snap.dossierSources.map((s) => [
      s.id,
      {
        id: s.id,
        dossierId: s.dossier_id,
        newsItemId: s.news_item_id,
        sourceName: s.source_name,
        sourceUrl: s.source_url,
        excerpt: s.excerpt ?? "",
      },
    ]),
  );

  const rawClaims = (snap as unknown as {
    dossierClaims?: Array<{
      id: string;
      dossier_id: string;
      news_item_id: string;
      classification: DbClaimRecord["classification"];
      verification_status: DbClaimRecord["verificationStatus"];
    }>;
  }).dossierClaims ?? [];

  const claimsById = new Map<string, DbClaimRecord>(
    rawClaims.map((c) => [
      c.id,
      {
        id: c.id,
        dossierId: c.dossier_id,
        newsItemId: c.news_item_id,
        classification: c.classification,
        verificationStatus: c.verification_status,
      },
    ]),
  );

  const rawEvidences = (snap as unknown as {
    dossierEvidences?: Array<{
      id: string;
      dossier_id: string;
      news_item_id: string;
      source_id: string;
      claim_id: string | null;
      review_status: DbEvidenceRecord["reviewStatus"];
    }>;
  }).dossierEvidences ?? [];

  const evidencesById = new Map<string, DbEvidenceRecord>(
    rawEvidences.map((e) => [
      e.id,
      {
        id: e.id,
        dossierId: e.dossier_id,
        newsItemId: e.news_item_id,
        sourceId: e.source_id,
        claimId: e.claim_id,
        reviewStatus: e.review_status,
      },
    ]),
  );

  const { data: proposals } = await supabase
    .from("rundown_coverage_proposals")
    .select("id")
    .eq("approval_gate", "approved");

  const dbCtx: ScriptValidationDbContext = {
    edition: {
      id: ws.data.edition.id,
      code: ws.data.edition.code,
      editionType: ws.data.edition.editionType,
      targetDurationSec: ws.data.edition.targetDurationSec,
    },
    rundownSegments: snap.segments.map((s) => ({
      id: s.id,
      position: s.position,
      slotRole: s.slot_role,
      targetDurationSec: s.target_duration_sec,
      newsItemId: s.news_item_id,
      characterCode: s.character_code,
      characterVersionId: s.character_version_id,
      cameoCharacterVersionId: s.cameo_character_version_id,
      coverageMode: s.coverage_mode,
      coverageSectionKey: s.coverage_section_key as RundownSectionKey | null,
    })),
    newsById,
    sourcesById,
    claimsById,
    evidencesById,
    approvedCoverageProposalIds: new Set(
      (proposals ?? []).map((p) => String((p as { id: string }).id)),
    ),
  };

  const validation = validateScriptBodyAgainstContext(rawScriptBody, dbCtx);
  if (!validation.valid) {
    const firstErr = validation.errors[0];
    return {
      ok: false,
      statusCode: firstErr?.httpStatus ?? 422,
      code: firstErr?.code ?? "VALIDATION_ERROR",
      message: firstErr?.message ?? "El guion contiene errores de validación editorial.",
      issues: validation.errors,
    };
  }

  const contentSha256 = computeCanonicalJsonSha256(rawScriptBody);
  const { data: svRow, error: svErr } = await supabase.rpc(
    "create_next_script_version",
    {
      p_edition_id: ws.data.edition.id,
      p_expected_parent_version_id: expectedParentVersionId,
      p_script_body: rawScriptBody,
      p_content_sha256: contentSha256,
      p_produced_by_job_id: null,
    },
  );

  if (svErr) return mapPgErrorToScriptsError(svErr);
  return {
    ok: true,
    data: mapScriptVersionRow(svRow as Record<string, unknown>),
    warnings: validation.warnings,
  };
}

export async function getEditionScriptHandoffByCode(
  supabase: ScriptsSupabaseClient,
  editionCode: string,
  options?: { nowIso?: string },
): Promise<ScriptsServiceResult<EditionScriptHandoffV1>> {
  const { data: edRow, error: edErr } = await supabase
    .from("editions")
    .select("id")
    .eq("code", editionCode)
    .maybeSingle();

  if (edErr) return mapPgErrorToScriptsError(edErr);
  if (!edRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "EDITION_NOT_FOUND",
      message: `Edición ${editionCode} no encontrada.`,
    };
  }

  const editionId = String((edRow as { id: string }).id);
  const { data: snapData, error: snapErr } = await supabase.rpc(
    "get_edition_handoff_consistent_snapshot",
    { p_edition_id: editionId },
  );

  if (snapErr) return mapPgErrorToScriptsError(snapErr);

  try {
    const handoff = buildEditionScriptHandoffV1(
      snapData as ConsistentHandoffSnapshotRaw,
      {
        nowIso: options?.nowIso,
        storageIsProductive: false,
      },
    );
    return { ok: true, data: handoff };
  } catch (err) {
    if (err instanceof HandoffBuildError) {
      return {
        ok: false,
        statusCode: err.httpStatus,
        code: err.code,
        message: err.message,
      };
    }
    throw err;
  }
}

export interface EditionCatalogCharacterVersion {
  id: string;
  versionNumber: number;
  approvalGate: string;
  isActiveVersion: boolean;
}

export interface EditionCatalogCharacter {
  id: string;
  code: OfficialCharacterCode;
  name: string;
  canonicalSectionKey: CanonicalCharacterSectionKey;
  isOpenerCloser: boolean;
  canPresentTragicNews: boolean;
  initialGovernanceComplete: boolean;
  activeVersionId: string | null;
  versions: EditionCatalogCharacterVersion[];
}

export interface EditionCatalogNewsItem {
  newsItemId: string;
  title: string;
  summary: string;
  regionScope: string | null;
  suggestedSectionKey: string | null;
  isTragic: boolean;
  selectionGate: string;
  lifecycleStatus: string;
  dossierId: string | null;
  dossierCode: string | null;
  dossierEditorialStatus: string | null;
  verificationStatus: ScriptVerificationStatus | null;
}

export interface EditionCatalogCoverageProposal {
  id: string;
  sectionKey: string;
  proposedAction: string;
  rationale: string;
  approvalGate: string;
  createdAt: string;
}

export interface EditionWorkspaceCatalogs {
  characters: EditionCatalogCharacter[];
  eligibleNews: EditionCatalogNewsItem[];
  approvedCoverageProposals: EditionCatalogCoverageProposal[];
}

export async function getEditionWorkspaceCatalogs(
  supabase: ScriptsSupabaseClient,
): Promise<ScriptsServiceResult<EditionWorkspaceCatalogs>> {
  const [charsRes, versionsRes, newsRes, dossiersRes, verifRes, proposalsRes] =
    await Promise.all([
      supabase
        .from("characters")
        .select(
          "id, code, name, section_key, is_opener_closer, can_present_tragic_news, initial_governance_complete, active_version_id",
        )
        .eq("is_official", true)
        .eq("is_active", true)
        .order("code", { ascending: true }),
      supabase
        .from("character_versions")
        .select("id, character_id, version_number, approval_gate")
        .order("version_number", { ascending: false }),
      supabase
        .from("news_items")
        .select(
          "id, title, summary, region_scope, suggested_section_key, is_tragic, selection_gate, lifecycle_status",
        )
        .eq("selection_gate", "approved")
        .neq("lifecycle_status", "discarded")
        .order("created_at", { ascending: false })
        .limit(80),
      supabase
        .from("editorial_dossiers")
        .select("id, dossier_code, news_item_id, editorial_status")
        .neq("editorial_status", "archived")
        .limit(120),
      supabase
        .from("dossier_verification_reports")
        .select("news_item_id, verification_status, created_at")
        .order("created_at", { ascending: false })
        .limit(120),
      supabase
        .from("rundown_coverage_proposals")
        .select("id, section_key, coverage_reason, duration_reduction_proposal, approval_gate, created_at")
        .eq("approval_gate", "approved")
        .order("created_at", { ascending: false })
        .limit(30),
    ]);

  if (charsRes.error) return mapPgErrorToScriptsError(charsRes.error);
  if (versionsRes.error) return mapPgErrorToScriptsError(versionsRes.error);
  if (newsRes.error) return mapPgErrorToScriptsError(newsRes.error);
  if (dossiersRes.error) return mapPgErrorToScriptsError(dossiersRes.error);
  if (verifRes.error) return mapPgErrorToScriptsError(verifRes.error);
  if (proposalsRes.error) return mapPgErrorToScriptsError(proposalsRes.error);

  const versionsByChar = new Map<
    string,
    Array<{ id: string; versionNumber: number; approvalGate: string }>
  >();
  for (const row of (versionsRes.data ?? []) as Array<Record<string, unknown>>) {
    const charId = String(row.character_id);
    const list = versionsByChar.get(charId) ?? [];
    list.push({
      id: String(row.id),
      versionNumber: Number(row.version_number),
      approvalGate: String(row.approval_gate),
    });
    versionsByChar.set(charId, list);
  }

  const characters: EditionCatalogCharacter[] = (
    (charsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((row) => {
    const id = String(row.id);
    const activeVersionId = row.active_version_id
      ? String(row.active_version_id)
      : null;
    const versions = (versionsByChar.get(id) ?? []).map((v) => ({
      ...v,
      isActiveVersion: activeVersionId !== null && v.id === activeVersionId,
    }));
    return {
      id,
      code: String(row.code) as OfficialCharacterCode,
      name: String(row.name),
      canonicalSectionKey: String(row.section_key) as CanonicalCharacterSectionKey,
      isOpenerCloser: Boolean(row.is_opener_closer),
      canPresentTragicNews: Boolean(row.can_present_tragic_news),
      initialGovernanceComplete: Boolean(row.initial_governance_complete),
      activeVersionId,
      versions,
    };
  });

  const dossierByNews = new Map<
    string,
    { id: string; code: string; editorialStatus: string }
  >();
  for (const row of (dossiersRes.data ?? []) as Array<Record<string, unknown>>) {
    const newsId = String(row.news_item_id);
    if (!dossierByNews.has(newsId)) {
      dossierByNews.set(newsId, {
        id: String(row.id),
        code: String(row.dossier_code),
        editorialStatus: String(row.editorial_status),
      });
    }
  }

  const verifByNews = new Map<string, ScriptVerificationStatus>();
  for (const row of (verifRes.data ?? []) as Array<Record<string, unknown>>) {
    const newsId = String(row.news_item_id);
    if (!verifByNews.has(newsId) && row.verification_status) {
      verifByNews.set(
        newsId,
        String(row.verification_status) as ScriptVerificationStatus,
      );
    }
  }

  const eligibleNews: EditionCatalogNewsItem[] = (
    (newsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((row) => {
    const newsItemId = String(row.id);
    const dossier = dossierByNews.get(newsItemId) ?? null;
    return {
      newsItemId,
      title: String(row.title),
      summary: row.summary ? String(row.summary) : "",
      regionScope: row.region_scope ? String(row.region_scope) : null,
      suggestedSectionKey: row.suggested_section_key
        ? String(row.suggested_section_key)
        : null,
      isTragic: Boolean(row.is_tragic),
      selectionGate: String(row.selection_gate),
      lifecycleStatus: String(row.lifecycle_status),
      dossierId: dossier?.id ?? null,
      dossierCode: dossier?.code ?? null,
      dossierEditorialStatus: dossier?.editorialStatus ?? null,
      verificationStatus: verifByNews.get(newsItemId) ?? null,
    };
  });

  const approvedCoverageProposals: EditionCatalogCoverageProposal[] = (
    (proposalsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((row) => {
    const reduction = row.duration_reduction_proposal && typeof row.duration_reduction_proposal === "object"
      ? row.duration_reduction_proposal as {
          duracion_original_sec?: number;
          duracion_resultante_sec?: number;
          segundos_liberados?: number;
        }
      : null;
    return {
      id: String(row.id),
      sectionKey: String(row.section_key),
      proposedAction: reduction
        ? `Reducir de ${reduction.duracion_original_sec ?? "?"}s a ${reduction.duracion_resultante_sec ?? "?"}s (${reduction.segundos_liberados ?? "?"}s liberados)`
        : "Sin reducción de duración propuesta",
      rationale: String(row.coverage_reason),
      approvalGate: String(row.approval_gate),
      createdAt: String(row.created_at),
    };
  });

  return {
    ok: true,
    data: {
      characters,
      eligibleNews,
      approvedCoverageProposals,
    },
  };
}

export async function generateDeterministicDraftForEdition(
  supabase: ScriptsSupabaseClient,
  editionCode: string,
  options?: { changeReason?: string },
): Promise<ScriptsServiceResult<DeterministicDraftOutput>> {
  const ws = await getEditionWorkspaceByCode(supabase, editionCode);
  if (!ws.ok) return ws;

  if (ws.data.segments.length === 0) {
    return {
      ok: false,
      statusCode: 422,
      code: "RUNDOWN_EMPTY",
      message:
        "Agrega al menos un segmento en la escaleta antes de generar el borrador de guion.",
    };
  }

  const { data: snapData, error: snapErr } = await supabase.rpc(
    "get_edition_handoff_consistent_snapshot",
    { p_edition_id: ws.data.edition.id },
  );
  if (snapErr) return mapPgErrorToScriptsError(snapErr);

  const snap = snapData as ConsistentHandoffSnapshotRaw;
  const newsIds = Array.from(
    new Set(
      snap.segments
        .map((s) => s.news_item_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const dossierIds = Array.from(
    new Set(
      snap.segments
        .map((s) => s.dossier_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [newsRowsRes, sourceRowsRes, claimRowsRes, evidenceRowsRes] =
    await Promise.all([
      newsIds.length > 0
        ? supabase
            .from("news_items")
            .select("id, title, summary")
            .in("id", newsIds)
        : Promise.resolve({ data: [], error: null }),
      dossierIds.length > 0
        ? supabase
            .from("editorial_dossier_sources")
            .select(
              "id, dossier_id, news_item_id, source_name, source_url, consulted_at, excerpt, reliability_tier",
            )
            .in("dossier_id", dossierIds)
            .order("consulted_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      dossierIds.length > 0
        ? supabase
            .from("editorial_dossier_claims")
            .select(
              "id, dossier_id, news_item_id, claim_text, classification, attribution, verification_status",
            )
            .in("dossier_id", dossierIds)
            .order("created_at", { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      dossierIds.length > 0
        ? supabase
            .from("editorial_dossier_evidences")
            .select(
              "id, dossier_id, news_item_id, source_id, claim_id, evidence_type, excerpt_or_data, review_status, media_asset_id",
            )
            .in("dossier_id", dossierIds)
            .order("created_at", { ascending: true })
        : Promise.resolve({ data: [], error: null }),
    ]);

  if (newsRowsRes.error) return mapPgErrorToScriptsError(newsRowsRes.error);
  if (sourceRowsRes.error) return mapPgErrorToScriptsError(sourceRowsRes.error);
  if (claimRowsRes.error) return mapPgErrorToScriptsError(claimRowsRes.error);
  if (evidenceRowsRes.error)
    return mapPgErrorToScriptsError(evidenceRowsRes.error);

  const newsMetaById = new Map<string, { title: string; summary: string }>();
  for (const row of (newsRowsRes.data ?? []) as Array<Record<string, unknown>>) {
    newsMetaById.set(String(row.id), {
      title: String(row.title),
      summary: row.summary ? String(row.summary) : "",
    });
  }

  const sourcesByDossier = new Map<
    string,
    NonNullable<DeterministicDraftSegmentInput["news"]>["sources"]
  >();
  for (const row of (sourceRowsRes.data ?? []) as Array<Record<string, unknown>>) {
    const excerpt = typeof row.excerpt === "string" ? row.excerpt.trim() : "";
    if (!excerpt) continue;
    const dossierId = String(row.dossier_id);
    const list = sourcesByDossier.get(dossierId) ?? [];
    list.push({
      sourceId: String(row.id),
      sourceName: String(row.source_name),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      consultedAt: row.consulted_at
        ? String(row.consulted_at)
        : new Date().toISOString(),
      excerpt,
      reliabilityTier: (row.reliability_tier
        ? String(row.reliability_tier)
        : "standard") as SourceReliabilityTier,
    });
    sourcesByDossier.set(dossierId, list);
  }

  const claimsByDossier = new Map<
    string,
    NonNullable<DeterministicDraftSegmentInput["news"]>["claims"]
  >();
  for (const row of (claimRowsRes.data ?? []) as Array<Record<string, unknown>>) {
    const dossierId = String(row.dossier_id);
    const list = claimsByDossier.get(dossierId) ?? [];
    list.push({
      id: String(row.id),
      claimText: String(row.claim_text),
      classification: String(row.classification) as NonNullable<
        DeterministicDraftSegmentInput["news"]
      >["claims"][number]["classification"],
      attribution: row.attribution ? String(row.attribution) : null,
      verificationStatus: String(row.verification_status) as NonNullable<
        DeterministicDraftSegmentInput["news"]
      >["claims"][number]["verificationStatus"],
    });
    claimsByDossier.set(dossierId, list);
  }

  const evidencesByDossier = new Map<
    string,
    NonNullable<DeterministicDraftSegmentInput["news"]>["evidences"]
  >();
  for (const row of (evidenceRowsRes.data ?? []) as Array<
    Record<string, unknown>
  >) {
    const excerptOrData =
      typeof row.excerpt_or_data === "string" ? row.excerpt_or_data.trim() : "";
    if (!excerptOrData) continue;
    const dossierId = String(row.dossier_id);
    const list = evidencesByDossier.get(dossierId) ?? [];
    list.push({
      evidenceId: String(row.id),
      sourceId: String(row.source_id),
      claimId: row.claim_id ? String(row.claim_id) : null,
      evidenceType: String(row.evidence_type) as ScriptEvidenceType,
      excerptOrData,
      reviewStatus: String(row.review_status) as ScriptEvidenceReviewStatus,
      mediaAssetId: row.media_asset_id ? String(row.media_asset_id) : null,
    });
    evidencesByDossier.set(dossierId, list);
  }

  const verifByNews = new Map(
    snap.verificationReports.map((v) => [
      v.news_item_id,
      { id: v.id, status: v.verification_status },
    ]),
  );
  const updatesByNews = new Map<string, string[]>();
  for (const u of snap.pendingCriticalUpdates) {
    const list = updatesByNews.get(u.news_item_id) ?? [];
    list.push(u.id);
    updatesByNews.set(u.news_item_id, list);
  }
  const corrByNews = new Map<string, string[]>();
  for (const c of snap.openCorrections) {
    const list = corrByNews.get(c.news_item_id) ?? [];
    list.push(c.id);
    corrByNews.set(c.news_item_id, list);
  }
  const segNotesById = new Map(
    ws.data.segments.map((s) => [s.id, s.editorialNotes]),
  );

  const draftSegments: DeterministicDraftSegmentInput[] = snap.segments.map(
    (seg) => {
      const newsMeta = seg.news_item_id
        ? newsMetaById.get(seg.news_item_id) ?? null
        : null;
      const verif = seg.news_item_id
        ? verifByNews.get(seg.news_item_id) ?? null
        : null;
      const hasDossier = Boolean(seg.news_item_id && seg.dossier_id);

      return {
        rundownSegmentId: seg.id,
        position: seg.position,
        slotRole: seg.slot_role,
        sectionKey: seg.section_key as CanonicalCharacterSectionKey,
        coverageSectionKey: seg.coverage_section_key
          ? (seg.coverage_section_key as RundownSectionKey)
          : null,
        coverageMode: seg.coverage_mode as CoverageMode,
        characterCode: seg.character_code,
        characterVersionId: seg.character_version_id,
        cameoCharacterVersionId: seg.cameo_character_version_id,
        targetDurationSec: seg.target_duration_sec,
        editorialNotes: segNotesById.get(seg.id) ?? null,
        news: hasDossier
          ? {
              newsItemId: seg.news_item_id!,
              title: newsMeta?.title ?? `Noticia ${seg.news_item_id!.slice(0, 8)}`,
              summary: newsMeta?.summary ?? "",
              isTragic: Boolean(seg.news_is_tragic),
              selectionGate: seg.news_selection_gate ?? "approved",
              lifecycleStatus: seg.news_lifecycle_status ?? "selected",
              dossierId: seg.dossier_id!,
              dossierVersionId: null,
              dossierVersionNumber: seg.dossier_current_version_number ?? 1,
              dossierVersionSha256:
                seg.dossier_current_version_sha256 ?? "0".repeat(64),
              dossierEditorialStatus: seg.dossier_editorial_status ?? "open",
              verificationReportId: verif?.id ?? null,
              verificationStatus: verif?.status ?? null,
              evaluationId: null,
              coverageProposalId: null,
              pendingUpdateProposalIds: updatesByNews.get(seg.news_item_id!) ?? [],
              openCorrectionIds: corrByNews.get(seg.news_item_id!) ?? [],
              sources: sourcesByDossier.get(seg.dossier_id!) ?? [],
              claims: claimsByDossier.get(seg.dossier_id!) ?? [],
              evidences: evidencesByDossier.get(seg.dossier_id!) ?? [],
            }
          : null,
      };
    },
  );

  const draftInput: DeterministicDraftInput = {
    editionId: ws.data.edition.id,
    editionCode: ws.data.edition.code,
    editionTitle: ws.data.edition.title,
    editionType: ws.data.edition.editionType,
    targetDurationSec: ws.data.edition.targetDurationSec,
    changeReason:
      options?.changeReason?.trim() ||
      (ws.data.scriptVersions.length === 0
        ? "Borrador inicial determinista de guion (US-020)"
        : `Actualización de guion desde escaleta vigente (v${ws.data.scriptVersions[0].versionNumber + 1})`),
    segments: draftSegments,
    characterStates: snap.characterDoc06.map((c) => ({
      characterVersionId: c.character_version_id,
      doc06ActiveCount: c.active_doc06_areas_count,
      isProductionReady:
        c.is_active &&
        c.initial_governance_complete &&
        c.approval_gate === "approved" &&
        c.active_doc06_areas_count >= 4,
    })),
    sceneryStates: snap.sceneryVersions.map((sc) => ({
      sceneryVersionId: sc.scenery_version_id,
      specSha256: sc.spec_sha256,
      isApprovalActive: sc.is_approval_active,
    })),
  };

  const draft = generateDeterministicScriptDraft(draftInput);

  return {
    ok: true,
    data: draft,
  };
}

/**
 * Genera el borrador de guion con Gemini 2.5 Flash (`generateCapsuleScript`)
 * sobre la base determinista y registra tokens/costo en `cost_ledger` cuando se
 * ejecuta desde worker/cron sin bloquear la ejecución.
 */
export async function generateScriptDraftForEdition(
  supabase: ScriptsSupabaseClient,
  editionCode: string,
  options?: {
    changeReason?: string;
    useGemini?: boolean;
    actorType?: "admin" | "worker";
    productionJobId?: string | null;
    capsuleGenerator?: CapsuleScriptGeneratorFn;
  },
): Promise<ScriptsServiceResult<GeminiDraftOutput>> {
  const detRes = await generateDeterministicDraftForEdition(supabase, editionCode, {
    changeReason: options?.changeReason,
  });
  if (!detRes.ok) return detRes;

  if (options?.useGemini === false) {
    return {
      ok: true,
      data: {
        ...detRes.data,
        tokensUsed: 0,
      },
    };
  }

  const ws = await getEditionWorkspaceByCode(supabase, editionCode);
  if (!ws.ok) return ws;

  const { data: snapData, error: snapErr } = await supabase.rpc(
    "get_edition_handoff_consistent_snapshot",
    { p_edition_id: ws.data.edition.id },
  );
  if (snapErr) return mapPgErrorToScriptsError(snapErr);
  const snap = snapData as ConsistentHandoffSnapshotRaw;

  const newsIds = Array.from(
    new Set(
      snap.segments
        .map((s) => s.news_item_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const dossierIds = Array.from(
    new Set(
      snap.segments
        .map((s) => s.dossier_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const [newsRowsRes, sourceRowsRes, claimRowsRes, evidenceRowsRes] =
    await Promise.all([
      newsIds.length > 0
        ? supabase.from("news_items").select("id, title, summary").in("id", newsIds)
        : Promise.resolve({ data: [], error: null }),
      dossierIds.length > 0
        ? supabase
            .from("editorial_dossier_sources")
            .select(
              "id, dossier_id, news_item_id, source_name, source_url, consulted_at, excerpt, reliability_tier",
            )
            .in("dossier_id", dossierIds)
            .order("consulted_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      dossierIds.length > 0
        ? supabase
            .from("editorial_dossier_claims")
            .select(
              "id, dossier_id, news_item_id, claim_text, classification, attribution, verification_status",
            )
            .in("dossier_id", dossierIds)
            .order("created_at", { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      dossierIds.length > 0
        ? supabase
            .from("editorial_dossier_evidences")
            .select(
              "id, dossier_id, news_item_id, claim_id, source_id, evidence_type, review_status, excerpt_or_data, media_asset_id",
            )
            .in("dossier_id", dossierIds)
            .order("created_at", { ascending: true })
        : Promise.resolve({ data: [], error: null }),
    ]);

  const newsMetaById = new Map(
    ((newsRowsRes.data ?? []) as Array<{ id: string; title: string; summary: string }>).map(
      (n) => [n.id, n],
    ),
  );
  const sourcesByDossier = new Map<string, DeterministicDraftSegmentInput["news"] extends infer N ? N extends { sources: infer S } ? S : never : never>();
  for (const s of (sourceRowsRes.data ?? []) as Array<Record<string, unknown>>) {
    const did = String(s.dossier_id);
    const list = sourcesByDossier.get(did) ?? [];
    list.push({
      sourceId: String(s.id),
      sourceName: String(s.source_name ?? ""),
      sourceUrl: String(s.source_url ?? ""),
      consultedAt: String(s.consulted_at ?? ""),
      excerpt: String(s.excerpt ?? ""),
      reliabilityTier: (s.reliability_tier ?? "standard") as "high" | "standard" | "requires_corroboration",
    });
    sourcesByDossier.set(did, list);
  }
  // Fix type annotations using SourceReliabilityTier and ScriptEvidenceRefV1 fields
  const claimsByDossier = new Map<string, NonNullable<DeterministicDraftSegmentInput["news"]>["claims"]>();
  for (const c of (claimRowsRes.data ?? []) as Array<Record<string, unknown>>) {
    const did = String(c.dossier_id);
    const list = claimsByDossier.get(did) ?? [];
    list.push({
      id: String(c.id),
      claimText: String(c.claim_text ?? ""),
      classification: c.classification as NonNullable<DeterministicDraftSegmentInput["news"]>["claims"][number]["classification"],
      attribution: c.attribution ? String(c.attribution) : null,
      verificationStatus: c.verification_status as NonNullable<DeterministicDraftSegmentInput["news"]>["claims"][number]["verificationStatus"],
    });
    claimsByDossier.set(did, list);
  }
  const evidencesByDossier = new Map<string, NonNullable<DeterministicDraftSegmentInput["news"]>["evidences"]>();
  for (const e of (evidenceRowsRes.data ?? []) as Array<Record<string, unknown>>) {
    const did = String(e.dossier_id);
    const list = evidencesByDossier.get(did) ?? [];
    list.push({
      evidenceId: String(e.id),
      claimId: e.claim_id ? String(e.claim_id) : null,
      sourceId: String(e.source_id),
      evidenceType: e.evidence_type as NonNullable<DeterministicDraftSegmentInput["news"]>["evidences"][number]["evidenceType"],
      reviewStatus: e.review_status as NonNullable<DeterministicDraftSegmentInput["news"]>["evidences"][number]["reviewStatus"],
      excerptOrData: String(e.excerpt_or_data ?? ""),
      mediaAssetId: e.media_asset_id ? String(e.media_asset_id) : null,
    });
    evidencesByDossier.set(did, list);
  }

  const verifByNews = new Map(
    snap.verificationReports.map((v) => [
      v.news_item_id,
      { id: v.id, status: v.verification_status },
    ]),
  );
  const updatesByNews = new Map<string, string[]>();
  for (const u of snap.pendingCriticalUpdates) {
    const list = updatesByNews.get(u.news_item_id) ?? [];
    list.push(u.id);
    updatesByNews.set(u.news_item_id, list);
  }
  const corrByNews = new Map<string, string[]>();
  for (const c of snap.openCorrections) {
    const list = corrByNews.get(c.news_item_id) ?? [];
    list.push(c.id);
    corrByNews.set(c.news_item_id, list);
  }
  const segNotesById = new Map(
    ws.data.segments.map((s) => [s.id, s.editorialNotes]),
  );

  const draftSegments: DeterministicDraftSegmentInput[] = snap.segments.map((seg) => {
    const newsMeta = seg.news_item_id ? newsMetaById.get(seg.news_item_id) ?? null : null;
    const verif = seg.news_item_id ? verifByNews.get(seg.news_item_id) ?? null : null;
    const hasDossier = Boolean(seg.news_item_id && seg.dossier_id);
    return {
      rundownSegmentId: seg.id,
      position: seg.position,
      slotRole: seg.slot_role,
      sectionKey: seg.section_key as CanonicalCharacterSectionKey,
      coverageSectionKey: seg.coverage_section_key
        ? (seg.coverage_section_key as RundownSectionKey)
        : null,
      coverageMode: seg.coverage_mode as CoverageMode,
      characterCode: seg.character_code,
      characterVersionId: seg.character_version_id,
      cameoCharacterVersionId: seg.cameo_character_version_id,
      targetDurationSec: seg.target_duration_sec,
      editorialNotes: segNotesById.get(seg.id) ?? null,
      news: hasDossier
        ? {
            newsItemId: seg.news_item_id!,
            title: newsMeta?.title ?? `Noticia ${seg.news_item_id!.slice(0, 8)}`,
            summary: newsMeta?.summary ?? "",
            isTragic: Boolean(seg.news_is_tragic),
            selectionGate: seg.news_selection_gate ?? "approved",
            lifecycleStatus: seg.news_lifecycle_status ?? "selected",
            dossierId: seg.dossier_id!,
            dossierVersionId: null,
            dossierVersionNumber: seg.dossier_current_version_number ?? 1,
            dossierVersionSha256: seg.dossier_current_version_sha256 ?? "0".repeat(64),
            dossierEditorialStatus: seg.dossier_editorial_status ?? "open",
            verificationReportId: verif?.id ?? null,
            verificationStatus: verif?.status ?? null,
            evaluationId: null,
            coverageProposalId: null,
            pendingUpdateProposalIds: updatesByNews.get(seg.news_item_id!) ?? [],
            openCorrectionIds: corrByNews.get(seg.news_item_id!) ?? [],
            sources: sourcesByDossier.get(seg.dossier_id!) ?? [],
            claims: claimsByDossier.get(seg.dossier_id!) ?? [],
            evidences: evidencesByDossier.get(seg.dossier_id!) ?? [],
          }
        : null,
    };
  });

  const draft = await generateScriptDraftWithGemini(
    {
      editionId: ws.data.edition.id,
      editionCode: ws.data.edition.code,
      editionTitle: ws.data.edition.title,
      editionType: ws.data.edition.editionType,
      targetDurationSec: ws.data.edition.targetDurationSec,
      changeReason:
        options?.changeReason?.trim() ||
        (ws.data.scriptVersions.length === 0
          ? "Borrador inicial asistido de guion (Gemini 2.5 Flash)"
          : `Actualización de guion desde escaleta vigente (v${ws.data.scriptVersions[0].versionNumber + 1})`),
      segments: draftSegments,
      characterStates: snap.characterDoc06.map((c) => ({
        characterVersionId: c.character_version_id,
        doc06ActiveCount: c.active_doc06_areas_count,
        isProductionReady:
          c.is_active &&
          c.initial_governance_complete &&
          c.approval_gate === "approved" &&
          c.active_doc06_areas_count >= 4,
      })),
      sceneryStates: snap.sceneryVersions.map((sc) => ({
        sceneryVersionId: sc.scenery_version_id,
        specSha256: sc.spec_sha256,
        isApprovalActive: sc.is_approval_active,
      })),
    },
    {
      useGemini: options?.useGemini,
      capsuleGenerator: options?.capsuleGenerator,
    },
  );

  if (
    options?.actorType === "worker" &&
    (draft.costUsd > 0 || draft.tokensUsed > 0)
  ) {
    try {
      const { data: providers } = await supabase
        .from("provider_configs")
        .select("id, provider_code, capability, priority_order, is_active")
        .eq("is_active", true)
        .in("capability", ["text", "research"])
        .order("priority_order", { ascending: true })
        .limit(10);

      const providerList = (providers ?? []) as Array<{
        id: string;
        provider_code: string;
      }>;
      const matchedProvider =
        providerList.find((p) => p.provider_code === draft.providerCode) ??
        providerList[0];

      await recordCostLedgerNonBlocking(
        supabase as unknown as {
          from: (table: string) => {
            insert: (row: Record<string, unknown>) => PromiseLike<{ error?: unknown }>;
          };
        },
        {
          providerConfigId: matchedProvider?.id,
          editionId: ws.data.edition.id,
          productionJobId: options.productionJobId ?? null,
          processType: "script_generation",
          usageUnits: draft.tokensUsed,
          unitType: "tokens",
          costUsd: draft.costUsd,
        },
      );
    } catch {
      // Registro en cost_ledger no bloquea la generación del guion.
    }
  }

  return {
    ok: true,
    data: draft,
  };
}
