import "server-only";
import { assertServerEnvironment } from "@/lib/env.server";
import { assertHumanDossierEditor } from "@/lib/dossier/rules";
import {
  createDossierVersion,
  type DbAdminProfileMinimalRow,
  type DbCapsuleMinimalRow,
  type DbCapsuleVersionMinimalRow,
  type DbDeliverableMinimalRow,
  type DbDossierSourceRow,
  type DbDossierVersionRow,
  type DbEditionMinimalRow,
  type DbEditorialDossierRow,
  type DbNewsItemRow,
  type DbPublicationMinimalRow,
  type DbPublicationTargetMinimalRow,
  type DbRundownSegmentRow,
  type DbScriptVersionMinimalRow,
  type DossierServiceResult,
  type DossierSupabaseClient,
} from "@/lib/dossier/server";
import type { DossierActor } from "@/lib/dossier/types";
import {
  DEFAULT_UPDATE_MONITOR_POLICY,
  PropuestaCorreccionSchema,
  UPDATE_MONITOR_ENGINE_VERSION,
  analyzeEditorialUpdate,
  decideUpdateProposalSchema,
  monitorUpdateRequestSchema,
  updateMonitorPolicySchema,
  type AffectedPublicationRef,
  type AffectedVersionsSummary,
  type DecideUpdateProposalInput,
  type EditorialUpdateKind,
  type EditorialUpdateProposalRecord,
  type MonitorUpdateRequestInput,
  type PropuestaCorreccion,
  type UpdateDiffEntry,
  type UpdateImpactLevel,
  type UpdateMonitorPolicyInput,
  type UpdateMonitorPolicyRecord,
  type UpdateProposalStatus,
} from "@/lib/dossier/updates";

export interface DbUpdateMonitorPolicyRow {
  id: string;
  version_number: number;
  is_active: boolean;
  min_relevance_score: number;
  monitored_lifecycle_statuses: string[] | null;
  auto_flag_source_corrections: boolean;
  change_reason: string;
  created_by: string | null;
  created_at: string;
}

export interface DbEditorialUpdateProposalRow {
  id: string;
  dossier_id: string;
  news_item_id: string;
  policy_id: string;
  policy_version: number;
  monitored_lifecycle_status: string;
  update_kind: EditorialUpdateKind;
  impact_level: UpdateImpactLevel;
  relevance_score: number;
  proposal_status: UpdateProposalStatus;
  dismissal_reason: string | null;
  source_name: string;
  source_url: string;
  consulted_at: string;
  is_original_source_correction: boolean;
  before_snapshot: Record<string, unknown> | null;
  proposed_after_snapshot: Record<string, unknown> | null;
  diff_entries: unknown;
  affected_publications: unknown;
  affected_versions_summary: Record<string, unknown> | null;
  proposal_payload: Record<string, unknown> | null;
  provider_config_id: string | null;
  provider_code: string;
  model_name: string;
  cost_usd: number | string;
  detected_by_actor_type: "admin" | "worker" | "ai";
  detected_by_admin_id: string | null;
  detected_by_job_id: string | null;
  decision_notes: string | null;
  decided_by_admin_id: string | null;
  decided_at: string | null;
  applied_version_id: string | null;
  editorial_correction_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DbProviderMinimalRow {
  id: string;
  capability: string;
  provider_code: string;
  priority_order: number;
  is_active: boolean;
}

export type UpdateLlmComparator = (params: {
  baseProposal: PropuestaCorreccion;
}) => Promise<{
  proposal: PropuestaCorreccion;
  providerCode: string;
  modelName: string;
  costUsd: number;
}>;

export interface MonitorUpdatesOptions {
  productionJobId?: string | null;
  llmComparator?: UpdateLlmComparator;
  now?: () => Date;
}

export interface MonitorUpdateResult {
  proposal: EditorialUpdateProposalRecord;
  propuestaCorreccion: PropuestaCorreccion;
}

export interface DecideUpdateResult {
  proposal: EditorialUpdateProposalRecord;
  createdVersion: DbDossierVersionRow | null;
  editorialCorrectionId: string | null;
}

export function mapUpdateMonitorPolicyRow(
  row: DbUpdateMonitorPolicyRow,
): UpdateMonitorPolicyRecord {
  return {
    id: row.id,
    versionNumber: row.version_number,
    isActive: row.is_active,
    minRelevanceScore: Number(
      row.min_relevance_score ?? DEFAULT_UPDATE_MONITOR_POLICY.minRelevanceScore,
    ),
    monitoredLifecycleStatuses:
      row.monitored_lifecycle_statuses && row.monitored_lifecycle_statuses.length > 0
        ? row.monitored_lifecycle_statuses
        : [...DEFAULT_UPDATE_MONITOR_POLICY.monitoredLifecycleStatuses],
    autoFlagSourceCorrections: Boolean(row.auto_flag_source_corrections),
    changeReason: row.change_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export function mapUpdateProposalRow(
  row: DbEditorialUpdateProposalRow,
  adminNames: Map<string, string>,
  versionNumbersById?: Map<string, number>,
): EditorialUpdateProposalRecord {
  const before = (row.before_snapshot ?? {}) as Record<string, unknown>;
  const after = (row.proposed_after_snapshot ?? {}) as Record<string, unknown>;
  const summary = (row.affected_versions_summary ?? {}) as Record<string, unknown>;

  const detectedByLabel =
    row.detected_by_actor_type === "admin" && row.detected_by_admin_id
      ? adminNames.get(row.detected_by_admin_id) ?? "Administrador editorial"
      : row.detected_by_actor_type === "worker"
        ? `Monitor automatizado${row.detected_by_job_id ? ` (${row.detected_by_job_id.slice(0, 8)}…)` : ""}`
        : `Agente IA (${row.provider_code})`;

  return {
    id: row.id,
    dossierId: row.dossier_id,
    newsItemId: row.news_item_id,
    policyId: row.policy_id,
    policyVersion: row.policy_version,
    monitoredLifecycleStatus: row.monitored_lifecycle_status,
    updateKind: row.update_kind,
    impactLevel: row.impact_level,
    relevanceScore: row.relevance_score,
    proposalStatus: row.proposal_status,
    dismissalReason: row.dismissal_reason,
    sourceName: row.source_name,
    sourceUrl: row.source_url,
    consultedAt: row.consulted_at,
    isOriginalSourceCorrection: row.is_original_source_correction,
    beforeSnapshot: {
      versionNumber: Number(before.version_number ?? before.versionNumber ?? 1),
      title: String(before.title ?? ""),
      summary: String(before.summary ?? ""),
      contextNotes:
        (before.context_notes as string | null | undefined) ??
        (before.contextNotes as string | null | undefined) ??
        null,
      contentSha256: String(before.content_sha256 ?? before.contentSha256 ?? ""),
    },
    proposedAfterSnapshot: {
      title: String(after.title ?? ""),
      summary: String(after.summary ?? ""),
      contextNotes:
        (after.context_notes as string | null | undefined) ??
        (after.contextNotes as string | null | undefined) ??
        null,
    },
    diffEntries: Array.isArray(row.diff_entries)
      ? (row.diff_entries as UpdateDiffEntry[])
      : [],
    affectedPublications: Array.isArray(row.affected_publications)
      ? (row.affected_publications as AffectedPublicationRef[])
      : [],
    affectedVersionsSummary: {
      edition_ids: Array.isArray(summary.edition_ids) ? (summary.edition_ids as string[]) : [],
      edition_codes: Array.isArray(summary.edition_codes) ? (summary.edition_codes as string[]) : [],
      script_version_ids: Array.isArray(summary.script_version_ids)
        ? (summary.script_version_ids as string[])
        : [],
      capsule_ids: Array.isArray(summary.capsule_ids) ? (summary.capsule_ids as string[]) : [],
      capsule_version_ids: Array.isArray(summary.capsule_version_ids)
        ? (summary.capsule_version_ids as string[])
        : [],
      deliverable_version_ids: Array.isArray(summary.deliverable_version_ids)
        ? (summary.deliverable_version_ids as string[])
        : [],
      publication_channels: Array.isArray(summary.publication_channels)
        ? (summary.publication_channels as string[])
        : [],
    },
    providerCode: row.provider_code,
    modelName: row.model_name,
    costUsd: Number(row.cost_usd ?? 0),
    detectedByActorType: row.detected_by_actor_type,
    detectedByLabel,
    decisionNotes: row.decision_notes,
    decidedByAdminId: row.decided_by_admin_id,
    decidedByName: row.decided_by_admin_id
      ? adminNames.get(row.decided_by_admin_id) ?? "Administrador editorial"
      : null,
    decidedAt: row.decided_at,
    appliedVersionId: row.applied_version_id,
    appliedVersionNumber:
      row.applied_version_id && versionNumbersById
        ? versionNumbersById.get(row.applied_version_id) ?? null
        : null,
    editorialCorrectionId: row.editorial_correction_id,
    createdAt: row.created_at,
  };
}

async function recordUpdateAuditBestEffort(
  client: DossierSupabaseClient,
  params: {
    actorType: "admin" | "worker";
    actorId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    versionRef: string;
    afterState?: Record<string, unknown>;
    reason: string;
  },
): Promise<void> {
  try {
    await client.from("audit_events").insert({
      actor_type: params.actorType,
      actor_id: params.actorType === "admin" ? params.actorId : null,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId,
      version_ref: params.versionRef,
      after_state: params.afterState ?? null,
      reason: params.reason,
    });
  } catch {
    // Auditoría secundaria best-effort.
  }
}

export async function listUpdateMonitorPolicies(
  client: DossierSupabaseClient,
): Promise<
  DossierServiceResult<{
    activePolicy: UpdateMonitorPolicyRecord | null;
    history: UpdateMonitorPolicyRecord[];
  }>
> {
  assertServerEnvironment("listUpdateMonitorPolicies");

  const res = await client
    .from("editorial_update_monitor_policies")
    .select(
      "id, version_number, is_active, min_relevance_score, monitored_lifecycle_statuses, auto_flag_source_corrections, change_reason, created_by, created_at",
    )
    .order("version_number", { ascending: false })
    .limit(50);

  if (res.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "UPDATE_POLICY_FETCH_FAILED",
      message:
        res.error.message ?? "No fue posible consultar las políticas de monitoreo.",
    };
  }

  const rows = (res.data ?? []) as DbUpdateMonitorPolicyRow[];
  const history = rows
    .map(mapUpdateMonitorPolicyRow)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const activePolicy = history.find((p) => p.isActive) ?? history[0] ?? null;

  return { ok: true, data: { activePolicy, history } };
}

export async function createUpdateMonitorPolicyVersion(
  client: DossierSupabaseClient,
  actor: DossierActor,
  rawInput: UpdateMonitorPolicyInput,
): Promise<DossierServiceResult<UpdateMonitorPolicyRecord>> {
  assertServerEnvironment("createUpdateMonitorPolicyVersion");

  const authCheck = assertHumanDossierEditor(actor);
  if (!authCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: authCheck.code,
      message: authCheck.message,
    };
  }

  const parsed = updateMonitorPolicySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ??
        "Configuración de umbral de relevancia inválida.",
    };
  }

  const existing = await listUpdateMonitorPolicies(client);
  if (!existing.ok) return existing;

  const { activePolicy, history } = existing.data;
  const nextVersion =
    history.reduce((max, item) => Math.max(max, item.versionNumber), 0) + 1;

  if (activePolicy) {
    const deactivate = await client
      .from("editorial_update_monitor_policies")
      .update({ is_active: false })
      .eq("id", activePolicy.id);

    if (deactivate.error) {
      return {
        ok: false,
        statusCode: deactivate.error.code === "42501" ? 403 : 500,
        code: "UPDATE_POLICY_DEACTIVATE_FAILED",
        message:
          deactivate.error.message ??
          "No fue posible desactivar la versión previa de política.",
      };
    }
  }

  const insertRes = await client
    .from("editorial_update_monitor_policies")
    .insert({
      version_number: nextVersion,
      is_active: true,
      min_relevance_score: parsed.data.minRelevanceScore,
      monitored_lifecycle_statuses:
        activePolicy?.monitoredLifecycleStatuses ?? [
          ...DEFAULT_UPDATE_MONITOR_POLICY.monitoredLifecycleStatuses,
        ],
      auto_flag_source_corrections: parsed.data.autoFlagSourceCorrections,
      change_reason: parsed.data.changeReason,
      created_by: authCheck.adminProfileId,
    })
    .select(
      "id, version_number, is_active, min_relevance_score, monitored_lifecycle_statuses, auto_flag_source_corrections, change_reason, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return {
      ok: false,
      statusCode: insertRes.error?.code === "42501" ? 403 : 500,
      code: "UPDATE_POLICY_CREATE_FAILED",
      message:
        insertRes.error?.message ??
        "No fue posible guardar la nueva política de monitoreo.",
    };
  }

  const created = mapUpdateMonitorPolicyRow(insertRes.data as DbUpdateMonitorPolicyRow);
  await recordUpdateAuditBestEffort(client, {
    actorType: "admin",
    actorId: authCheck.adminProfileId,
    action: "editorial.update_monitor_policy_updated",
    entityType: "editorial_update_monitor_policies",
    entityId: created.id,
    versionRef: `v${created.versionNumber}`,
    afterState: {
      minRelevanceScore: created.minRelevanceScore,
      autoFlagSourceCorrections: created.autoFlagSourceCorrections,
    },
    reason: created.changeReason,
  });

  return { ok: true, data: created };
}

/**
 * Identifica TODAS las publicaciones multicanal y versiones de producción afectadas por una noticia.
 */
async function collectAffectedProductionAndPublications(
  client: DossierSupabaseClient,
  newsItemId: string,
): Promise<{
  affectedPublications: AffectedPublicationRef[];
  affectedVersionsSummary: AffectedVersionsSummary;
}> {
  const segRes = await client
    .from("rundown_segments")
    .select("id, edition_id, position, slot_role, section_key, news_item_id, character_version_id")
    .eq("news_item_id", newsItemId);

  const segments = (segRes.data ?? []) as DbRundownSegmentRow[];
  if (segments.length === 0) {
    return {
      affectedPublications: [],
      affectedVersionsSummary: {
        edition_ids: [],
        edition_codes: [],
        script_version_ids: [],
        capsule_ids: [],
        capsule_version_ids: [],
        deliverable_version_ids: [],
        publication_channels: [],
      },
    };
  }

  const editionIds = Array.from(new Set(segments.map((s) => s.edition_id)));
  const segmentIds = segments.map((s) => s.id);

  const [editionsRes, scriptsRes, capsulesRes, deliverablesRes, targetsRes] =
    await Promise.all([
      client
        .from("editions")
        .select("id, code, title, broadcast_date, status")
        .in("id", editionIds),
      client
        .from("script_versions")
        .select("id, edition_id, version_number, lifecycle_status, approval_gate")
        .in("edition_id", editionIds),
      client
        .from("capsules")
        .select("id, edition_id, rundown_segment_id, status")
        .in("rundown_segment_id", segmentIds),
      client
        .from("deliverable_versions")
        .select(
          "id, edition_id, deliverable_kind, platform_channel, version_number, approval_gate, final_approval_id",
        )
        .in("edition_id", editionIds),
      client.from("publication_targets").select("id, channel_code").limit(50),
    ]);

  const editions = (editionsRes.data ?? []) as DbEditionMinimalRow[];
  const scripts = (scriptsRes.data ?? []) as DbScriptVersionMinimalRow[];
  const capsules = (capsulesRes.data ?? []) as DbCapsuleMinimalRow[];
  const deliverables = (deliverablesRes.data ?? []) as DbDeliverableMinimalRow[];
  const targets = (targetsRes.data ?? []) as DbPublicationTargetMinimalRow[];

  const editionById = new Map(editions.map((e) => [e.id, e]));
  const deliverableById = new Map(deliverables.map((d) => [d.id, d]));
  const targetChannelById = new Map(targets.map((t) => [t.id, t.channel_code]));

  const capsuleIds = capsules.map((c) => c.id);
  const deliverableIds = deliverables.map((d) => d.id);

  const [capsuleVersRes, publicationsRes] = await Promise.all([
    capsuleIds.length > 0
      ? client
          .from("capsule_versions")
          .select("id, capsule_id, version_number, qa_status, approval_gate")
          .in("capsule_id", capsuleIds)
      : Promise.resolve({ data: [], error: null }),
    deliverableIds.length > 0
      ? client
          .from("publications")
          .select("id, deliverable_version_id, target_id, status, published_at")
          .in("deliverable_version_id", deliverableIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const capsuleVersions = (capsuleVersRes.data ?? []) as DbCapsuleVersionMinimalRow[];
  const publications = (publicationsRes.data ?? []) as DbPublicationMinimalRow[];

  const affectedPublications: AffectedPublicationRef[] = publications.map((pub) => {
    const deliv = deliverableById.get(pub.deliverable_version_id);
    const ed = deliv ? editionById.get(deliv.edition_id) : undefined;
    const channelCode =
      targetChannelById.get(pub.target_id) ?? deliv?.platform_channel ?? "canal";

    return {
      publication_id: pub.id,
      channel_code: channelCode,
      status: pub.status,
      published_at: pub.published_at,
      edition_id: ed?.id ?? deliv?.edition_id ?? editionIds[0],
      edition_code: ed?.code ?? "EDICION",
      deliverable_version_id: pub.deliverable_version_id,
      deliverable_kind: deliv?.deliverable_kind ?? "deliverable",
    };
  });

  const channels = Array.from(
    new Set(affectedPublications.map((p) => p.channel_code)),
  ).sort();

  return {
    affectedPublications,
    affectedVersionsSummary: {
      edition_ids: editionIds,
      edition_codes: editions.map((e) => e.code),
      script_version_ids: scripts.map((s) => s.id),
      capsule_ids: capsuleIds,
      capsule_version_ids: capsuleVersions.map((cv) => cv.id),
      deliverable_version_ids: deliverableIds,
      publication_channels: channels,
    },
  };
}

/**
 * Monitorea y analiza una actualización entrante sobre una noticia/expediente (US-014).
 * Si supera el umbral de relevancia, crea una propuesta en estado `'propuesta'` (sin aplicarla).
 * Si no es relevante, la registra como `'descartada_irrelevante'` con motivo explícito.
 */
export async function monitorDossierForUpdates(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: MonitorUpdateRequestInput,
  options: MonitorUpdatesOptions = {},
): Promise<DossierServiceResult<MonitorUpdateResult>> {
  assertServerEnvironment("monitorDossierForUpdates");

  const isHumanAdmin =
    actor.kind === "human_admin" && actor.role === "admin" && actor.isActive;
  const isAuthorizedWorker = actor.kind === "worker" || actor.kind === "ai";
  if (!isHumanAdmin && !isAuthorizedWorker) {
    return {
      ok: false,
      statusCode: 403,
      code: "FORBIDDEN",
      message:
        "Solo el administrador humano activo o un proceso autorizado puede monitorear actualizaciones.",
    };
  }

  const parsed = monitorUpdateRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Datos de actualización entrante inválidos.",
    };
  }

  const input = parsed.data;
  const nowFn = options.now ?? (() => new Date());

  const [dossierRes, policyRes, sourcesRes, providersRes, adminsRes] =
    await Promise.all([
      client
        .from("editorial_dossiers")
        .select(
          "id, news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256, owner_admin_id, created_at, updated_at",
        )
        .eq("id", dossierId)
        .maybeSingle(),
      listUpdateMonitorPolicies(client),
      client
        .from("editorial_dossier_sources")
        .select("id, source_url")
        .eq("dossier_id", dossierId),
      client
        .from("provider_configs")
        .select("id, capability, provider_code, priority_order, is_active")
        .eq("is_active", true)
        .limit(20),
      client.from("admin_profiles").select("id, display_name").limit(20),
    ]);

  if (dossierRes.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "DOSSIER_LOAD_FAILED",
      message: dossierRes.error.message ?? "No fue posible consultar el expediente.",
    };
  }
  const dossier = dossierRes.data as DbEditorialDossierRow | null;
  if (!dossier) {
    return {
      ok: false,
      statusCode: 404,
      code: "NOT_FOUND",
      message: "El expediente editorial indicado no existe.",
    };
  }

  if (!policyRes.ok) return policyRes;
  const activePolicy = policyRes.data.activePolicy;
  if (!activePolicy) {
    return {
      ok: false,
      statusCode: 409,
      code: "NO_ACTIVE_UPDATE_POLICY",
      message:
        "No existe una política activa de monitoreo de actualizaciones. Verifica la migración 0019.",
    };
  }

  const newsRes = await client
    .from("news_items")
    .select("id, lifecycle_status, selection_gate")
    .eq("id", dossier.news_item_id)
    .maybeSingle();

  const newsItem = newsRes.data as Pick<
    DbNewsItemRow,
    "id" | "lifecycle_status" | "selection_gate"
  > | null;
  if (newsRes.error || !newsItem) {
    return {
      ok: false,
      statusCode: 404,
      code: "NEWS_NOT_FOUND",
      message: "La noticia asociada al expediente no existe.",
    };
  }

  if (
    !input.allowAnyLifecycleStatus &&
    !activePolicy.monitoredLifecycleStatuses.includes(newsItem.lifecycle_status)
  ) {
    return {
      ok: false,
      statusCode: 409,
      code: "NEWS_NOT_IN_MONITORED_STATE",
      message: `La noticia está en estado '${newsItem.lifecycle_status}', fuera de los estados monitoreados (${activePolicy.monitoredLifecycleStatuses.join(", ")}).`,
    };
  }

  const { affectedPublications, affectedVersionsSummary } =
    await collectAffectedProductionAndPublications(client, dossier.news_item_id);

  const originalSourceUrls = ((sourcesRes.data ?? []) as Array<Pick<DbDossierSourceRow, "source_url">>)
    .map((s) => s.source_url)
    .filter((u): u is string => Boolean(u));

  const consultedAt = input.consultedAt ?? nowFn().toISOString();

  let propuesta = analyzeEditorialUpdate({
    monitoredLifecycleStatus: newsItem.lifecycle_status,
    currentVersion: {
      versionNumber: dossier.current_version_number,
      title: dossier.title,
      summary: dossier.summary,
      contextNotes: dossier.context_notes,
      contentSha256: dossier.current_version_sha256,
    },
    originalSourceUrls,
    incoming: {
      sourceName: input.sourceName,
      sourceUrl: input.sourceUrl,
      consultedAt,
      updateExcerpt: input.updateExcerpt,
      proposedTitle: input.proposedTitle,
      proposedSummary: input.proposedSummary,
      proposedContextNotes: input.proposedContextNotes,
      isSourceSelfCorrection: input.isSourceSelfCorrection,
    },
    affectedPublications,
    affectedVersionsSummary,
    policy: activePolicy,
  });

  const dbProviders = (providersRes.data ?? []) as DbProviderMinimalRow[];
  const provider =
    dbProviders
      .filter((p) => p.capability === "text" || p.capability === "research")
      .sort((a, b) => a.priority_order - b.priority_order)[0] ?? null;

  let providerCode = provider?.provider_code ?? "deterministic-update-monitor";
  let modelName: string = UPDATE_MONITOR_ENGINE_VERSION;
  let costUsd = 0;

  if (options.llmComparator) {
    const llmRes = await options.llmComparator({ baseProposal: propuesta });
    propuesta = PropuestaCorreccionSchema.parse(llmRes.proposal);
    providerCode = llmRes.providerCode;
    modelName = llmRes.modelName;
    costUsd = Math.max(0, Number(llmRes.costUsd.toFixed(6)));
  }

  const actorType: "admin" | "worker" | "ai" = isHumanAdmin
    ? "admin"
    : actor.kind === "ai"
      ? "ai"
      : "worker";

  const insertRes = await client
    .from("editorial_update_proposals")
    .insert({
      dossier_id: dossier.id,
      news_item_id: dossier.news_item_id,
      policy_id: activePolicy.id,
      policy_version: activePolicy.versionNumber,
      monitored_lifecycle_status: newsItem.lifecycle_status,
      update_kind: propuesta.update_kind,
      impact_level: propuesta.impact_level,
      relevance_score: propuesta.relevance_score,
      proposal_status: propuesta.estado_propuesta,
      dismissal_reason: propuesta.motivo_descarte,
      source_name: propuesta.evidencia.fuente,
      source_url: propuesta.evidencia.url,
      consulted_at: propuesta.evidencia.hora_consulta,
      is_original_source_correction: propuesta.evidencia.es_correccion_de_fuente_propia,
      before_snapshot: propuesta.antes,
      proposed_after_snapshot: propuesta.despues_propuesto,
      diff_entries: propuesta.diff,
      affected_publications: propuesta.publicaciones_afectadas,
      affected_versions_summary: propuesta.versiones_afectadas,
      proposal_payload: propuesta as unknown as Record<string, unknown>,
      provider_config_id: provider?.id ?? null,
      provider_code: providerCode,
      model_name: modelName,
      cost_usd: costUsd,
      detected_by_actor_type: actorType,
      detected_by_admin_id: isHumanAdmin ? actor.adminProfileId : null,
      detected_by_job_id: options.productionJobId ?? null,
    })
    .select(
      "id, dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status, update_kind, impact_level, relevance_score, proposal_status, dismissal_reason, source_name, source_url, consulted_at, is_original_source_correction, before_snapshot, proposed_after_snapshot, diff_entries, affected_publications, affected_versions_summary, proposal_payload, provider_config_id, provider_code, model_name, cost_usd, detected_by_actor_type, detected_by_admin_id, detected_by_job_id, decision_notes, decided_by_admin_id, decided_at, applied_version_id, editorial_correction_id, created_at, updated_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return {
      ok: false,
      statusCode: insertRes.error?.code === "42501" ? 403 : 500,
      code: "UPDATE_PROPOSAL_PERSIST_FAILED",
      message:
        insertRes.error?.message ??
        "No fue posible registrar la propuesta de actualización.",
    };
  }

  const savedRow = insertRes.data as DbEditorialUpdateProposalRow;

  if (costUsd > 0 && provider) {
    try {
      await client.from("cost_ledger").insert({
        provider_config_id: provider.id,
        production_job_id: options.productionJobId ?? null,
        operation_name: "editorial_update_monitor",
        units_consumed: 1,
        unit_type: "update_check",
        cost_usd: costUsd,
        metadata: {
          dossierId: dossier.id,
          proposalId: savedRow.id,
          relevanceScore: propuesta.relevance_score,
          updateKind: propuesta.update_kind,
        },
      });
    } catch {
      // Best-effort en cost_ledger.
    }
  }

  await recordUpdateAuditBestEffort(client, {
    actorType: isHumanAdmin ? "admin" : "worker",
    actorId: isHumanAdmin ? actor.adminProfileId : null,
    action: propuesta.es_relevante
      ? "editorial.update_proposal_detected"
      : "editorial.update_dismissed_irrelevant",
    entityType: "editorial_dossiers",
    entityId: dossier.id,
    versionRef: savedRow.id,
    afterState: {
      proposalId: savedRow.id,
      updateKind: propuesta.update_kind,
      impactLevel: propuesta.impact_level,
      relevanceScore: propuesta.relevance_score,
      proposalStatus: propuesta.estado_propuesta,
      affectedPublicationsCount: propuesta.publicaciones_afectadas.length,
      affectedChannels: propuesta.versiones_afectadas.publication_channels,
    },
    reason:
      propuesta.motivo_descarte ??
      `Actualización detectada (${propuesta.update_kind}, impacto ${propuesta.impact_level}); en espera de aprobación humana.`,
  });

  const adminNames = new Map(
    ((adminsRes.data ?? []) as DbAdminProfileMinimalRow[]).map((a) => [
      a.id,
      a.display_name,
    ]),
  );

  return {
    ok: true,
    data: {
      proposal: mapUpdateProposalRow(savedRow, adminNames),
      propuestaCorreccion: propuesta,
    },
  };
}

/**
 * Aprueba (y aplica creando nueva versión del expediente) o rechaza una propuesta de corrección.
 * Operación estrictamente reservada al administrador humano activo; nunca republica automáticamente.
 */
export async function decideUpdateProposal(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  proposalId: string,
  rawInput: DecideUpdateProposalInput,
  now: Date = new Date(),
): Promise<DossierServiceResult<DecideUpdateResult>> {
  assertServerEnvironment("decideUpdateProposal");

  const authCheck = assertHumanDossierEditor(actor);
  if (!authCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: authCheck.code,
      message: authCheck.message,
    };
  }

  const parsed = decideUpdateProposalSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de decisión editorial inválidos.",
    };
  }

  const input = parsed.data;
  const [propRes, adminsRes] = await Promise.all([
    client
      .from("editorial_update_proposals")
      .select(
        "id, dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status, update_kind, impact_level, relevance_score, proposal_status, dismissal_reason, source_name, source_url, consulted_at, is_original_source_correction, before_snapshot, proposed_after_snapshot, diff_entries, affected_publications, affected_versions_summary, proposal_payload, provider_config_id, provider_code, model_name, cost_usd, detected_by_actor_type, detected_by_admin_id, detected_by_job_id, decision_notes, decided_by_admin_id, decided_at, applied_version_id, editorial_correction_id, created_at, updated_at",
      )
      .eq("id", proposalId)
      .maybeSingle(),
    client.from("admin_profiles").select("id, display_name").limit(20),
  ]);

  if (propRes.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "PROPOSAL_LOAD_FAILED",
      message: propRes.error.message ?? "No fue posible consultar la propuesta.",
    };
  }
  const existing = propRes.data as DbEditorialUpdateProposalRow | null;
  if (!existing || existing.dossier_id !== dossierId) {
    return {
      ok: false,
      statusCode: 404,
      code: "NOT_FOUND",
      message: "La propuesta de actualización no existe en este expediente.",
    };
  }

  if (existing.proposal_status !== "propuesta") {
    return {
      ok: false,
      statusCode: 409,
      code: "PROPOSAL_ALREADY_DECIDED",
      message: `La propuesta ya fue cerrada con estado '${existing.proposal_status}'.`,
    };
  }

  const adminNames = new Map(
    ((adminsRes.data ?? []) as DbAdminProfileMinimalRow[]).map((a) => [
      a.id,
      a.display_name,
    ]),
  );

  // Rechazo humano: conserva la versión vigente intacta
  if (input.decision === "reject") {
    const rejectRes = await client
      .from("editorial_update_proposals")
      .update({
        proposal_status: "rechazada",
        decision_notes: input.decisionNotes,
        decided_by_admin_id: authCheck.adminProfileId,
        decided_at: now.toISOString(),
      })
      .eq("id", existing.id)
      .select(
        "id, dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status, update_kind, impact_level, relevance_score, proposal_status, dismissal_reason, source_name, source_url, consulted_at, is_original_source_correction, before_snapshot, proposed_after_snapshot, diff_entries, affected_publications, affected_versions_summary, proposal_payload, provider_config_id, provider_code, model_name, cost_usd, detected_by_actor_type, detected_by_admin_id, detected_by_job_id, decision_notes, decided_by_admin_id, decided_at, applied_version_id, editorial_correction_id, created_at, updated_at",
      )
      .single();

    if (rejectRes.error || !rejectRes.data) {
      return {
        ok: false,
        statusCode: rejectRes.error?.code === "42501" ? 403 : 500,
        code: "PROPOSAL_REJECT_FAILED",
        message: rejectRes.error?.message ?? "No fue posible rechazar la propuesta.",
      };
    }

    await recordUpdateAuditBestEffort(client, {
      actorType: "admin",
      actorId: authCheck.adminProfileId,
      action: "editorial.update_proposal_rejected",
      entityType: "editorial_dossiers",
      entityId: dossierId,
      versionRef: existing.id,
      afterState: { proposalId: existing.id, decision: "reject" },
      reason: input.decisionNotes,
    });

    return {
      ok: true,
      data: {
        proposal: mapUpdateProposalRow(
          rejectRes.data as DbEditorialUpdateProposalRow,
          adminNames,
        ),
        createdVersion: null,
        editorialCorrectionId: null,
      },
    };
  }

  // Aprobación humana: crea nueva versión inmutable conservando la previa + registra en editorial_corrections
  const proposedAfter = (existing.proposed_after_snapshot ?? {}) as Record<string, unknown>;
  const beforeSnap = (existing.before_snapshot ?? {}) as Record<string, unknown>;
  const versionsSummary = (existing.affected_versions_summary ?? {}) as Record<string, unknown>;
  const affectedPubs = Array.isArray(existing.affected_publications)
    ? (existing.affected_publications as AffectedPublicationRef[])
    : [];

  const finalTitle =
    input.overrideTitle?.trim() ||
    String(proposedAfter.title ?? beforeSnap.title ?? "");
  const finalSummary =
    input.overrideSummary?.trim() ||
    String(proposedAfter.summary ?? beforeSnap.summary ?? "");
  const finalContextNotes =
    input.overrideContextNotes !== undefined
      ? input.overrideContextNotes
      : ((proposedAfter.context_notes as string | null | undefined) ?? null);

  // Obtener versión previa del expediente para enlazar en editorial_corrections
  const prevVerRes = await client
    .from("editorial_dossier_versions")
    .select("id, version_number")
    .eq("dossier_id", dossierId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const prevVer = prevVerRes.data as { id: string; version_number: number } | null;

  const newVersionRes = await createDossierVersion(client, actor, dossierId, {
    title: finalTitle,
    summary: finalSummary,
    contextNotes: finalContextNotes,
    editorialStatus: "corrected",
    changeReason: `Actualización aprobada US-014 (${existing.update_kind}): ${input.decisionNotes}`,
  });

  if (!newVersionRes.ok) {
    return newVersionRes;
  }
  const createdVersion = newVersionRes.data;

  // Registrar también en editorial_corrections para trazabilidad unificada con US-007
  let editorialCorrectionId: string | null = null;
  const corrInsert = await client
    .from("editorial_corrections")
    .insert({
      news_item_id: existing.news_item_id,
      dossier_id: dossierId,
      affected_publication_id: affectedPubs[0]?.publication_id ?? null,
      corrected_field: existing.update_kind,
      previous_version_id: prevVer?.id ?? null,
      corrected_version_id: createdVersion.id,
      detected_update_summary: `Actualización aprobada desde ${existing.source_name} (${existing.source_url}).`,
      proposed_action:
        affectedPubs.length > 0
          ? `Nueva versión v${createdVersion.version_number} aplicada; revisar republicación manual en ${affectedPubs.map((p) => p.channel_code).join(", ")}.`
          : `Nueva versión v${createdVersion.version_number} aplicada en expediente.`,
      correction_reason: input.decisionNotes,
      status: "applied",
      affected_edition_ids: Array.isArray(versionsSummary.edition_ids)
        ? versionsSummary.edition_ids
        : [],
      affected_capsule_ids: Array.isArray(versionsSummary.capsule_ids)
        ? versionsSummary.capsule_ids
        : [],
      recorded_by: authCheck.adminProfileId,
    })
    .select("id")
    .single();

  if (!corrInsert.error && corrInsert.data) {
    editorialCorrectionId = (corrInsert.data as { id: string }).id;
  }

  const approveRes = await client
    .from("editorial_update_proposals")
    .update({
      proposal_status: "aprobada_y_aplicada",
      decision_notes: input.decisionNotes,
      decided_by_admin_id: authCheck.adminProfileId,
      decided_at: now.toISOString(),
      applied_version_id: createdVersion.id,
      editorial_correction_id: editorialCorrectionId,
    })
    .eq("id", existing.id)
    .select(
      "id, dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status, update_kind, impact_level, relevance_score, proposal_status, dismissal_reason, source_name, source_url, consulted_at, is_original_source_correction, before_snapshot, proposed_after_snapshot, diff_entries, affected_publications, affected_versions_summary, proposal_payload, provider_config_id, provider_code, model_name, cost_usd, detected_by_actor_type, detected_by_admin_id, detected_by_job_id, decision_notes, decided_by_admin_id, decided_at, applied_version_id, editorial_correction_id, created_at, updated_at",
    )
    .single();

  if (approveRes.error || !approveRes.data) {
    return {
      ok: false,
      statusCode: approveRes.error?.code === "42501" ? 403 : 500,
      code: "PROPOSAL_APPROVE_FAILED",
      message:
        approveRes.error?.message ??
        "La versión nueva se creó pero falló el cierre de la propuesta de actualización.",
    };
  }

  await recordUpdateAuditBestEffort(client, {
    actorType: "admin",
    actorId: authCheck.adminProfileId,
    action: "editorial.update_proposal_approved_and_applied",
    entityType: "editorial_dossiers",
    entityId: dossierId,
    versionRef: createdVersion.content_sha256,
    afterState: {
      proposalId: existing.id,
      appliedVersionId: createdVersion.id,
      appliedVersionNumber: createdVersion.version_number,
      editorialCorrectionId,
      affectedPublicationsCount: affectedPubs.length,
      republishedAutomatically: false,
    },
    reason: input.decisionNotes,
  });

  const versionNumMap = new Map<string, number>([
    [createdVersion.id, createdVersion.version_number],
  ]);

  return {
    ok: true,
    data: {
      proposal: mapUpdateProposalRow(
        approveRes.data as DbEditorialUpdateProposalRow,
        adminNames,
        versionNumMap,
      ),
      createdVersion,
      editorialCorrectionId,
    },
  };
}
