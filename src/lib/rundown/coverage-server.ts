import "server-only";
import { assertServerEnvironment } from "@/lib/env.server";
import {
  NEWS_REGIONS,
  NEWS_TOPICS,
  NOT_AVAILABLE_VALUE,
  type NewsRegion,
  type NewsTopic,
} from "@/lib/news/schema";
import type { NewsServiceResult, NewsSupabaseClient } from "@/lib/news/server";
import {
  DEFAULT_SECTION_COVERAGE_POLICY,
  NO_FILLER_ENGINE_VERSION,
  RUNDOWN_SECTION_KEYS,
  RUNDOWN_SECTION_MAP,
  assignNewsToRundownSections,
  evaluateCoverageRequestSchema,
  evaluateSectionCoverage,
  isNewsQualifiedForSection,
  updateSectionCoveragePolicySchema,
  validateNoFillerOutput,
  type CoverageAlternative,
  type DurationReductionProposal,
  type EvaluateCoverageRequestInput,
  type RundownCoverageProposalRecord,
  type RundownCoverageSnapshot,
  type RundownSectionKey,
  type SectionCoverageAssessment,
  type SectionCoveragePolicyRecord,
  type SectionCoverageStatus,
  type SectionNewsCandidate,
  type SectionPeerSummary,
  type UpdateSectionCoveragePolicyInput,
} from "@/lib/rundown/coverage";

export interface DbSectionCoveragePolicyRow {
  id: string;
  version_number: number;
  is_active: boolean;
  min_qualified_news_per_section: number;
  min_composite_priority: number | string;
  min_reliability_score: number;
  exclude_low_reliability: boolean;
  default_section_duration_sec: number;
  min_reduced_duration_sec: number;
  reduction_ratio: number | string;
  section_keys: string[] | null;
  change_reason: string;
  created_by: string | null;
  created_at: string;
}

export interface DbRundownCoverageProposalRow {
  id: string;
  edition_id: string | null;
  dossier_id: string | null;
  news_item_id: string | null;
  section_key: string;
  policy_id: string;
  policy_version: number;
  coverage_status: SectionCoverageStatus;
  qualified_news_count: number;
  weak_news_count: number;
  total_candidates_count: number;
  coverage_reason: string;
  alternatives: unknown;
  duration_reduction_proposal: unknown;
  approval_gate: "awaiting_approval" | "approved" | "rejected";
  provider_config_id: string | null;
  provider_code: string;
  model_name: string;
  cost_usd: number | string;
  generated_by_actor_type: "admin" | "worker" | "ai";
  generated_by_admin_id: string | null;
  generated_by_job_id: string | null;
  created_at: string;
}

interface DbNewsForCoverageRow {
  id: string;
  title: string;
  summary: string;
  media_outlet: string | null;
  canonical_url: string | null;
  region_scope: NewsRegion;
  regions: string[] | null;
  topic_key: string | null;
  suggested_section_key: string | null;
  ai_priority: number | null;
  evaluation_scores: Record<string, number> | null;
  reliability_flag: "normal" | "baja_confiabilidad" | null;
  verification_status:
    | "pendiente"
    | "verificado"
    | "con_inconsistencias"
    | "verificacion_insuficiente"
    | null;
  duplicate_of_news_item_id: string | null;
}

interface DbNewsEvalMinimalRow {
  news_item_id: string;
  evaluation_version: number;
  composite_priority: number | string;
  scores: Record<string, number> | null;
  reliability_flag: "normal" | "baja_confiabilidad" | null;
}

interface DbDossierMinimalRow {
  id: string;
  news_item_id: string;
  dossier_code: string;
}

interface DbAdminMinimalRow {
  id: string;
  display_name: string;
}

interface DbProviderMinimalRow {
  id: string;
  capability: string;
  provider_code: string;
  priority_order: number;
  is_active: boolean;
}

export type { RundownCoverageSnapshot };

export type NoFillerLlmDrafter = (params: {
  assessment: SectionCoverageAssessment;
}) => Promise<{
  assessment: SectionCoverageAssessment;
  providerCode: string;
  modelName: string;
  costUsd: number;
}>;

export interface EvaluateRundownCoverageOptions {
  actorType: "admin" | "worker" | "ai";
  adminProfileId?: string | null;
  productionJobId?: string | null;
  llmDrafter?: NoFillerLlmDrafter;
}

export interface EvaluateRundownCoverageReport {
  policyVersion: number;
  assessments: SectionCoverageAssessment[];
  insufficientCount: number;
  sufficientCount: number;
  recordedProposals: RundownCoverageProposalRecord[];
}

export function mapCoveragePolicyRow(
  row: DbSectionCoveragePolicyRow,
): SectionCoveragePolicyRecord {
  const validKeys = (row.section_keys ?? []).filter((k): k is RundownSectionKey =>
    (RUNDOWN_SECTION_KEYS as readonly string[]).includes(k),
  );
  return {
    id: row.id,
    versionNumber: row.version_number,
    isActive: row.is_active,
    minQualifiedNewsPerSection: Number(
      row.min_qualified_news_per_section ??
        DEFAULT_SECTION_COVERAGE_POLICY.minQualifiedNewsPerSection,
    ),
    minCompositePriority: Number(
      row.min_composite_priority ?? DEFAULT_SECTION_COVERAGE_POLICY.minCompositePriority,
    ),
    minReliabilityScore: Number(
      row.min_reliability_score ?? DEFAULT_SECTION_COVERAGE_POLICY.minReliabilityScore,
    ),
    excludeLowReliability: Boolean(row.exclude_low_reliability),
    defaultSectionDurationSec: Number(
      row.default_section_duration_sec ??
        DEFAULT_SECTION_COVERAGE_POLICY.defaultSectionDurationSec,
    ),
    minReducedDurationSec: Number(
      row.min_reduced_duration_sec ?? DEFAULT_SECTION_COVERAGE_POLICY.minReducedDurationSec,
    ),
    reductionRatio: Number(
      row.reduction_ratio ?? DEFAULT_SECTION_COVERAGE_POLICY.reductionRatio,
    ),
    sectionKeys: validKeys.length > 0 ? validKeys : [...RUNDOWN_SECTION_KEYS],
    changeReason: row.change_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export function mapProposalRow(
  row: DbRundownCoverageProposalRow,
  adminNames: Map<string, string>,
): RundownCoverageProposalRecord {
  const secKey: RundownSectionKey = (RUNDOWN_SECTION_KEYS as readonly string[]).includes(
    row.section_key,
  )
    ? (row.section_key as RundownSectionKey)
    : "nacional";

  const generatedByLabel =
    row.generated_by_actor_type === "admin" && row.generated_by_admin_id
      ? adminNames.get(row.generated_by_admin_id) ?? "Administrador editorial"
      : row.generated_by_actor_type === "worker"
        ? `Worker automatizado${row.generated_by_job_id ? ` (${row.generated_by_job_id.slice(0, 8)}…)` : ""}`
        : `Agente IA (${row.provider_code})`;

  return {
    id: row.id,
    editionId: row.edition_id,
    dossierId: row.dossier_id,
    newsItemId: row.news_item_id,
    sectionKey: secKey,
    sectionLabel: RUNDOWN_SECTION_MAP[secKey].label,
    policyId: row.policy_id,
    policyVersion: row.policy_version,
    coverageStatus: row.coverage_status,
    qualifiedNewsCount: row.qualified_news_count,
    weakNewsCount: row.weak_news_count,
    totalCandidatesCount: row.total_candidates_count,
    coverageReason: row.coverage_reason,
    alternatives: Array.isArray(row.alternatives)
      ? (row.alternatives as CoverageAlternative[])
      : [],
    durationReductionProposal:
      row.duration_reduction_proposal &&
      typeof row.duration_reduction_proposal === "object"
        ? (row.duration_reduction_proposal as DurationReductionProposal)
        : null,
    approvalGate: row.approval_gate,
    providerCode: row.provider_code,
    modelName: row.model_name,
    costUsd: Number(row.cost_usd ?? 0),
    generatedByActorType: row.generated_by_actor_type,
    generatedByLabel,
    createdAt: row.created_at,
  };
}

async function recordCoverageAuditBestEffort(
  client: NewsSupabaseClient,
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

export async function listSectionCoveragePolicies(
  client: NewsSupabaseClient,
): Promise<
  NewsServiceResult<{
    activePolicy: SectionCoveragePolicyRecord | null;
    history: SectionCoveragePolicyRecord[];
  }>
> {
  assertServerEnvironment("listSectionCoveragePolicies");

  const res = await client
    .from("editorial_section_coverage_policies")
    .select(
      "id, version_number, is_active, min_qualified_news_per_section, min_composite_priority, min_reliability_score, exclude_low_reliability, default_section_duration_sec, min_reduced_duration_sec, reduction_ratio, section_keys, change_reason, created_by, created_at",
    )
    .order("version_number", { ascending: false })
    .limit(50);

  if (res.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "COVERAGE_POLICY_FETCH_FAILED",
      message:
        res.error.message ?? "No fue posible consultar las políticas de cobertura.",
    };
  }

  const rows = (res.data ?? []) as DbSectionCoveragePolicyRow[];
  const history = rows
    .map(mapCoveragePolicyRow)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const activePolicy = history.find((p) => p.isActive) ?? history[0] ?? null;

  return { ok: true, data: { activePolicy, history } };
}

export async function createSectionCoveragePolicyVersion(
  client: NewsSupabaseClient,
  adminProfileId: string,
  rawInput: UpdateSectionCoveragePolicyInput,
): Promise<NewsServiceResult<SectionCoveragePolicyRecord>> {
  assertServerEnvironment("createSectionCoveragePolicyVersion");

  const parsed = updateSectionCoveragePolicySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Configuración de umbral de cobertura inválida.",
    };
  }

  const existing = await listSectionCoveragePolicies(client);
  if (!existing.ok) return existing;

  const { activePolicy, history } = existing.data;
  const nextVersion =
    history.reduce((max, item) => Math.max(max, item.versionNumber), 0) + 1;

  if (activePolicy) {
    const deactivate = await client
      .from("editorial_section_coverage_policies")
      .update({ is_active: false })
      .eq("id", activePolicy.id);

    if (deactivate.error) {
      return {
        ok: false,
        statusCode: deactivate.error.code === "42501" ? 403 : 500,
        code: "POLICY_DEACTIVATE_FAILED",
        message:
          deactivate.error.message ??
          "No fue posible desactivar la versión previa de política de cobertura.",
      };
    }
  }

  const insertRes = await client
    .from("editorial_section_coverage_policies")
    .insert({
      version_number: nextVersion,
      is_active: true,
      min_qualified_news_per_section: parsed.data.minQualifiedNewsPerSection,
      min_composite_priority: parsed.data.minCompositePriority,
      min_reliability_score: parsed.data.minReliabilityScore,
      exclude_low_reliability: parsed.data.excludeLowReliability,
      default_section_duration_sec: parsed.data.defaultSectionDurationSec,
      min_reduced_duration_sec: parsed.data.minReducedDurationSec,
      reduction_ratio: parsed.data.reductionRatio,
      section_keys: activePolicy?.sectionKeys ?? [...RUNDOWN_SECTION_KEYS],
      change_reason: parsed.data.changeReason,
      created_by: adminProfileId,
    })
    .select(
      "id, version_number, is_active, min_qualified_news_per_section, min_composite_priority, min_reliability_score, exclude_low_reliability, default_section_duration_sec, min_reduced_duration_sec, reduction_ratio, section_keys, change_reason, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return {
      ok: false,
      statusCode: insertRes.error?.code === "42501" ? 403 : 500,
      code: "POLICY_CREATE_FAILED",
      message:
        insertRes.error?.message ??
        "No fue posible guardar la nueva versión de política de cobertura.",
    };
  }

  const created = mapCoveragePolicyRow(insertRes.data as DbSectionCoveragePolicyRow);
  await recordCoverageAuditBestEffort(client, {
    actorType: "admin",
    actorId: adminProfileId,
    action: "editorial.section_coverage_policy_updated",
    entityType: "editorial_section_coverage_policies",
    entityId: created.id,
    versionRef: `v${created.versionNumber}`,
    afterState: {
      minQualifiedNewsPerSection: created.minQualifiedNewsPerSection,
      minCompositePriority: created.minCompositePriority,
      minReliabilityScore: created.minReliabilityScore,
      defaultSectionDurationSec: created.defaultSectionDurationSec,
      minReducedDurationSec: created.minReducedDurationSec,
    },
    reason: created.changeReason,
  });

  return { ok: true, data: created };
}

function buildSectionAssessmentsFromRows(params: {
  policy: SectionCoveragePolicyRecord;
  sectionKeys: RundownSectionKey[];
  newsRows: DbNewsForCoverageRow[];
  evalRows: DbNewsEvalMinimalRow[];
  dossierRows: DbDossierMinimalRow[];
}): {
  assessments: SectionCoverageAssessment[];
  candidatesBySection: Map<RundownSectionKey, SectionNewsCandidate[]>;
} {
  const latestEvalByNewsId = new Map<string, DbNewsEvalMinimalRow>();
  for (const ev of params.evalRows) {
    const prev = latestEvalByNewsId.get(ev.news_item_id);
    if (!prev || ev.evaluation_version > prev.evaluation_version) {
      latestEvalByNewsId.set(ev.news_item_id, ev);
    }
  }

  const dossierByNewsId = new Map<string, string>(
    params.dossierRows.map((d) => [d.news_item_id, d.id]),
  );

  const primaryNews = params.newsRows.filter((n) => !n.duplicate_of_news_item_id);

  const candidatesBySection = new Map<RundownSectionKey, SectionNewsCandidate[]>();
  for (const key of params.policy.sectionKeys) {
    candidatesBySection.set(key, []);
  }

  for (const row of primaryNews) {
    const latestEval = latestEvalByNewsId.get(row.id) ?? null;
    const validRegions = (row.regions ?? []).filter((r): r is NewsRegion =>
      (NEWS_REGIONS as readonly string[]).includes(r),
    );
    const validTopic: NewsTopic =
      row.topic_key && (NEWS_TOPICS as readonly string[]).includes(row.topic_key)
        ? (row.topic_key as NewsTopic)
        : row.suggested_section_key &&
            (NEWS_TOPICS as readonly string[]).includes(row.suggested_section_key)
          ? (row.suggested_section_key as NewsTopic)
          : "general";

    const candidate: SectionNewsCandidate = {
      id: row.id,
      title: row.title,
      summary: row.summary,
      mediaOutlet: row.media_outlet ?? NOT_AVAILABLE_VALUE,
      canonicalUrl: row.canonical_url,
      regionScope: row.region_scope,
      regions: validRegions.length > 0 ? validRegions : [row.region_scope],
      topicKey: validTopic,
      compositePriority:
        latestEval !== null
          ? Number(latestEval.composite_priority)
          : row.ai_priority ?? null,
      reliabilityScore:
        latestEval?.scores?.confiabilidad ??
        row.evaluation_scores?.confiabilidad ??
        null,
      reliabilityFlag: latestEval?.reliability_flag ?? row.reliability_flag ?? null,
      verificationStatus: row.verification_status ?? null,
      dossierId: dossierByNewsId.get(row.id) ?? null,
    };

    const assignedSections = assignNewsToRundownSections(candidate);
    for (const sec of assignedSections) {
      const list = candidatesBySection.get(sec);
      if (list) list.push(candidate);
    }
  }

  const peerSections: SectionPeerSummary[] = params.policy.sectionKeys.map((secKey) => {
    const cands = candidatesBySection.get(secKey) ?? [];
    const qualified = cands.filter(
      (c) => isNewsQualifiedForSection(c, params.policy).qualified,
    );
    const avgPriority =
      qualified.length > 0
        ? qualified.reduce((sum, c) => sum + (c.compositePriority ?? 0), 0) /
          qualified.length
        : 0;
    return {
      sectionKey: secKey,
      sectionLabel: RUNDOWN_SECTION_MAP[secKey].label,
      qualifiedCount: qualified.length,
      avgPriority,
    };
  });

  const assessments = params.sectionKeys.map((secKey) =>
    evaluateSectionCoverage({
      sectionKey: secKey,
      candidates: candidatesBySection.get(secKey) ?? [],
      peerSections,
      policy: params.policy,
    }),
  );

  return { assessments, candidatesBySection };
}

/**
 * Carga el tablero completo de control de cobertura y ausencia de relleno (US-013).
 */
export async function getRundownCoverageSnapshot(
  client: NewsSupabaseClient,
): Promise<RundownCoverageSnapshot> {
  assertServerEnvironment("getRundownCoverageSnapshot");

  try {
    const [policyRes, newsRes, evalsRes, dossiersRes, proposalsRes, adminsRes] =
      await Promise.all([
        listSectionCoveragePolicies(client),
        client
          .from("news_items")
          .select(
            "id, title, summary, media_outlet, canonical_url, region_scope, regions, topic_key, suggested_section_key, ai_priority, evaluation_scores, reliability_flag, verification_status, duplicate_of_news_item_id",
          )
          .order("created_at", { ascending: false })
          .limit(300),
        client
          .from("news_editorial_evaluations")
          .select(
            "news_item_id, evaluation_version, composite_priority, scores, reliability_flag",
          )
          .order("evaluation_version", { ascending: false })
          .limit(500),
        client
          .from("editorial_dossiers")
          .select("id, news_item_id, dossier_code")
          .limit(300),
        client
          .from("rundown_coverage_proposals")
          .select(
            "id, edition_id, dossier_id, news_item_id, section_key, policy_id, policy_version, coverage_status, qualified_news_count, weak_news_count, total_candidates_count, coverage_reason, alternatives, duration_reduction_proposal, approval_gate, provider_config_id, provider_code, model_name, cost_usd, generated_by_actor_type, generated_by_admin_id, generated_by_job_id, created_at",
          )
          .order("created_at", { ascending: false })
          .limit(60),
        client.from("admin_profiles").select("id, display_name").limit(20),
      ]);

    if (!policyRes.ok) {
      return {
        status: "error",
        errorMessage: policyRes.message,
        activePolicy: null,
        policyHistory: [],
        sections: [],
        recordedProposals: [],
        totals: {
          totalSections: 0,
          insufficientSections: 0,
          sufficientSections: 0,
          recordedProposalsCount: 0,
        },
      };
    }

    const firstErr =
      newsRes.error ?? evalsRes.error ?? dossiersRes.error ?? proposalsRes.error;
    if (firstErr) {
      return {
        status: "error",
        errorMessage:
          firstErr.message ?? "No fue posible cargar el tablero de control de escaleta.",
        activePolicy: policyRes.data.activePolicy,
        policyHistory: policyRes.data.history,
        sections: [],
        recordedProposals: [],
        totals: {
          totalSections: 0,
          insufficientSections: 0,
          sufficientSections: 0,
          recordedProposalsCount: 0,
        },
      };
    }

    const effectivePolicy: SectionCoveragePolicyRecord = policyRes.data.activePolicy ?? {
      id: "00000000-0000-4000-8000-000000000000",
      versionNumber: 1,
      isActive: true,
      ...DEFAULT_SECTION_COVERAGE_POLICY,
      changeReason: "Política base por defecto",
      createdBy: null,
      createdAt: new Date().toISOString(),
    };

    const { assessments } = buildSectionAssessmentsFromRows({
      policy: effectivePolicy,
      sectionKeys: effectivePolicy.sectionKeys,
      newsRows: (newsRes.data ?? []) as DbNewsForCoverageRow[],
      evalRows: (evalsRes.data ?? []) as DbNewsEvalMinimalRow[],
      dossierRows: (dossiersRes.data ?? []) as DbDossierMinimalRow[],
    });

    const adminNames = new Map(
      ((adminsRes.data ?? []) as DbAdminMinimalRow[]).map((a) => [
        a.id,
        a.display_name,
      ]),
    );
    const recordedProposals = (
      (proposalsRes.data ?? []) as DbRundownCoverageProposalRow[]
    ).map((row) => mapProposalRow(row, adminNames));

    const insufficientSections = assessments.filter(
      (s) => s.coverage_status === "cobertura_insuficiente",
    ).length;

    return {
      status: "ready",
      activePolicy: policyRes.data.activePolicy,
      policyHistory: policyRes.data.history,
      sections: assessments,
      recordedProposals,
      totals: {
        totalSections: assessments.length,
        insufficientSections,
        sufficientSections: assessments.length - insufficientSections,
        recordedProposalsCount: recordedProposals.length,
      },
    };
  } catch {
    return {
      status: "error",
      errorMessage: "No fue posible consultar el control de cobertura de escaleta.",
      activePolicy: null,
      policyHistory: [],
      sections: [],
      recordedProposals: [],
      totals: {
        totalSections: 0,
        insufficientSections: 0,
        sufficientSections: 0,
        recordedProposalsCount: 0,
      },
    };
  }
}

/**
 * Evalúa secciones de la escaleta y registra propuestas sin relleno en `rundown_coverage_proposals`
 * (y en `audit_events` + `cost_ledger` cuando aplique), vinculando expediente cuando exista.
 * Nunca aprueba la escaleta ni genera noticias nuevas.
 */
export async function evaluateAndRecordRundownCoverage(
  client: NewsSupabaseClient,
  rawInput: EvaluateCoverageRequestInput,
  options: EvaluateRundownCoverageOptions,
): Promise<NewsServiceResult<EvaluateRundownCoverageReport>> {
  assertServerEnvironment("evaluateAndRecordRundownCoverage");

  const parsed = evaluateCoverageRequestSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Parámetros de evaluación inválidos.",
    };
  }

  const input = parsed.data;
  const [policyRes, newsRes, evalsRes, dossiersRes, providersRes, adminsRes] =
    await Promise.all([
      listSectionCoveragePolicies(client),
      client
        .from("news_items")
        .select(
          "id, title, summary, media_outlet, canonical_url, region_scope, regions, topic_key, suggested_section_key, ai_priority, evaluation_scores, reliability_flag, verification_status, duplicate_of_news_item_id",
        )
        .order("created_at", { ascending: false })
        .limit(300),
      client
        .from("news_editorial_evaluations")
        .select(
          "news_item_id, evaluation_version, composite_priority, scores, reliability_flag",
        )
        .order("evaluation_version", { ascending: false })
        .limit(500),
      client
        .from("editorial_dossiers")
        .select("id, news_item_id, dossier_code")
        .limit(300),
      client
        .from("provider_configs")
        .select("id, capability, provider_code, priority_order, is_active")
        .eq("is_active", true)
        .limit(20),
      client.from("admin_profiles").select("id, display_name").limit(20),
    ]);

  if (!policyRes.ok) return policyRes;
  const activePolicy = policyRes.data.activePolicy;
  if (!activePolicy) {
    return {
      ok: false,
      statusCode: 409,
      code: "NO_ACTIVE_COVERAGE_POLICY",
      message:
        "No existe una política activa de cobertura de escaleta. Verifica la migración 0017.",
    };
  }

  const firstErr = newsRes.error ?? evalsRes.error ?? dossiersRes.error;
  if (firstErr) {
    return {
      ok: false,
      statusCode: 500,
      code: "COVERAGE_CONTEXT_FAILED",
      message: firstErr.message ?? "No fue posible cargar las noticias para evaluar cobertura.",
    };
  }

  const targetSections =
    input.sectionKeys && input.sectionKeys.length > 0
      ? input.sectionKeys
      : activePolicy.sectionKeys;

  const { assessments: baseAssessments, candidatesBySection } =
    buildSectionAssessmentsFromRows({
      policy: activePolicy,
      sectionKeys: targetSections,
      newsRows: (newsRes.data ?? []) as DbNewsForCoverageRow[],
      evalRows: (evalsRes.data ?? []) as DbNewsEvalMinimalRow[],
      dossierRows: (dossiersRes.data ?? []) as DbDossierMinimalRow[],
    });

  const dbProviders = (providersRes.data ?? []) as DbProviderMinimalRow[];
  const textProvider =
    dbProviders
      .filter((p) => p.capability === "text" || p.capability === "research")
      .sort((a, b) => a.priority_order - b.priority_order)[0] ?? null;

  const adminNames = new Map(
    ((adminsRes.data ?? []) as DbAdminMinimalRow[]).map((a) => [
      a.id,
      a.display_name,
    ]),
  );

  const finalAssessments: SectionCoverageAssessment[] = [];
  const recordedProposals: RundownCoverageProposalRecord[] = [];

  for (const baseAssessment of baseAssessments) {
    let assessment = baseAssessment;
    let providerCode = textProvider?.provider_code ?? "deterministic-coverage-guard";
    let modelName: string = NO_FILLER_ENGINE_VERSION;
    let costUsd = 0;

    if (assessment.triggered && options.llmDrafter) {
      const llmRes = await options.llmDrafter({ assessment });
      const validated = validateNoFillerOutput(llmRes.assessment);
      if (!validated.ok) {
        return {
          ok: false,
          statusCode: 422,
          code: "NO_FILLER_VIOLATION",
          message: `Salida rechazada por guardrail anti-relleno: ${validated.error}`,
        };
      }
      assessment = validated.data;
      providerCode = llmRes.providerCode;
      modelName = llmRes.modelName;
      costUsd = Math.max(0, Number(llmRes.costUsd.toFixed(6)));
    }

    finalAssessments.push(assessment);

    // Solo persiste propuesta cuando recordProposals = true y la sección activó cobertura insuficiente
    if (!input.recordProposals || !assessment.triggered) {
      continue;
    }

    const sectionCands = candidatesBySection.get(assessment.section_key) ?? [];
    const linkedCand = sectionCands.find((c) => c.dossierId !== null) ?? sectionCands[0] ?? null;
    const resolvedDossierId = input.dossierId ?? linkedCand?.dossierId ?? null;
    const resolvedNewsId =
      resolvedDossierId && linkedCand && linkedCand.dossierId === resolvedDossierId
        ? linkedCand.id
        : !resolvedDossierId
          ? linkedCand?.id ?? null
          : null;

    const insertRes = await client
      .from("rundown_coverage_proposals")
      .insert({
        edition_id: input.editionId ?? null,
        dossier_id: resolvedDossierId,
        news_item_id: resolvedNewsId,
        section_key: assessment.section_key,
        policy_id: activePolicy.id,
        policy_version: activePolicy.versionNumber,
        coverage_status: assessment.coverage_status,
        qualified_news_count: assessment.qualified_news_count,
        weak_news_count: assessment.weak_news_count,
        total_candidates_count: assessment.total_candidates_count,
        coverage_reason: assessment.coverage_reason,
        alternatives: assessment.alternatives,
        duration_reduction_proposal: assessment.duration_reduction_proposal,
        approval_gate: "awaiting_approval",
        provider_config_id: textProvider?.id ?? null,
        provider_code: providerCode,
        model_name: modelName,
        cost_usd: costUsd,
        generated_by_actor_type: options.actorType,
        generated_by_admin_id:
          options.actorType === "admin" ? options.adminProfileId ?? null : null,
        generated_by_job_id: options.productionJobId ?? null,
      })
      .select(
        "id, edition_id, dossier_id, news_item_id, section_key, policy_id, policy_version, coverage_status, qualified_news_count, weak_news_count, total_candidates_count, coverage_reason, alternatives, duration_reduction_proposal, approval_gate, provider_config_id, provider_code, model_name, cost_usd, generated_by_actor_type, generated_by_admin_id, generated_by_job_id, created_at",
      )
      .single();

    if (insertRes.error || !insertRes.data) {
      return {
        ok: false,
        statusCode: insertRes.error?.code === "42501" ? 403 : 500,
        code: "COVERAGE_PROPOSAL_PERSIST_FAILED",
        message:
          insertRes.error?.message ??
          `No fue posible registrar la propuesta sin relleno para ${assessment.section_label}.`,
      };
    }

    const saved = mapProposalRow(
      insertRes.data as DbRundownCoverageProposalRow,
      adminNames,
    );
    recordedProposals.push(saved);

    if (costUsd > 0 && textProvider) {
      try {
        await client.from("cost_ledger").insert({
          provider_config_id: textProvider.id,
          production_job_id: options.productionJobId ?? null,
          operation_name: "rundown_no_filler_proposal",
          units_consumed: 1,
          unit_type: "proposal",
          cost_usd: costUsd,
          metadata: {
            proposalId: saved.id,
            sectionKey: saved.sectionKey,
            policyVersion: saved.policyVersion,
          },
        });
      } catch {
        // Best-effort en cost_ledger.
      }
    }

    // Registrar en bitácora de auditoría (vinculado al expediente si existe o a la propuesta)
    await recordCoverageAuditBestEffort(client, {
      actorType: options.actorType === "admin" ? "admin" : "worker",
      actorId: options.actorType === "admin" ? options.adminProfileId ?? null : null,
      action: "editorial.rundown_coverage_proposal_recorded",
      entityType: resolvedDossierId ? "editorial_dossiers" : "rundown_coverage_proposals",
      entityId: resolvedDossierId ?? saved.id,
      versionRef: `policy-v${activePolicy.versionNumber}`,
      afterState: {
        proposalId: saved.id,
        sectionKey: saved.sectionKey,
        coverageStatus: saved.coverageStatus,
        alternativesCount: saved.alternatives.length,
        durationReduction: saved.durationReductionProposal
          ? {
              fromSec: saved.durationReductionProposal.duracion_original_sec,
              toSec: saved.durationReductionProposal.duracion_resultante_sec,
              freedSec: saved.durationReductionProposal.segundos_liberados,
            }
          : null,
        approvalGate: saved.approvalGate,
      },
      reason: saved.coverageReason,
    });
  }

  const insufficientCount = finalAssessments.filter(
    (a) => a.coverage_status === "cobertura_insuficiente",
  ).length;

  return {
    ok: true,
    data: {
      policyVersion: activePolicy.versionNumber,
      assessments: finalAssessments,
      insufficientCount,
      sufficientCount: finalAssessments.length - insufficientCount,
      recordedProposals,
    },
  };
}
