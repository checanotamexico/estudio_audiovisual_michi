import "server-only";
import { assertServerEnvironment } from "@/lib/env.server";
import { assertHumanDossierEditor } from "@/lib/dossier/rules";
import type {
  DbAdminProfileMinimalRow,
  DbDossierSourceRow,
  DbEditorialDossierRow,
  DbNewsItemRow,
  DossierServiceResult,
  DossierSupabaseClient,
} from "@/lib/dossier/server";
import type { ClaimClassification, DossierActor } from "@/lib/dossier/types";
import {
  DEFAULT_VERIFICATION_POLICY,
  ReporteVerificacionSchema,
  VERIFICATION_ENGINE_VERSION,
  buildSourceVerificationReport,
  extractIndependentDomain,
  normalizeComparisonUrl,
  runDossierVerificationRequestSchema,
  shouldTriggerVerificationByThreshold,
  updateVerificationPolicySchema,
  type CandidateSourceInput,
  type DetectedInconsistency,
  type DossierVerificationReportRecord,
  type ReporteVerificacion,
  type RunDossierVerificationRequestInput,
  type SourceLinkCheckResult,
  type SourceLinkChecker,
  type UpdateVerificationPolicyInput,
  type VerificationPolicyRecord,
  type VerificationReportStatus,
  type VerificationTriggerMode,
  type VerifiedClaimEntry,
  type VerifiedSourceConsulted,
} from "@/lib/dossier/verification";
import { NOT_AVAILABLE_VALUE } from "@/lib/news/schema";

export interface DbVerificationPolicyRow {
  id: string;
  version_number: number;
  is_active: boolean;
  min_composite_priority: number | string;
  min_social_impact: number;
  min_independent_sources: number;
  require_url_resolution: boolean;
  change_reason: string;
  created_by: string | null;
  created_at: string;
}

export interface DbDossierVerificationReportRow {
  id: string;
  dossier_id: string;
  news_item_id: string;
  report_version: number;
  parent_report_id: string | null;
  trigger_mode: VerificationTriggerMode;
  policy_id: string;
  policy_version: number;
  news_content_sha256: string;
  verification_status: VerificationReportStatus;
  independent_sources_count: number;
  minimum_sources_required: number;
  sources_consulted: unknown;
  claims_report: unknown;
  inconsistencies: unknown;
  summary: string;
  insufficient_reason: string | null;
  report_payload: Record<string, unknown> | null;
  provider_config_id: string | null;
  provider_code: string;
  model_name: string;
  cost_usd: number | string;
  generated_by_actor_type: "admin" | "worker" | "ai";
  generated_by_admin_id: string | null;
  generated_by_job_id: string | null;
  created_at: string;
}

interface DbMinimalProviderConfigRow {
  id: string;
  capability: string;
  provider_code: string;
  priority_order: number;
  is_active: boolean;
}

interface DbMinimalNewsEvalRow {
  id: string;
  news_item_id: string;
  evaluation_version: number;
  composite_priority: number | string;
  scores: Record<string, number> | null;
}

interface DbMinimalNewsExtendedRow extends DbNewsItemRow {
  canonical_url?: string | null;
  media_outlet?: string | null;
  author_name?: string | null;
  published_source_at?: string | null;
  ai_priority?: number | null;
  evaluation_scores?: Record<string, number> | null;
  duplicate_of_news_item_id?: string | null;
  dedupe_cluster_key?: string | null;
}

export type SourceDiscoverer = (params: {
  newsTitle: string;
  newsSummary: string;
  regionScope: string;
  existingUrls: string[];
}) => Promise<CandidateSourceInput[]>;

export type VerificationLlmRunner = (params: {
  newsTitle: string;
  newsSummary: string;
  baseReport: ReporteVerificacion;
}) => Promise<{
  report: ReporteVerificacion;
  providerCode: string;
  modelName: string;
  costUsd: number;
}>;

export interface RunSourceVerificationOptions {
  linkChecker?: SourceLinkChecker;
  sourceDiscoverer?: SourceDiscoverer;
  llmVerifier?: VerificationLlmRunner;
  productionJobId?: string | null;
  now?: () => Date;
}

export interface RunSourceVerificationResult {
  triggered: boolean;
  triggerReason: string;
  report: DossierVerificationReportRecord | null;
  reporteVerificacion: ReporteVerificacion | null;
  newSourcesPersistedCount: number;
}

export function mapVerificationPolicyRow(
  row: DbVerificationPolicyRow,
): VerificationPolicyRecord {
  return {
    id: row.id,
    versionNumber: row.version_number,
    isActive: row.is_active,
    minCompositePriority: Number(row.min_composite_priority ?? DEFAULT_VERIFICATION_POLICY.minCompositePriority),
    minSocialImpact: Number(row.min_social_impact ?? DEFAULT_VERIFICATION_POLICY.minSocialImpact),
    minIndependentSources: Number(row.min_independent_sources ?? DEFAULT_VERIFICATION_POLICY.minIndependentSources),
    requireUrlResolution: Boolean(row.require_url_resolution),
    changeReason: row.change_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export function mapVerificationReportRow(
  row: DbDossierVerificationReportRow,
  adminNames: Map<string, string>,
): DossierVerificationReportRecord {
  const generatedByLabel =
    row.generated_by_actor_type === "admin" && row.generated_by_admin_id
      ? adminNames.get(row.generated_by_admin_id) ?? "Administrador editorial"
      : row.generated_by_actor_type === "worker"
        ? `Worker automatizado${row.generated_by_job_id ? ` (${row.generated_by_job_id.slice(0, 8)}…)` : ""}`
        : `Agente IA (${row.provider_code})`;

  return {
    id: row.id,
    dossierId: row.dossier_id,
    newsItemId: row.news_item_id,
    reportVersion: row.report_version,
    parentReportId: row.parent_report_id,
    triggerMode: row.trigger_mode,
    policyId: row.policy_id,
    policyVersion: row.policy_version,
    newsContentSha256: row.news_content_sha256,
    verificationStatus: row.verification_status,
    independentSourcesCount: row.independent_sources_count,
    minimumSourcesRequired: row.minimum_sources_required,
    sourcesConsulted: Array.isArray(row.sources_consulted)
      ? (row.sources_consulted as VerifiedSourceConsulted[])
      : [],
    claimsReport: Array.isArray(row.claims_report)
      ? (row.claims_report as VerifiedClaimEntry[])
      : [],
    inconsistencies: Array.isArray(row.inconsistencies)
      ? (row.inconsistencies as DetectedInconsistency[])
      : [],
    summary: row.summary,
    insufficientReason: row.insufficient_reason,
    providerConfigId: row.provider_config_id,
    providerCode: row.provider_code,
    modelName: row.model_name,
    costUsd: Number(row.cost_usd ?? 0),
    generatedByActorType: row.generated_by_actor_type,
    generatedByAdminId: row.generated_by_admin_id,
    generatedByJobId: row.generated_by_job_id,
    generatedByLabel,
    createdAt: row.created_at,
  };
}

/**
 * Validación HTTP automática de enlaces consultados (guardrail anti-alucinación).
 */
export async function defaultHttpLinkChecker(
  url: string,
): Promise<SourceLinkCheckResult> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, httpStatus: null, error: "Protocolo no permitido." };
    }

    let response = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      headers: {
        "user-agent": "MichinoticieroVerifierBot/1.0 (+https://michinoticiero.mx)",
      },
      signal: AbortSignal.timeout(6000),
    });

    if (response.status === 405 || response.status === 403) {
      response = await fetch(url, {
        method: "GET",
        redirect: "follow",
        headers: {
          "user-agent": "MichinoticieroVerifierBot/1.0 (+https://michinoticiero.mx)",
        },
        signal: AbortSignal.timeout(6000),
      });
    }

    return {
      valid: response.status >= 200 && response.status < 400,
      httpStatus: response.status,
      finalUrl: response.url,
    };
  } catch (err) {
    return {
      valid: false,
      httpStatus: null,
      error: err instanceof Error ? err.message : "Error de red al validar URL.",
    };
  }
}

function mapClaimClassificationToDb(
  c: VerifiedClaimEntry["clasificacion"],
): ClaimClassification {
  switch (c) {
    case "hecho":
      return "fact";
    case "declaracion":
      return "statement";
    case "version":
      return "version";
    case "opinion":
      return "opinion";
  }
}

async function recordVerificationAuditBestEffort(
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

/**
 * Lista la política activa de umbrales de verificación (US-012) y todo su historial versionado.
 */
export async function listVerificationPolicies(
  client: DossierSupabaseClient,
): Promise<
  DossierServiceResult<{
    activePolicy: VerificationPolicyRecord | null;
    history: VerificationPolicyRecord[];
  }>
> {
  assertServerEnvironment("listVerificationPolicies");

  const res = await client
    .from("editorial_verification_policies")
    .select(
      "id, version_number, is_active, min_composite_priority, min_social_impact, min_independent_sources, require_url_resolution, change_reason, created_by, created_at",
    )
    .order("version_number", { ascending: false })
    .limit(50);

  if (res.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "VERIFICATION_POLICY_FETCH_FAILED",
      message:
        res.error.message ?? "No fue posible consultar las políticas de verificación.",
    };
  }

  const rows = (res.data ?? []) as DbVerificationPolicyRow[];
  const history = rows
    .map(mapVerificationPolicyRow)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const activePolicy = history.find((p) => p.isActive) ?? history[0] ?? null;

  return { ok: true, data: { activePolicy, history } };
}

/**
 * Crea una nueva versión inmutable de política de umbrales de verificación (solo admin humano activo).
 */
export async function createVerificationPolicyVersion(
  client: DossierSupabaseClient,
  actor: DossierActor,
  rawInput: UpdateVerificationPolicyInput,
): Promise<DossierServiceResult<VerificationPolicyRecord>> {
  assertServerEnvironment("createVerificationPolicyVersion");

  const authCheck = assertHumanDossierEditor(actor);
  if (!authCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: authCheck.code,
      message: authCheck.message,
    };
  }

  const parsed = updateVerificationPolicySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ??
        "Configuración de umbral de verificación inválida.",
    };
  }

  const existing = await listVerificationPolicies(client);
  if (!existing.ok) return existing;

  const { activePolicy, history } = existing.data;
  const nextVersion =
    history.reduce((max, item) => Math.max(max, item.versionNumber), 0) + 1;

  if (activePolicy) {
    const deactivate = await client
      .from("editorial_verification_policies")
      .update({ is_active: false })
      .eq("id", activePolicy.id);

    if (deactivate.error) {
      return {
        ok: false,
        statusCode: deactivate.error.code === "42501" ? 403 : 500,
        code: "POLICY_DEACTIVATE_FAILED",
        message:
          deactivate.error.message ??
          "No fue posible desactivar la versión previa de política.",
      };
    }
  }

  const insertRes = await client
    .from("editorial_verification_policies")
    .insert({
      version_number: nextVersion,
      is_active: true,
      min_composite_priority: parsed.data.minCompositePriority,
      min_social_impact: parsed.data.minSocialImpact,
      min_independent_sources: parsed.data.minIndependentSources,
      require_url_resolution: parsed.data.requireUrlResolution,
      change_reason: parsed.data.changeReason,
      created_by: authCheck.adminProfileId,
    })
    .select(
      "id, version_number, is_active, min_composite_priority, min_social_impact, min_independent_sources, require_url_resolution, change_reason, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return {
      ok: false,
      statusCode: insertRes.error?.code === "42501" ? 403 : 500,
      code: "POLICY_CREATE_FAILED",
      message:
        insertRes.error?.message ??
        "No fue posible guardar la nueva versión de política de verificación.",
    };
  }

  const created = mapVerificationPolicyRow(insertRes.data as DbVerificationPolicyRow);
  await recordVerificationAuditBestEffort(client, {
    actorType: "admin",
    actorId: authCheck.adminProfileId,
    action: "editorial.verification_policy_updated",
    entityType: "editorial_verification_policies",
    entityId: created.id,
    versionRef: `v${created.versionNumber}`,
    afterState: {
      minCompositePriority: created.minCompositePriority,
      minSocialImpact: created.minSocialImpact,
      minIndependentSources: created.minIndependentSources,
      requireUrlResolution: created.requireUrlResolution,
    },
    reason: created.changeReason,
  });

  return { ok: true, data: created };
}

/**
 * Ejecuta la verificación de fuentes independientes para un expediente editorial (US-012):
 * - Disparo manual o por umbral configurable de prioridad/impacto.
 * - Contrasta >= 2 fuentes independientes validando automáticamente los enlaces.
 * - Detecta inconsistencias con campo afectado, valores en conflicto y severidad.
 * - Si no hay fuentes independientes suficientes, marca `verificacion_insuficiente` sin inferir veracidad.
 * - Conserva versiones inmutables del reporte en el expediente.
 * - NUNCA decide publicación ni corrige automáticamente la noticia original.
 */
export async function runDossierSourceVerification(
  client: DossierSupabaseClient,
  actor: DossierActor,
  dossierId: string,
  rawInput: Partial<RunDossierVerificationRequestInput> = {},
  options: RunSourceVerificationOptions = {},
): Promise<DossierServiceResult<RunSourceVerificationResult>> {
  assertServerEnvironment("runDossierSourceVerification");

  const isHumanAdmin =
    actor.kind === "human_admin" && actor.role === "admin" && actor.isActive;
  const isAuthorizedWorker = actor.kind === "worker" || actor.kind === "ai";
  if (!isHumanAdmin && !isAuthorizedWorker) {
    return {
      ok: false,
      statusCode: 403,
      code: "FORBIDDEN",
      message:
        "Solo el administrador humano activo o un proceso autorizado puede ejecutar la verificación de fuentes.",
    };
  }

  const parsed = runDossierVerificationRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Parámetros de verificación inválidos.",
    };
  }

  const input = parsed.data;
  const nowFn = options.now ?? (() => new Date());

  // 1. Cargar expediente, política activa, fuentes del expediente, reportes previos y proveedores
  const [dossierRes, policyRes, existingSourcesRes, prevReportsRes, providersRes, adminsRes] =
    await Promise.all([
      client
        .from("editorial_dossiers")
        .select(
          "id, news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256, owner_admin_id, created_at, updated_at",
        )
        .eq("id", dossierId)
        .maybeSingle(),
      listVerificationPolicies(client),
      client
        .from("editorial_dossier_sources")
        .select(
          "id, dossier_id, news_item_id, editorial_source_id, source_name, source_url, source_type, author_or_entity, published_at, consulted_at, excerpt, reliability_tier, availability_status, editor_notes, recorded_by_admin_id, recorded_by_job_id, created_at, updated_at",
        )
        .eq("dossier_id", dossierId)
        .order("consulted_at", { ascending: false }),
      client
        .from("dossier_verification_reports")
        .select(
          "id, dossier_id, news_item_id, report_version, parent_report_id, trigger_mode, policy_id, policy_version, news_content_sha256, verification_status, independent_sources_count, minimum_sources_required, sources_consulted, claims_report, inconsistencies, summary, insufficient_reason, report_payload, provider_config_id, provider_code, model_name, cost_usd, generated_by_actor_type, generated_by_admin_id, generated_by_job_id, created_at",
        )
        .eq("dossier_id", dossierId)
        .order("report_version", { ascending: false })
        .limit(50),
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
      code: "NO_ACTIVE_VERIFICATION_POLICY",
      message:
        "No existe una política activa de verificación. Verifica la migración 0016.",
    };
  }

  // 2. Cargar noticia asociada + última evaluación US-011 + duplicados agrupados US-010
  const [newsRes, evalRes, groupedNewsRes] = await Promise.all([
    client
      .from("news_items")
      .select(
        "id, title, summary, region_scope, suggested_section_key, is_tragic, lifecycle_status, selection_gate, selection_approval_id, content_sha256, canonical_url, media_outlet, author_name, published_source_at, ai_priority, evaluation_scores, created_at",
      )
      .eq("id", dossier.news_item_id)
      .maybeSingle(),
    client
      .from("news_editorial_evaluations")
      .select("id, news_item_id, evaluation_version, composite_priority, scores")
      .eq("news_item_id", dossier.news_item_id)
      .order("evaluation_version", { ascending: false })
      .limit(1),
    client
      .from("news_items")
      .select(
        "id, title, summary, canonical_url, media_outlet, author_name, published_source_at, duplicate_of_news_item_id",
      )
      .eq("duplicate_of_news_item_id", dossier.news_item_id)
      .limit(10),
  ]);

  const newsItem = newsRes.data as DbMinimalNewsExtendedRow | null;
  if (newsRes.error || !newsItem) {
    return {
      ok: false,
      statusCode: 404,
      code: "NEWS_NOT_FOUND",
      message: "La noticia vinculada al expediente no existe.",
    };
  }

  // 3. Evaluar umbral cuando triggerMode === 'threshold'
  let triggerReason = "Solicitud manual del editor.";
  if (input.triggerMode === "threshold") {
    const evalRows = (evalRes.data ?? []) as DbMinimalNewsEvalRow[];
    const latestEval = evalRows[0] ?? null;
    const compositePriority =
      latestEval !== null
        ? Number(latestEval.composite_priority)
        : newsItem.ai_priority ?? null;
    const socialImpactScore =
      latestEval?.scores?.impacto_social ??
      newsItem.evaluation_scores?.impacto_social ??
      null;

    const thresholdCheck = shouldTriggerVerificationByThreshold(
      { compositePriority, socialImpactScore },
      activePolicy,
    );
    triggerReason = thresholdCheck.reason;

    if (!thresholdCheck.triggered) {
      return {
        ok: true,
        data: {
          triggered: false,
          triggerReason,
          report: null,
          reporteVerificacion: null,
          newSourcesPersistedCount: 0,
        },
      };
    }
  }

  // 4. Reunir fuentes candidatas (expediente + duplicados agrupados US-010 + adicionales + discoverer web)
  const existingDossierSources = (existingSourcesRes.data ?? []) as DbDossierSourceRow[];
  const existingUrlSet = new Set(
    existingDossierSources
      .filter((s) => Boolean(s.source_url))
      .map((s) => normalizeComparisonUrl(s.source_url!)),
  );

  const candidates: CandidateSourceInput[] = [];

  for (const src of existingDossierSources) {
    if (!src.source_url) continue;
    candidates.push({
      sourceId: src.id,
      medio: src.source_name,
      url: src.source_url,
      fechaPublicacion: src.published_at ?? NOT_AVAILABLE_VALUE,
      extracto: src.excerpt,
      authorOrEntity: src.author_or_entity,
      reliabilityTier: src.reliability_tier,
    });
  }

  // Incluir la URL canónica de la noticia base si tiene URL y extracto y no está duplicada
  if (newsItem.canonical_url && newsItem.media_outlet && newsItem.media_outlet !== NOT_AVAILABLE_VALUE) {
    candidates.push({
      sourceId: null,
      medio: newsItem.media_outlet,
      url: newsItem.canonical_url,
      fechaPublicacion: newsItem.published_source_at ?? NOT_AVAILABLE_VALUE,
      extracto: `${newsItem.title}. ${newsItem.summary}`.slice(0, 1000),
      authorOrEntity: newsItem.author_name ?? null,
      reliabilityTier: "standard",
    });
  }

  // Incluir fuentes agrupadas del mismo cluster de noticias (US-010) como candidatas independientes
  const groupedItems = (groupedNewsRes.data ?? []) as DbMinimalNewsExtendedRow[];
  for (const dup of groupedItems) {
    if (!dup.canonical_url || !dup.media_outlet || dup.media_outlet === NOT_AVAILABLE_VALUE) {
      continue;
    }
    candidates.push({
      sourceId: null,
      medio: dup.media_outlet,
      url: dup.canonical_url,
      fechaPublicacion: dup.published_source_at ?? NOT_AVAILABLE_VALUE,
      extracto: `${dup.title}. ${dup.summary}`.slice(0, 1000),
      authorOrEntity: dup.author_name ?? null,
      reliabilityTier: "standard",
    });
  }

  // Incluir fuentes adicionales provistas en la solicitud
  for (const extra of input.additionalSources ?? []) {
    candidates.push(extra);
  }

  // Consultar servicio de descubrimiento web inyectable si está configurado
  if (options.sourceDiscoverer) {
    const discovered = await options.sourceDiscoverer({
      newsTitle: dossier.title,
      newsSummary: dossier.summary,
      regionScope: dossier.region_scope,
      existingUrls: candidates.map((c) => c.url),
    });
    candidates.push(...discovered);
  }

  // 5. Ejecutar motor de verificación + validación automática de enlaces
  const linkChecker: SourceLinkChecker | undefined = input.skipLiveLinkCheck
    ? undefined
    : options.linkChecker ?? defaultHttpLinkChecker;

  let reportJson = await buildSourceVerificationReport({
    newsTitle: dossier.title,
    newsSummary: dossier.summary,
    candidateSources: candidates,
    minIndependentSources: activePolicy.minIndependentSources,
    requireUrlResolution: activePolicy.requireUrlResolution && !input.skipLiveLinkCheck,
    linkChecker,
    now: nowFn(),
  });

  const dbProviders = (providersRes.data ?? []) as DbMinimalProviderConfigRow[];
  const verifierProvider =
    dbProviders
      .filter((p) => p.capability === "research" || p.capability === "text")
      .sort((a, b) => a.priority_order - b.priority_order)[0] ?? null;

  let providerCode = verifierProvider?.provider_code ?? "deterministic-verifier";
  let modelName: string = VERIFICATION_ENGINE_VERSION;
  let costUsd = 0;

  if (input.useLlm && options.llmVerifier) {
    const llmRes = await options.llmVerifier({
      newsTitle: dossier.title,
      newsSummary: dossier.summary,
      baseReport: reportJson,
    });
    // Validar estrictamente la salida del LLM contra ReporteVerificacionSchema (guardrail anti-alucinación)
    reportJson = ReporteVerificacionSchema.parse(llmRes.report);
    providerCode = llmRes.providerCode;
    modelName = llmRes.modelName;
    costUsd = Math.max(0, Number(llmRes.costUsd.toFixed(6)));
  }

  // 6. Registrar nuevas fuentes consultadas en editorial_dossier_sources para trazabilidad en el expediente
  let newSourcesPersistedCount = 0;
  const persistedSourceIds: string[] = [];

  for (const src of reportJson.fuentes_consultadas) {
    const normUrl = normalizeComparisonUrl(src.url);
    if (src.source_id) {
      persistedSourceIds.push(src.source_id);
      continue;
    }
    if (existingUrlSet.has(normUrl)) {
      continue;
    }

    const insertSrcRes = await client
      .from("editorial_dossier_sources")
      .insert({
        dossier_id: dossier.id,
        news_item_id: dossier.news_item_id,
        source_name: src.medio,
        source_url: src.url,
        source_type: src.reliability_tier === "high" ? "official" : "web",
        author_or_entity: extractIndependentDomain(src.url),
        published_at:
          src.fecha_publicacion !== NOT_AVAILABLE_VALUE
            ? src.fecha_publicacion
            : null,
        consulted_at: src.hora_consulta,
        excerpt: src.extracto,
        reliability_tier: src.reliability_tier,
        availability_status: src.link_valido ? "available" : "unavailable",
        editor_notes: `Registrada en verificación de fuentes US-012 (HTTP ${src.http_status ?? "sin respuesta"}).`,
        recorded_by_admin_id: isHumanAdmin ? actor.adminProfileId : null,
        recorded_by_job_id: options.productionJobId ?? null,
      })
      .select("id")
      .single();

    if (!insertSrcRes.error && insertSrcRes.data) {
      const createdId = (insertSrcRes.data as { id: string }).id;
      src.source_id = createdId;
      persistedSourceIds.push(createdId);
      existingUrlSet.add(normUrl);
      newSourcesPersistedCount += 1;
    }
  }

  // 7. Guardar fila resumen en news_verifications (reutilizando tabla US-005/US-007)
  const firstValidSource =
    reportJson.fuentes_consultadas.find((s) => s.link_valido) ??
    reportJson.fuentes_consultadas[0] ??
    null;

  if (firstValidSource) {
    const legacyResult =
      reportJson.estado_verificacion === "verificado"
        ? "corroborated"
        : reportJson.estado_verificacion === "con_inconsistencias"
          ? "contradicted"
          : "unconfirmed";

    const primaryClaimType: ClaimClassification = reportJson.claims[0]
      ? mapClaimClassificationToDb(reportJson.claims[0].clasificacion)
      : "pending_verification";

    try {
      await client.from("news_verifications").insert({
        news_item_id: dossier.news_item_id,
        dossier_id: dossier.id,
        source_url: firstValidSource.url,
        consulted_at: firstValidSource.hora_consulta,
        claim_type: primaryClaimType,
        excerpt_summary: reportJson.resumen.slice(0, 800),
        verification_result: legacyResult,
        contrasted_source_ids: persistedSourceIds,
        agreements_summary:
          reportJson.estado_verificacion === "verificado"
            ? `${reportJson.fuentes_independientes_validas} fuentes independientes coinciden sin conflictos.`
            : null,
        contradictions_summary:
          reportJson.inconsistencias.length > 0
            ? reportJson.inconsistencias.map((i) => `[${i.severidad}] ${i.campo}: ${i.descripcion}`).join(" | ")
            : null,
        editorial_criteria: `US-012 política v${activePolicy.versionNumber} (mín. ${activePolicy.minIndependentSources} fuentes independientes; modo ${input.triggerMode}).`,
        pending_items: reportJson.motivo_insuficiencia,
        verified_by_admin_id: isHumanAdmin ? actor.adminProfileId : null,
        verified_by_job_id: options.productionJobId ?? null,
      });
    } catch {
      // No interrumpir si la inserción secundaria en tabla legacy falla.
    }
  }

  // 8. Persistir versión inmutable en dossier_verification_reports
  const prevReports = (prevReportsRes.data ?? []) as DbDossierVerificationReportRow[];
  const latestPrev = prevReports.sort((a, b) => b.report_version - a.report_version)[0] ?? null;
  const nextReportVersion = (latestPrev?.report_version ?? 0) + 1;

  const actorType: "admin" | "worker" | "ai" = isHumanAdmin
    ? "admin"
    : actor.kind === "ai"
      ? "ai"
      : "worker";

  const insertReportRes = await client
    .from("dossier_verification_reports")
    .insert({
      dossier_id: dossier.id,
      news_item_id: dossier.news_item_id,
      report_version: nextReportVersion,
      parent_report_id: latestPrev?.id ?? null,
      trigger_mode: input.triggerMode,
      policy_id: activePolicy.id,
      policy_version: activePolicy.versionNumber,
      news_content_sha256: newsItem.content_sha256,
      verification_status: reportJson.estado_verificacion,
      independent_sources_count: reportJson.fuentes_independientes_validas,
      minimum_sources_required: reportJson.minimo_fuentes_requeridas,
      sources_consulted: reportJson.fuentes_consultadas,
      claims_report: reportJson.claims,
      inconsistencies: reportJson.inconsistencias,
      summary: reportJson.resumen,
      insufficient_reason: reportJson.motivo_insuficiencia,
      report_payload: reportJson as unknown as Record<string, unknown>,
      provider_config_id: verifierProvider?.id ?? null,
      provider_code: providerCode,
      model_name: modelName,
      cost_usd: costUsd,
      generated_by_actor_type: actorType,
      generated_by_admin_id: isHumanAdmin ? actor.adminProfileId : null,
      generated_by_job_id: options.productionJobId ?? null,
    })
    .select(
      "id, dossier_id, news_item_id, report_version, parent_report_id, trigger_mode, policy_id, policy_version, news_content_sha256, verification_status, independent_sources_count, minimum_sources_required, sources_consulted, claims_report, inconsistencies, summary, insufficient_reason, report_payload, provider_config_id, provider_code, model_name, cost_usd, generated_by_actor_type, generated_by_admin_id, generated_by_job_id, created_at",
    )
    .single();

  if (insertReportRes.error || !insertReportRes.data) {
    return {
      ok: false,
      statusCode: insertReportRes.error?.code === "42501" ? 403 : 500,
      code: "VERIFICATION_REPORT_PERSIST_FAILED",
      message:
        insertReportRes.error?.message ??
        "No fue posible guardar el reporte de verificación en el expediente.",
    };
  }

  const savedReportRow = insertReportRes.data as DbDossierVerificationReportRow;

  // 9. Actualizar únicamente estado de verificación en news_items (NUNCA selection_gate, title ni summary)
  const updateNewsRes = await client
    .from("news_items")
    .update({
      verification_status: reportJson.estado_verificacion,
      latest_verification_report_id: savedReportRow.id,
    })
    .eq("id", dossier.news_item_id);

  if (updateNewsRes.error) {
    return {
      ok: false,
      statusCode: updateNewsRes.error.code === "42501" ? 403 : 500,
      code: "NEWS_VERIFICATION_STATUS_UPDATE_FAILED",
      message:
        updateNewsRes.error.message ??
        "El reporte se guardó pero falló la actualización del estado de verificación en la noticia.",
    };
  }

  // 10. Registrar costo en cost_ledger (FR-29) cuando aplique
  if (costUsd > 0 && verifierProvider) {
    try {
      await client.from("cost_ledger").insert({
        provider_config_id: verifierProvider.id,
        production_job_id: options.productionJobId ?? null,
        operation_name: "dossier_source_verification",
        units_consumed: 1,
        unit_type: "verification_report",
        cost_usd: costUsd,
        metadata: {
          dossierId: dossier.id,
          newsItemId: dossier.news_item_id,
          reportId: savedReportRow.id,
          reportVersion: nextReportVersion,
          providerCode,
          modelName,
        },
      });
    } catch {
      // Best-effort en cost_ledger.
    }
  }

  // 11. Registrar en bitácora de auditoría
  await recordVerificationAuditBestEffort(client, {
    actorType: isHumanAdmin ? "admin" : "worker",
    actorId: isHumanAdmin ? actor.adminProfileId : null,
    action: "editorial.dossier_source_verification_completed",
    entityType: "dossier_verification_reports",
    entityId: savedReportRow.id,
    versionRef: `v${nextReportVersion}`,
    afterState: {
      dossierId: dossier.id,
      newsItemId: dossier.news_item_id,
      verificationStatus: reportJson.estado_verificacion,
      independentSourcesCount: reportJson.fuentes_independientes_validas,
      inconsistenciesCount: reportJson.inconsistencias.length,
      triggerMode: input.triggerMode,
      providerCode,
      modelName,
      costUsd,
      selectionGatePreserved: newsItem.selection_gate,
    },
    reason: `Verificación US-012 v${nextReportVersion} (${reportJson.estado_verificacion}); sin auto-corrección ni auto-aprobación.`,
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
      triggered: true,
      triggerReason,
      report: mapVerificationReportRow(savedReportRow, adminNames),
      reporteVerificacion: reportJson,
      newSourcesPersistedCount,
    },
  };
}
