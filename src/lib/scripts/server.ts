import "server-only";
import { computeCanonicalJsonSha256 } from "@/lib/crypto/hash";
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
  EditionRecord,
  EditionScriptHandoffV1,
  OfficialCharacterCode,
  RundownSegmentRecord,
  RundownTimelineResult,
  ScriptBodyV1,
  ScriptValidationIssue,
  ScriptVersionRecord,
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
