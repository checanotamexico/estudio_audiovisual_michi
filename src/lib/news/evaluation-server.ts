import "server-only";
import { assertServerEnvironment } from "@/lib/env.server";
import { recordCostLedgerNonBlocking } from "@/lib/gemini/cost";
import { evaluateNewsWithGemini } from "@/lib/gemini/editorial-engine";
import {
  CLAIM_NATURES,
  DEFAULT_EVALUATION_WEIGHTS,
  EVALUATION_DIMENSIONS,
  EVALUATION_PROMPT_VERSION,
  EVALUATION_RUBRIC_VERSION,
  EditorialEvaluationOutputSchema,
  EvaluationScoresSchema,
  EvaluationWeightsSchema,
  classifyPriorityBand,
  computeCompositePriority,
  enforceEvaluationGuardrails,
  evaluateNewsItemDeterministic,
  evaluateNewsRequestSchema,
  updateEvaluationWeightsSchema,
  type ClaimNature,
  type EditorialEvaluationOutput,
  type EvaluableNewsInput,
  type EvaluateNewsRequestInput,
  type EvaluationWeightConfigRecord,
  type EvaluationWeights,
  type NewsEvaluationRecord,
  type PriorityBand,
  type ReliabilityFlag,
  type UpdateEvaluationWeightsInput,
} from "@/lib/news/evaluation";
import {
  NEWS_REGIONS,
  NEWS_TOPICS,
  NOT_AVAILABLE_VALUE,
  type NewsRegion,
  type NewsTopic,
} from "@/lib/news/schema";
import type {
  DbEditorialSourceRow,
  DbNewsItemResearchRow,
  DbProviderConfigRow,
  NewsServiceResult,
  NewsSupabaseClient,
} from "@/lib/news/server";

export interface DbEvaluationWeightConfigRow {
  id: string;
  version_number: number;
  is_active: boolean;
  weights: Record<string, number>;
  rubric_version: string;
  change_reason: string;
  created_by: string | null;
  created_at: string;
}

export interface DbNewsEditorialEvaluationRow {
  id: string;
  news_item_id: string;
  evaluation_version: number;
  parent_evaluation_id: string | null;
  news_content_sha256: string;
  weight_config_id: string;
  weight_config_version: number;
  prompt_version: string;
  rubric_version: string;
  scores: Record<string, number>;
  composite_priority: number | string;
  priority_band: PriorityBand;
  reliability_flag: ReliabilityFlag;
  claim_nature: ClaimNature;
  classified_elements: unknown;
  rationale: string;
  cited_source_evidence: unknown;
  missing_data_notes: string[] | null;
  provider_config_id: string | null;
  provider_code: string;
  model_name: string;
  cost_usd: number | string;
  evaluated_by_admin_id: string | null;
  evaluated_by_job_id: string | null;
  created_at: string;
}

export type NewsLlmEvaluator = (params: {
  input: EvaluableNewsInput;
  weights: EvaluationWeights;
}) => Promise<{
  output: EditorialEvaluationOutput;
  providerCode: string;
  modelName: string;
  costUsd: number;
  tokensUsed?: number;
}>;

export interface EvaluateNewsOptions {
  actorType: "admin" | "worker";
  adminProfileId?: string | null;
  productionJobId?: string | null;
  llmEvaluator?: NewsLlmEvaluator;
  recordCostLedger?: boolean;
  now?: () => Date;
}

const evaluateNewsWithGeminiAdapter: NewsLlmEvaluator = async ({
  input,
  weights,
}) => {
  const geminiRes = await evaluateNewsWithGemini({
    headline: input.title,
    content: input.summary || input.title,
    region: input.regionScope,
    sourceUrl: input.canonicalUrl ?? "",
    outlet: input.mediaOutlet,
  });

  const rawScore = Number(geminiRes.evaluation.editorial_score ?? 5);
  const scaledScore = Math.max(
    0,
    Math.min(100, Math.round(rawScore <= 10 ? rawScore * 10 : rawScore)),
  );
  const scores = {
    impacto_social: scaledScore,
    relevancia_institucional: scaledScore,
    urgencia: geminiRes.evaluation.is_tragic
      ? Math.max(scaledScore, 80)
      : scaledScore,
    actualidad: scaledScore,
    consecuencias_mexico: scaledScore,
    interes_publico: scaledScore,
    confiabilidad: input.canonicalUrl ? scaledScore : 20,
  };
  const compositePriority = computeCompositePriority(scores, weights);

  const validClaimTypes = new Set<string>(CLAIM_NATURES);
  const classifiedElements = geminiRes.evaluation.verified_claims
    .slice(0, 6)
    .map((c) => ({
      tipo: (validClaimTypes.has(c.claim_type)
        ? c.claim_type
        : "hecho") as ClaimNature,
      fragmento: c.statement.slice(0, 400) || input.title.slice(0, 400),
      atribucion: c.source_outlet.slice(0, 200) || input.mediaOutlet,
    }));

  if (classifiedElements.length === 0) {
    classifiedElements.push({
      tipo: "hecho",
      fragmento: input.title.slice(0, 400),
      atribucion: input.mediaOutlet.slice(0, 200) || NOT_AVAILABLE_VALUE,
    });
  }

  const citedSourceEvidence: EditorialEvaluationOutput["citedSourceEvidence"] = [
    { campo: "titulo", valor: input.title.slice(0, 400) },
    { campo: "fuente", valor: input.mediaOutlet.slice(0, 400) },
  ];
  if (input.canonicalUrl) {
    citedSourceEvidence.push({
      campo: "url_canonica",
      valor: input.canonicalUrl.slice(0, 400),
    });
  }

  const rawRationale = geminiRes.evaluation.score_rationale?.trim() ?? "";
  const rationale =
    rawRationale.length >= 15
      ? rawRationale.slice(0, 1600)
      : `${rawRationale} (Evaluación editorial Gemini 2.5 Flash para ${input.mediaOutlet}).`.slice(
          0,
          1600,
        );

  return {
    output: {
      promptVersion: EVALUATION_PROMPT_VERSION,
      rubricVersion: EVALUATION_RUBRIC_VERSION,
      scores,
      compositePriority,
      priorityBand: classifyPriorityBand(compositePriority),
      reliabilityFlag: input.canonicalUrl ? "normal" : "baja_confiabilidad",
      claimNature: classifiedElements[0].tipo,
      classifiedElements,
      rationale,
      citedSourceEvidence,
      missingDataNotes: input.canonicalUrl
        ? []
        : ["Sin URL canónica verificable."],
    },
    providerCode: geminiRes.providerCode,
    modelName: geminiRes.modelName,
    costUsd: geminiRes.costUsd,
    tokensUsed: geminiRes.tokensUsed,
  };
};

export interface EvaluateNewsRunReport {
  evaluatedCount: number;
  skippedUpToDateCount: number;
  lowReliabilityCount: number;
  totalCostUsd: number;
  weightConfigVersion: number;
  evaluations: NewsEvaluationRecord[];
}

export function mapWeightConfigRow(
  row: DbEvaluationWeightConfigRow,
): EvaluationWeightConfigRecord {
  const parsed = EvaluationWeightsSchema.safeParse(row.weights);
  return {
    id: row.id,
    versionNumber: row.version_number,
    isActive: row.is_active,
    weights: parsed.success ? parsed.data : { ...DEFAULT_EVALUATION_WEIGHTS },
    rubricVersion: row.rubric_version,
    changeReason: row.change_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export function mapNewsEvaluationRow(
  row: DbNewsEditorialEvaluationRow,
  options?: {
    currentContentSha256?: string;
    activeWeightConfigVersion?: number | null;
  },
): NewsEvaluationRecord {
  const parsedScores = EvaluationScoresSchema.safeParse(row.scores);
  const safeScores = parsedScores.success
    ? parsedScores.data
    : Object.fromEntries(EVALUATION_DIMENSIONS.map((k) => [k, 0])) as Record<
        (typeof EVALUATION_DIMENSIONS)[number],
        number
      >;

  const classifiedElements = Array.isArray(row.classified_elements)
    ? (row.classified_elements as NewsEvaluationRecord["classifiedElements"])
    : [];
  const citedSourceEvidence = Array.isArray(row.cited_source_evidence)
    ? (row.cited_source_evidence as NewsEvaluationRecord["citedSourceEvidence"])
    : [];

  const isStale =
    (options?.currentContentSha256 !== undefined &&
      row.news_content_sha256 !== options.currentContentSha256) ||
    (options?.activeWeightConfigVersion !== undefined &&
      options.activeWeightConfigVersion !== null &&
      row.weight_config_version !== options.activeWeightConfigVersion);

  return {
    id: row.id,
    newsItemId: row.news_item_id,
    evaluationVersion: row.evaluation_version,
    parentEvaluationId: row.parent_evaluation_id,
    newsContentSha256: row.news_content_sha256,
    weightConfigId: row.weight_config_id,
    weightConfigVersion: row.weight_config_version,
    promptVersion: row.prompt_version,
    rubricVersion: row.rubric_version,
    scores: safeScores,
    compositePriority: Number(row.composite_priority ?? 0),
    priorityBand: row.priority_band,
    reliabilityFlag: row.reliability_flag,
    claimNature: row.claim_nature,
    classifiedElements,
    rationale: row.rationale,
    citedSourceEvidence,
    missingDataNotes: row.missing_data_notes ?? [],
    providerConfigId: row.provider_config_id,
    providerCode: row.provider_code,
    modelName: row.model_name,
    costUsd: Number(row.cost_usd ?? 0),
    evaluatedByAdminId: row.evaluated_by_admin_id,
    evaluatedByJobId: row.evaluated_by_job_id,
    createdAt: row.created_at,
    isStale,
  };
}

async function recordEvaluationAuditBestEffort(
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
    // Auditoría secundaria best-effort; la operación ya está persistida.
  }
}

/**
 * Consulta la configuración activa de pesos de 7 dimensiones y todo su historial versionado.
 */
export async function listEvaluationWeightConfigs(
  client: NewsSupabaseClient,
): Promise<
  NewsServiceResult<{
    activeConfig: EvaluationWeightConfigRecord | null;
    history: EvaluationWeightConfigRecord[];
  }>
> {
  assertServerEnvironment("listEvaluationWeightConfigs");

  const res = await client
    .from("editorial_evaluation_weight_configs")
    .select(
      "id, version_number, is_active, weights, rubric_version, change_reason, created_by, created_at",
    )
    .order("version_number", { ascending: false })
    .limit(50);

  if (res.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "WEIGHTS_FETCH_FAILED",
      message: res.error.message ?? "No fue posible consultar los pesos de evaluación.",
    };
  }

  const rows = (res.data ?? []) as DbEvaluationWeightConfigRow[];
  const history = rows
    .map(mapWeightConfigRow)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const activeConfig = history.find((c) => c.isActive) ?? history[0] ?? null;

  return {
    ok: true,
    data: { activeConfig, history },
  };
}

/**
 * Crea una nueva versión inmutable de pesos de evaluación editorial (solo administrador humano activo).
 */
export async function createEvaluationWeightsVersion(
  client: NewsSupabaseClient,
  adminProfileId: string,
  rawInput: UpdateEvaluationWeightsInput,
): Promise<NewsServiceResult<EvaluationWeightConfigRecord>> {
  assertServerEnvironment("createEvaluationWeightsVersion");

  const parsed = updateEvaluationWeightsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ??
        "Configuración de pesos de evaluación inválida.",
    };
  }

  const existingRes = await listEvaluationWeightConfigs(client);
  if (!existingRes.ok) return existingRes;

  const { activeConfig, history } = existingRes.data;
  const maxVersion = history.reduce((max, item) => Math.max(max, item.versionNumber), 0);
  const nextVersion = maxVersion + 1;

  if (activeConfig) {
    const deactivateRes = await client
      .from("editorial_evaluation_weight_configs")
      .update({ is_active: false })
      .eq("id", activeConfig.id);

    if (deactivateRes.error) {
      return {
        ok: false,
        statusCode: deactivateRes.error.code === "42501" ? 403 : 500,
        code: "WEIGHTS_DEACTIVATE_FAILED",
        message:
          deactivateRes.error.message ??
          "No fue posible desactivar la versión anterior de pesos.",
      };
    }
  }

  const insertRes = await client
    .from("editorial_evaluation_weight_configs")
    .insert({
      version_number: nextVersion,
      is_active: true,
      weights: parsed.data.weights,
      rubric_version: parsed.data.rubricVersion || EVALUATION_RUBRIC_VERSION,
      change_reason: parsed.data.changeReason,
      created_by: adminProfileId,
    })
    .select(
      "id, version_number, is_active, weights, rubric_version, change_reason, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return {
      ok: false,
      statusCode: insertRes.error?.code === "42501" ? 403 : 500,
      code: "WEIGHTS_CREATE_FAILED",
      message:
        insertRes.error?.message ??
        "No fue posible guardar la nueva versión de pesos editoriales.",
    };
  }

  const created = mapWeightConfigRow(insertRes.data as DbEvaluationWeightConfigRow);
  await recordEvaluationAuditBestEffort(client, {
    actorType: "admin",
    actorId: adminProfileId,
    action: "editorial.evaluation_weights_updated",
    entityType: "editorial_evaluation_weight_configs",
    entityId: created.id,
    versionRef: `v${created.versionNumber}`,
    afterState: {
      versionNumber: created.versionNumber,
      weights: created.weights,
      rubricVersion: created.rubricVersion,
    },
    reason: created.changeReason,
  });

  return { ok: true, data: created };
}

/**
 * Evalúa una o varias noticias en las 7 dimensiones editoriales, registra la versión inmutable
 * en `news_editorial_evaluations`, actualiza los campos de evaluación en `news_items` y
 * NUNCA altera `selection_gate` ni `selection_approval_id` (la aprobación sigue siendo humana, US-008).
 */
export async function evaluateNewsItems(
  client: NewsSupabaseClient,
  rawInput: Partial<EvaluateNewsRequestInput>,
  options: EvaluateNewsOptions,
): Promise<NewsServiceResult<EvaluateNewsRunReport>> {
  assertServerEnvironment("evaluateNewsItems");

  const parsed = evaluateNewsRequestSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Parámetros de evaluación inválidos.",
    };
  }

  const input = parsed.data;
  const nowFn = options.now ?? (() => new Date());

  // 1. Cargar configuración activa de pesos, noticias, fuentes, evaluaciones previas y proveedores
  const [weightsRes, itemsRes, sourcesRes, prevEvalsRes, providersRes] =
    await Promise.all([
      listEvaluationWeightConfigs(client),
      client
        .from("news_items")
        .select(
          "id, source_id, external_ref, title, summary, region_scope, suggested_section_key, lifecycle_status, selection_gate, content_sha256, published_source_at, canonical_url, media_outlet, author_name, language_code, regions, topic_key, consulted_at, raw_payload, dedupe_cluster_key, duplicate_of_news_item_id, similarity_score, collected_by_job_id, latest_evaluation_id, reliability_flag, claim_nature, created_at",
        )
        .order("created_at", { ascending: false })
        .limit(300),
      client
        .from("editorial_sources")
        .select(
          "id, slug, name, source_type, region_scope, base_url, reliability_tier, topics, fetch_config, schedule_cron, rate_limit_per_hour, is_active, last_consulted_at, last_fetch_status, last_error, created_at",
        )
        .limit(100),
      client
        .from("news_editorial_evaluations")
        .select(
          "id, news_item_id, evaluation_version, parent_evaluation_id, news_content_sha256, weight_config_id, weight_config_version, prompt_version, rubric_version, scores, composite_priority, priority_band, reliability_flag, claim_nature, classified_elements, rationale, cited_source_evidence, missing_data_notes, provider_config_id, provider_code, model_name, cost_usd, evaluated_by_admin_id, evaluated_by_job_id, created_at",
        )
        .order("evaluation_version", { ascending: false })
        .limit(500),
      client
        .from("provider_configs")
        .select(
          "id, capability, provider_code, display_name, priority_order, non_secret_config, is_active",
        )
        .eq("is_active", true)
        .limit(20),
    ]);

  if (!weightsRes.ok) return weightsRes;
  if (!weightsRes.data.activeConfig) {
    return {
      ok: false,
      statusCode: 409,
      code: "NO_ACTIVE_WEIGHT_CONFIG",
      message:
        "No existe una configuración activa de pesos editoriales. Verifica la migración 0015.",
    };
  }

  const firstErr = itemsRes.error ?? sourcesRes.error ?? prevEvalsRes.error;
  if (firstErr) {
    return {
      ok: false,
      statusCode: 500,
      code: "EVALUATION_CONTEXT_FAILED",
      message:
        firstErr.message ?? "No fue posible cargar el contexto de noticias para evaluar.",
    };
  }

  const activeWeightConfig = weightsRes.data.activeConfig;
  const allDbItems = (itemsRes.data ?? []) as DbNewsItemResearchRow[];
  const dbSources = (sourcesRes.data ?? []) as DbEditorialSourceRow[];
  const dbPrevEvals = (prevEvalsRes.data ?? []) as DbNewsEditorialEvaluationRow[];
  const dbProviders = (providersRes.data ?? []) as DbProviderConfigRow[];

  const sourceById = new Map(dbSources.map((s) => [s.id, s]));
  const dupCountByParent = new Map<string, number>();
  const primaryItems: DbNewsItemResearchRow[] = [];

  for (const row of allDbItems) {
    if (row.duplicate_of_news_item_id) {
      dupCountByParent.set(
        row.duplicate_of_news_item_id,
        (dupCountByParent.get(row.duplicate_of_news_item_id) ?? 0) + 1,
      );
    } else {
      primaryItems.push(row);
    }
  }

  const targetIds = input.newsItemIds ? new Set(input.newsItemIds) : null;
  const targetItems = targetIds
    ? primaryItems.filter((item) => targetIds.has(item.id))
    : primaryItems;

  // Última evaluación por noticia (mayor evaluation_version)
  const latestEvalByNewsId = new Map<string, DbNewsEditorialEvaluationRow>();
  for (const ev of dbPrevEvals) {
    const existing = latestEvalByNewsId.get(ev.news_item_id);
    if (!existing || ev.evaluation_version > existing.evaluation_version) {
      latestEvalByNewsId.set(ev.news_item_id, ev);
    }
  }

  const textProvider =
    dbProviders
      .filter((p) => p.capability === "text" || p.capability === "research")
      .sort((a, b) => a.priority_order - b.priority_order)[0] ?? null;

  const createdEvaluations: NewsEvaluationRecord[] = [];
  let skippedUpToDateCount = 0;
  let lowReliabilityCount = 0;
  let totalCostUsd = 0;

  for (const item of targetItems) {
    const prevEval = latestEvalByNewsId.get(item.id) ?? null;
    const isUpToDate =
      prevEval !== null &&
      prevEval.news_content_sha256 === item.content_sha256 &&
      prevEval.weight_config_version === activeWeightConfig.versionNumber;

    if (isUpToDate && !input.forceReevaluate) {
      skippedUpToDateCount += 1;
      continue;
    }

    const src = item.source_id ? sourceById.get(item.source_id) ?? null : null;
    const validRegions = (item.regions ?? []).filter((r): r is NewsRegion =>
      (NEWS_REGIONS as readonly string[]).includes(r),
    );
    const validTopic: NewsTopic =
      item.topic_key && (NEWS_TOPICS as readonly string[]).includes(item.topic_key)
        ? (item.topic_key as NewsTopic)
        : item.suggested_section_key &&
            (NEWS_TOPICS as readonly string[]).includes(item.suggested_section_key)
          ? (item.suggested_section_key as NewsTopic)
          : "general";

    const evaluableInput: EvaluableNewsInput = {
      id: item.id,
      title: item.title,
      summary: item.summary,
      mediaOutlet: item.media_outlet ?? src?.name ?? NOT_AVAILABLE_VALUE,
      authorName: item.author_name ?? NOT_AVAILABLE_VALUE,
      canonicalUrl: item.canonical_url,
      regionScope: item.region_scope,
      regions: validRegions.length > 0 ? validRegions : [item.region_scope],
      topicKey: validTopic,
      publishedSourceAt: item.published_source_at,
      consultedAt: item.consulted_at,
      sourceReliabilityTier: src?.reliability_tier ?? "standard",
      sourceType: src?.source_type ?? null,
      duplicateCount: dupCountByParent.get(item.id) ?? 0,
    };

    let output: EditorialEvaluationOutput;
    let providerCode = textProvider?.provider_code ?? "deterministic-rubric";
    let modelName: string = EVALUATION_RUBRIC_VERSION;
    let costUsd = 0;
    let tokensUsed = 0;

    if (input.useLlm) {
      const evaluator = options.llmEvaluator ?? evaluateNewsWithGeminiAdapter;
      const llmRes = await evaluator({
        input: evaluableInput,
        weights: activeWeightConfig.weights,
      });
      const validated = EditorialEvaluationOutputSchema.parse(llmRes.output);
      output = enforceEvaluationGuardrails(
        validated,
        evaluableInput,
        activeWeightConfig.weights,
      );
      providerCode = llmRes.providerCode;
      modelName = llmRes.modelName;
      costUsd = Math.max(0, Number(llmRes.costUsd.toFixed(6)));
      tokensUsed = Math.max(0, Number(llmRes.tokensUsed ?? 0));
    } else {
      output = evaluateNewsItemDeterministic(
        evaluableInput,
        activeWeightConfig.weights,
        nowFn(),
      );
    }

    const nextVersion = (prevEval?.evaluation_version ?? 0) + 1;
    const insertEvalRes = await client
      .from("news_editorial_evaluations")
      .insert({
        news_item_id: item.id,
        evaluation_version: nextVersion,
        parent_evaluation_id: prevEval?.id ?? null,
        news_content_sha256: item.content_sha256,
        weight_config_id: activeWeightConfig.id,
        weight_config_version: activeWeightConfig.versionNumber,
        prompt_version: output.promptVersion,
        rubric_version: output.rubricVersion,
        scores: output.scores,
        composite_priority: output.compositePriority,
        priority_band: output.priorityBand,
        reliability_flag: output.reliabilityFlag,
        claim_nature: output.claimNature,
        classified_elements: output.classifiedElements,
        rationale: output.rationale,
        cited_source_evidence: output.citedSourceEvidence,
        missing_data_notes: output.missingDataNotes,
        provider_config_id: textProvider?.id ?? null,
        provider_code: providerCode,
        model_name: modelName,
        cost_usd: costUsd,
        evaluated_by_admin_id:
          options.actorType === "admin" ? (options.adminProfileId ?? null) : null,
        evaluated_by_job_id: options.productionJobId ?? null,
      })
      .select(
        "id, news_item_id, evaluation_version, parent_evaluation_id, news_content_sha256, weight_config_id, weight_config_version, prompt_version, rubric_version, scores, composite_priority, priority_band, reliability_flag, claim_nature, classified_elements, rationale, cited_source_evidence, missing_data_notes, provider_config_id, provider_code, model_name, cost_usd, evaluated_by_admin_id, evaluated_by_job_id, created_at",
      )
      .single();

    if (insertEvalRes.error || !insertEvalRes.data) {
      return {
        ok: false,
        statusCode: insertEvalRes.error?.code === "42501" ? 403 : 500,
        code: "EVALUATION_PERSIST_FAILED",
        message:
          insertEvalRes.error?.message ??
          `No fue posible registrar la evaluación para la noticia '${item.title}'.`,
      };
    }

    const savedRow = insertEvalRes.data as DbNewsEditorialEvaluationRow;

    // IMPORTANTE (US-011 / US-008): jamás modificar selection_gate ni selection_approval_id.
    const nextLifecycle =
      item.lifecycle_status === "ingested" || item.lifecycle_status === "discovered"
        ? "evaluated"
        : item.lifecycle_status;

    const updateNewsRes = await client
      .from("news_items")
      .update({
        evaluation_scores: output.scores,
        ai_priority: Math.round(output.compositePriority),
        ai_rationale: output.rationale,
        latest_evaluation_id: savedRow.id,
        reliability_flag: output.reliabilityFlag,
        claim_nature: output.claimNature,
        lifecycle_status: nextLifecycle,
      })
      .eq("id", item.id);

    if (updateNewsRes.error) {
      return {
        ok: false,
        statusCode: updateNewsRes.error.code === "42501" ? 403 : 500,
        code: "NEWS_EVALUATION_LINK_FAILED",
        message:
          updateNewsRes.error.message ??
          "La evaluación se registró pero falló el enlace en news_items.",
      };
    }

    // Registra tokens y costo en cost_ledger solo desde worker/cron (service_role)
    // sin bloquear la evaluación si falla o falta provider_config_id.
    if (
      (options.actorType === "worker" || options.recordCostLedger) &&
      (costUsd > 0 || tokensUsed > 0)
    ) {
      const matchingProvider =
        dbProviders.find((p) => p.provider_code === providerCode) ?? textProvider;
      await recordCostLedgerNonBlocking(
        client as unknown as {
          from: (table: string) => {
            insert: (row: Record<string, unknown>) => PromiseLike<{ error?: unknown }>;
          };
        },
        {
          providerConfigId: matchingProvider?.id,
          productionJobId: options.productionJobId ?? null,
          processType: "editorial_news_evaluation",
          usageUnits: tokensUsed,
          unitType: "tokens",
          costUsd,
        },
      );
    }

    await recordEvaluationAuditBestEffort(client, {
      actorType: options.actorType,
      actorId: options.adminProfileId ?? null,
      action: "editorial.news_evaluated",
      entityType: "news_editorial_evaluations",
      entityId: savedRow.id,
      versionRef: `v${nextVersion}`,
      afterState: {
        newsItemId: item.id,
        compositePriority: output.compositePriority,
        priorityBand: output.priorityBand,
        reliabilityFlag: output.reliabilityFlag,
        claimNature: output.claimNature,
        weightConfigVersion: activeWeightConfig.versionNumber,
        providerCode,
        modelName,
        costUsd,
        selectionGatePreserved: item.selection_gate,
      },
      reason: `Evaluación editorial v${nextVersion} (pesos v${activeWeightConfig.versionNumber}); sin aprobación automática.`,
    });

    const mapped = mapNewsEvaluationRow(savedRow, {
      currentContentSha256: item.content_sha256,
      activeWeightConfigVersion: activeWeightConfig.versionNumber,
    });
    createdEvaluations.push(mapped);
    if (mapped.reliabilityFlag === "baja_confiabilidad") {
      lowReliabilityCount += 1;
    }
    totalCostUsd += costUsd;
  }

  return {
    ok: true,
    data: {
      evaluatedCount: createdEvaluations.length,
      skippedUpToDateCount,
      lowReliabilityCount,
      totalCostUsd: Number(totalCostUsd.toFixed(6)),
      weightConfigVersion: activeWeightConfig.versionNumber,
      evaluations: createdEvaluations,
    },
  };
}
