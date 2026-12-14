import "server-only";
import { createHash } from "node:crypto";
import {
  canonicalizeUrl,
  findDuplicateMatch,
  normalizeRawEntryToNoticiaRaw,
  parseAllowedHtmlPage,
  parseNewsApiJson,
  parseRssOrAtomFeed,
  type DedupeCandidate,
  type RawFeedItem,
} from "@/lib/news/normalizer";
import {
  NEWS_REGIONS,
  NEWS_TOPICS,
  NOT_AVAILABLE_VALUE,
  createNewsSourceSchema,
  newsCenterFilterSchema,
  triggerResearchRunSchema,
  type CreateNewsSourceInput,
  type FetchStatus,
  type GroupedDuplicateItem,
  type NewsCenterFilters,
  type NewsCenterSnapshot,
  type NewsItemView,
  type NewsRegion,
  type NewsSourceRecord,
  type NewsSourceType,
  type NewsTopic,
  type NoticiaRaw,
  type ResearchJobRecord,
  type SourceFetchLogRecord,
  type SourceReliabilityTier,
  type TriggerResearchRunInput,
} from "@/lib/news/schema";
import { assertServerEnvironment } from "@/lib/env.server";
import {
  mapNewsEvaluationRow,
  mapWeightConfigRow,
  type DbEvaluationWeightConfigRow,
  type DbNewsEditorialEvaluationRow,
} from "@/lib/news/evaluation-server";

// =============================================================================
// Tipos crudos de PostgreSQL
// =============================================================================

export interface DbEditorialSourceRow {
  id: string;
  slug: string;
  name: string;
  source_type: NewsSourceType;
  region_scope: NewsRegion;
  base_url: string | null;
  reliability_tier: SourceReliabilityTier;
  topics: string[] | null;
  fetch_config: Record<string, unknown> | null;
  schedule_cron: string | null;
  rate_limit_per_hour: number | null;
  is_active: boolean;
  last_consulted_at: string | null;
  last_fetch_status: FetchStatus | null;
  last_error: string | null;
  created_at: string;
}

export interface DbNewsItemResearchRow {
  id: string;
  source_id: string | null;
  external_ref: string | null;
  title: string;
  summary: string;
  region_scope: NewsRegion;
  suggested_section_key: string | null;
  lifecycle_status: string;
  selection_gate: "awaiting_approval" | "approved" | "rejected";
  content_sha256: string;
  published_source_at: string | null;
  canonical_url: string | null;
  media_outlet: string | null;
  author_name: string | null;
  language_code: string | null;
  regions: string[] | null;
  topic_key: string | null;
  consulted_at: string | null;
  raw_payload: Record<string, unknown> | null;
  dedupe_cluster_key: string | null;
  duplicate_of_news_item_id: string | null;
  similarity_score: number | null;
  collected_by_job_id: string | null;
  latest_evaluation_id?: string | null;
  reliability_flag?: "normal" | "baja_confiabilidad" | null;
  claim_nature?: "hecho" | "declaracion" | "version" | "opinion" | null;
  created_at: string;
}

export interface DbSourceFetchLogRow {
  id: string;
  production_job_id: string | null;
  source_id: string;
  consulted_at: string;
  status: FetchStatus;
  http_status: number | null;
  items_fetched: number;
  items_created: number;
  items_deduplicated: number;
  duration_ms: number | null;
  cache_hit: boolean;
  cost_usd: number | string;
  error_code: string | null;
  error_message: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface DbProductionJobRow {
  id: string;
  job_type: string;
  idempotency_key: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
  next_retry_at: string | null;
  checkpoint_payload: Record<string, unknown> | null;
  input_payload: Record<string, unknown> | null;
  output_payload: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface DbProviderConfigRow {
  id: string;
  capability: string;
  provider_code: string;
  display_name: string;
  priority_order: number;
  non_secret_config: Record<string, unknown> | null;
  is_active: boolean;
}

interface PostgresLikeError {
  code?: string | null;
  message?: string | null;
}

interface QueryResult<T> {
  data: T | null;
  error: PostgresLikeError | null;
}

interface SelectChain<T> extends PromiseLike<QueryResult<T[]>> {
  eq(column: string, value: unknown): SelectChain<T>;
  in(column: string, values: unknown[]): SelectChain<T>;
  gte(column: string, value: unknown): SelectChain<T>;
  order(column: string, options?: { ascending?: boolean }): SelectChain<T>;
  limit(count: number): SelectChain<T>;
  maybeSingle(): PromiseLike<QueryResult<T>>;
}

interface InsertChain<T> extends PromiseLike<QueryResult<T>> {
  select(columns?: string): {
    single(): PromiseLike<QueryResult<T>>;
    maybeSingle(): PromiseLike<QueryResult<T>>;
  };
}

interface UpdateChain<T> extends PromiseLike<QueryResult<T>> {
  eq(column: string, value: unknown): UpdateChain<T>;
  select(columns?: string): {
    single(): PromiseLike<QueryResult<T>>;
    maybeSingle(): PromiseLike<QueryResult<T>>;
  };
}

export interface NewsSupabaseClient {
  from(table: string): {
    select(columns: string): SelectChain<unknown>;
    insert(values: Record<string, unknown>): InsertChain<unknown>;
    update(values: Record<string, unknown>): UpdateChain<unknown>;
  };
}

export type NewsServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; statusCode: number; code: string; message: string };

export interface SourceFetchResponse {
  ok: boolean;
  status: number;
  contentType: string;
  bodyText: string;
}

export type SourceHttpFetcher = (
  url: string,
  options: { timeoutMs: number; source: NewsSourceRecord },
) => Promise<SourceFetchResponse>;

export type NewsLlmEnricher = (params: {
  raw: RawFeedItem;
  source: NewsSourceRecord;
}) => Promise<{
  resumen?: string;
  tema?: NewsTopic;
  costUsd?: number;
}>;

export interface RunNewsResearchOptions {
  actorType: "admin" | "worker";
  adminProfileId?: string | null;
  fetcher?: SourceHttpFetcher;
  llmEnricher?: NewsLlmEnricher;
  now?: () => Date;
  idempotencyKey?: string;
}

export interface SourceRunSummary {
  sourceId: string;
  sourceSlug: string;
  sourceName: string;
  regionScope: NewsRegion;
  status: FetchStatus;
  httpStatus: number | null;
  itemsFetched: number;
  itemsCreated: number;
  itemsDeduplicated: number;
  cacheHit: boolean;
  costUsd: number;
  durationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
  consultedAt: string;
}

export interface ResearchRunReport {
  jobId: string;
  status: "succeeded" | "paused" | "failed";
  resumable: boolean;
  triggerMode: "on_demand" | "scheduled";
  totalSourcesTargeted: number;
  sourcesSucceeded: number;
  sourcesCached: number;
  sourcesFailed: number;
  itemsFetched: number;
  itemsCreated: number;
  itemsDeduplicated: number;
  totalCostUsd: number;
  coverageCounts: Record<NewsRegion, number>;
  sourceSummaries: SourceRunSummary[];
  createdNoticias: NoticiaRaw[];
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function mapSourceRow(row: DbEditorialSourceRow): NewsSourceRecord {
  const validTopics = (row.topics ?? []).filter((t): t is NewsTopic =>
    (NEWS_TOPICS as readonly string[]).includes(t),
  );
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    sourceType: row.source_type,
    regionScope: row.region_scope,
    baseUrl: row.base_url,
    reliabilityTier: row.reliability_tier,
    topics: validTopics.length > 0 ? validTopics : ["general"],
    fetchConfig: row.fetch_config ?? {},
    scheduleCron: row.schedule_cron,
    rateLimitPerHour: row.rate_limit_per_hour ?? 60,
    isActive: row.is_active,
    lastConsultedAt: row.last_consulted_at,
    lastFetchStatus: row.last_fetch_status,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function emptyCoverageCounts(): Record<NewsRegion, number> {
  return {
    mexico: 0,
    queretaro: 0,
    cdmx: 0,
    edomex: 0,
    internacional: 0,
  };
}

async function defaultHttpFetcher(
  url: string,
  options: { timeoutMs: number },
): Promise<SourceFetchResponse> {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "user-agent": "MichinoticieroEditorialBot/1.0 (+https://michinoticiero.mx)",
      accept: "application/rss+xml, application/atom+xml, application/xml, application/json, text/html;q=0.9",
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  });

  const bodyText = await response.text();
  return {
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    bodyText,
  };
}

function parseSourceBody(
  source: NewsSourceRecord,
  response: SourceFetchResponse,
  sourceUrl: string,
  maxItems: number,
): RawFeedItem[] {
  const contentType = response.contentType.toLowerCase();
  const trimmed = response.bodyText.trim();

  if (
    source.sourceType === "api" ||
    contentType.includes("application/json") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[")
  ) {
    const json = JSON.parse(trimmed);
    return parseNewsApiJson(json, maxItems);
  }

  if (
    source.sourceType === "rss" ||
    contentType.includes("xml") ||
    contentType.includes("rss") ||
    contentType.includes("atom") ||
    /<(rss|feed)\b/i.test(trimmed)
  ) {
    return parseRssOrAtomFeed(trimmed, maxItems);
  }

  return parseAllowedHtmlPage(trimmed, sourceUrl, maxItems);
}

async function recordAuditBestEffort(
  client: NewsSupabaseClient,
  params: {
    actorType: "admin" | "worker";
    actorId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    versionRef?: string | null;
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
      version_ref: params.versionRef ?? null,
      after_state: params.afterState ?? null,
      reason: params.reason,
    });
  } catch {
    // No interrumpir flujo principal si falla auditoría secundaria.
  }
}

/**
 * Consulta el Centro de Noticias filtrable por región, tema, medio, fecha y búsqueda.
 * Los duplicados agrupados NO aparecen como propuestas separadas; se adjuntan al ítem principal.
 */
export async function getNewsCenterSnapshot(
  client: NewsSupabaseClient,
  rawFilters: NewsCenterFilters = {},
): Promise<NewsCenterSnapshot> {
  assertServerEnvironment("getNewsCenterSnapshot");

  const parsedFilters = newsCenterFilterSchema.safeParse(rawFilters);
  const filters: NewsCenterFilters = parsedFilters.success ? parsedFilters.data : {};

  try {
    const [itemsRes, sourcesRes, logsRes, jobsRes, weightsRes, evaluationsRes] =
      await Promise.all([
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
          .order("region_scope", { ascending: true })
          .limit(100),
        client
          .from("news_source_fetch_logs")
          .select(
            "id, production_job_id, source_id, consulted_at, status, http_status, items_fetched, items_created, items_deduplicated, duration_ms, cache_hit, cost_usd, error_code, error_message, metadata, created_at",
          )
          .order("consulted_at", { ascending: false })
          .limit(100),
        client
          .from("production_jobs")
          .select(
            "id, job_type, idempotency_key, status, attempt_count, max_attempts, next_retry_at, checkpoint_payload, input_payload, output_payload, error_code, error_message, started_at, finished_at, created_at",
          )
          .eq("job_type", "news_research")
          .order("created_at", { ascending: false })
          .limit(25),
        client
          .from("editorial_evaluation_weight_configs")
          .select(
            "id, version_number, is_active, weights, rubric_version, change_reason, created_by, created_at",
          )
          .order("version_number", { ascending: false })
          .limit(50),
        client
          .from("news_editorial_evaluations")
          .select(
            "id, news_item_id, evaluation_version, parent_evaluation_id, news_content_sha256, weight_config_id, weight_config_version, prompt_version, rubric_version, scores, composite_priority, priority_band, reliability_flag, claim_nature, classified_elements, rationale, cited_source_evidence, missing_data_notes, provider_config_id, provider_code, model_name, cost_usd, evaluated_by_admin_id, evaluated_by_job_id, created_at",
          )
          .order("evaluation_version", { ascending: false })
          .limit(500),
      ]);

    const firstError =
      itemsRes.error ??
      sourcesRes.error ??
      logsRes.error ??
      jobsRes.error ??
      weightsRes.error ??
      evaluationsRes.error;
    if (firstError) {
      return {
        status: "error",
        errorMessage: firstError.message ?? "No fue posible consultar el Centro de Noticias.",
        items: [],
        sources: [],
        fetchLogs: [],
        recentJobs: [],
        activeWeightConfig: null,
        weightConfigHistory: [],
        availableMediaOutlets: [],
        coverageCounts: emptyCoverageCounts(),
        totals: {
          uniqueItems: 0,
          groupedDuplicates: 0,
          activeSources: 0,
          failedFetchesLast24h: 0,
          resumableJobs: 0,
          totalRunCostUsd: 0,
          evaluatedItems: 0,
          lowReliabilityItems: 0,
          totalEvaluationCostUsd: 0,
        },
      };
    }

    const dbItems = (itemsRes.data ?? []) as DbNewsItemResearchRow[];
    const dbSources = (sourcesRes.data ?? []) as DbEditorialSourceRow[];
    const dbLogs = (logsRes.data ?? []) as DbSourceFetchLogRow[];
    const dbJobs = (jobsRes.data ?? []) as DbProductionJobRow[];
    const dbWeightConfigs = (weightsRes.data ?? []) as DbEvaluationWeightConfigRow[];
    const dbEvaluations = (evaluationsRes.data ?? []) as DbNewsEditorialEvaluationRow[];

    const weightConfigHistory = dbWeightConfigs
      .map(mapWeightConfigRow)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    const activeWeightConfig =
      weightConfigHistory.find((w) => w.isActive) ?? weightConfigHistory[0] ?? null;

    const latestEvalByNewsId = new Map<string, DbNewsEditorialEvaluationRow>();
    for (const ev of dbEvaluations) {
      const existing = latestEvalByNewsId.get(ev.news_item_id);
      if (!existing || ev.evaluation_version > existing.evaluation_version) {
        latestEvalByNewsId.set(ev.news_item_id, ev);
      }
    }

    const sources = dbSources.map(mapSourceRow);
    const sourceById = new Map(sources.map((s) => [s.id, s]));

    // Agrupar duplicados bajo su ítem primario
    const duplicatesByParent = new Map<string, GroupedDuplicateItem[]>();
    const primaryRows: DbNewsItemResearchRow[] = [];

    for (const row of dbItems) {
      if (row.duplicate_of_news_item_id) {
        const list = duplicatesByParent.get(row.duplicate_of_news_item_id) ?? [];
        const src = row.source_id ? sourceById.get(row.source_id) : null;
        list.push({
          id: row.id,
          title: row.title,
          mediaOutlet: row.media_outlet ?? src?.name ?? NOT_AVAILABLE_VALUE,
          canonicalUrl: row.canonical_url,
          similarityScore: row.similarity_score,
          consultedAt: row.consulted_at,
        });
        duplicatesByParent.set(row.duplicate_of_news_item_id, list);
      } else {
        primaryRows.push(row);
      }
    }

    const allPrimaryViews: NewsItemView[] = primaryRows.map((row) => {
      const src = row.source_id ? sourceById.get(row.source_id) : null;
      const grouped = duplicatesByParent.get(row.id) ?? [];
      const regions = (row.regions ?? []).filter((r): r is NewsRegion =>
        (NEWS_REGIONS as readonly string[]).includes(r),
      );
      const validTopic: NewsTopic =
        row.topic_key && (NEWS_TOPICS as readonly string[]).includes(row.topic_key)
          ? (row.topic_key as NewsTopic)
          : row.suggested_section_key &&
              (NEWS_TOPICS as readonly string[]).includes(row.suggested_section_key)
            ? (row.suggested_section_key as NewsTopic)
            : "general";

      const latestEvalRow = latestEvalByNewsId.get(row.id) ?? null;
      const mappedEvaluation = latestEvalRow
        ? mapNewsEvaluationRow(latestEvalRow, {
            currentContentSha256: row.content_sha256,
            activeWeightConfigVersion: activeWeightConfig?.versionNumber ?? null,
          })
        : null;

      return {
        id: row.id,
        sourceId: row.source_id,
        title: row.title,
        summary: row.summary,
        mediaOutlet: row.media_outlet ?? src?.name ?? NOT_AVAILABLE_VALUE,
        authorName: row.author_name ?? NOT_AVAILABLE_VALUE,
        canonicalUrl: row.canonical_url,
        regionScope: row.region_scope,
        regions: regions.length > 0 ? regions : [row.region_scope],
        topicKey: validTopic,
        languageCode: row.language_code ?? NOT_AVAILABLE_VALUE,
        publishedSourceAt: row.published_source_at,
        consultedAt: row.consulted_at,
        lifecycleStatus: row.lifecycle_status,
        selectionGate: row.selection_gate,
        contentSha256: row.content_sha256,
        dedupeClusterKey: row.dedupe_cluster_key,
        duplicateCount: grouped.length,
        groupedDuplicates: grouped,
        rawPayload: row.raw_payload ?? {},
        evaluation: mappedEvaluation
          ? {
              ...mappedEvaluation,
              isStale: Boolean(mappedEvaluation.isStale),
            }
          : null,
        createdAt: row.created_at,
      };
    });

    const coverageCounts = emptyCoverageCounts();
    const mediaSet = new Set<string>();
    for (const item of allPrimaryViews) {
      coverageCounts[item.regionScope] += 1;
      if (item.mediaOutlet && item.mediaOutlet !== NOT_AVAILABLE_VALUE) {
        mediaSet.add(item.mediaOutlet);
      }
    }

    const filteredItems = allPrimaryViews
      .filter((item) => {
        if (filters.region && !item.regions.includes(filters.region) && item.regionScope !== filters.region) {
          return false;
        }
        if (filters.topic && item.topicKey !== filters.topic) {
          return false;
        }
        if (
          filters.media &&
          !item.mediaOutlet.toLowerCase().includes(filters.media.toLowerCase())
        ) {
          return false;
        }
        if (filters.date) {
          const refDate = (item.consultedAt ?? item.createdAt).slice(0, 10);
          if (refDate !== filters.date) return false;
        }
        if (filters.query) {
          const q = filters.query.toLowerCase();
          const matches =
            item.title.toLowerCase().includes(q) ||
            item.summary.toLowerCase().includes(q) ||
            item.mediaOutlet.toLowerCase().includes(q);
          if (!matches) return false;
        }
        if (filters.dimension) {
          if (!item.evaluation) return false;
          const threshold = filters.minScore ?? 60;
          if (item.evaluation.scores[filters.dimension] < threshold) return false;
        }
        if (filters.priorityBand) {
          if (!item.evaluation || item.evaluation.priorityBand !== filters.priorityBand) {
            return false;
          }
        }
        if (filters.claimNature) {
          if (!item.evaluation || item.evaluation.claimNature !== filters.claimNature) {
            return false;
          }
        }
        if (filters.reliabilityFlag) {
          if (
            !item.evaluation ||
            item.evaluation.reliabilityFlag !== filters.reliabilityFlag
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (filters.sortBy === "consulted_at") {
          return (b.consultedAt ?? b.createdAt).localeCompare(
            a.consultedAt ?? a.createdAt,
          );
        }
        // Ordenamiento por defecto US-011: prioridad compuesta DESC (evaluadas primero)
        const pa = a.evaluation ? a.evaluation.compositePriority : -1;
        const pb = b.evaluation ? b.evaluation.compositePriority : -1;
        if (pb !== pa) return pb - pa;
        return (b.consultedAt ?? b.createdAt).localeCompare(
          a.consultedAt ?? a.createdAt,
        );
      });

    const fetchLogs: SourceFetchLogRecord[] = dbLogs.map((log) => {
      const src = sourceById.get(log.source_id);
      return {
        id: log.id,
        productionJobId: log.production_job_id,
        sourceId: log.source_id,
        sourceName: src?.name ?? "Fuente editorial",
        sourceRegion: src?.regionScope ?? null,
        consultedAt: log.consulted_at,
        status: log.status,
        httpStatus: log.http_status,
        itemsFetched: log.items_fetched,
        itemsCreated: log.items_created,
        itemsDeduplicated: log.items_deduplicated,
        durationMs: log.duration_ms,
        cacheHit: log.cache_hit,
        costUsd: Number(log.cost_usd ?? 0),
        errorCode: log.error_code,
        errorMessage: log.error_message,
      };
    });

    const recentJobs: ResearchJobRecord[] = dbJobs.map((job) => {
      const checkpoint = job.checkpoint_payload ?? {};
      const failedIds = Array.isArray(checkpoint.failedSourceIds)
        ? checkpoint.failedSourceIds
        : [];
      const isResumable =
        (job.status === "paused" || job.status === "failed") && failedIds.length > 0;

      return {
        id: job.id,
        status: job.status,
        attemptCount: job.attempt_count,
        maxAttempts: job.max_attempts,
        startedAt: job.started_at,
        finishedAt: job.finished_at,
        createdAt: job.created_at,
        errorCode: job.error_code,
        errorMessage: job.error_message,
        checkpointPayload: checkpoint,
        outputPayload: job.output_payload ?? {},
        isResumable,
      };
    });

    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
    const failedFetchesLast24h = fetchLogs.filter(
      (log) =>
        (log.status === "error" || log.status === "timeout" || log.status === "rate_limited") &&
        Date.parse(log.consultedAt) >= cutoff24h,
    ).length;

    const totalRunCostUsd = Number(
      fetchLogs.reduce((acc, log) => acc + log.costUsd, 0).toFixed(6),
    );
    const evaluatedItems = allPrimaryViews.filter((i) => i.evaluation !== null).length;
    const lowReliabilityItems = allPrimaryViews.filter(
      (i) => i.evaluation?.reliabilityFlag === "baja_confiabilidad",
    ).length;
    const totalEvaluationCostUsd = Number(
      dbEvaluations.reduce((acc, ev) => acc + Number(ev.cost_usd ?? 0), 0).toFixed(6),
    );

    return {
      status: "ready",
      items: filteredItems,
      sources,
      fetchLogs,
      recentJobs,
      activeWeightConfig,
      weightConfigHistory,
      availableMediaOutlets: Array.from(mediaSet).sort(),
      coverageCounts,
      totals: {
        uniqueItems: allPrimaryViews.length,
        groupedDuplicates: dbItems.length - primaryRows.length,
        activeSources: sources.filter((s) => s.isActive).length,
        failedFetchesLast24h,
        resumableJobs: recentJobs.filter((j) => j.isResumable).length,
        totalRunCostUsd,
        evaluatedItems,
        lowReliabilityItems,
        totalEvaluationCostUsd,
      },
    };
  } catch {
    return {
      status: "error",
      errorMessage: "No fue posible cargar el Centro de Noticias desde Supabase.",
      items: [],
      sources: [],
      fetchLogs: [],
      recentJobs: [],
      activeWeightConfig: null,
      weightConfigHistory: [],
      availableMediaOutlets: [],
      coverageCounts: emptyCoverageCounts(),
      totals: {
        uniqueItems: 0,
        groupedDuplicates: 0,
        activeSources: 0,
        failedFetchesLast24h: 0,
        resumableJobs: 0,
        totalRunCostUsd: 0,
        evaluatedItems: 0,
        lowReliabilityItems: 0,
        totalEvaluationCostUsd: 0,
      },
    };
  }
}

/**
 * Registra una nueva fuente de noticias configurable (RSS, API o sitio permitido).
 */
export async function createNewsSource(
  client: NewsSupabaseClient,
  adminProfileId: string,
  rawInput: CreateNewsSourceInput,
): Promise<NewsServiceResult<NewsSourceRecord>> {
  assertServerEnvironment("createNewsSource");

  const parsed = createNewsSourceSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Configuración de fuente inválida.",
    };
  }

  const input = parsed.data;
  const insertRes = await client
    .from("editorial_sources")
    .insert({
      slug: input.slug,
      name: input.name,
      source_type: input.sourceType,
      region_scope: input.regionScope,
      base_url: input.baseUrl,
      reliability_tier: input.reliabilityTier,
      topics: input.topics,
      fetch_config: {
        timeoutMs: input.timeoutMs,
        maxItemsPerRun: input.maxItemsPerRun,
      },
      schedule_cron: input.scheduleCron,
      rate_limit_per_hour: input.rateLimitPerHour,
      is_active: input.isActive,
      created_by: adminProfileId,
    })
    .select(
      "id, slug, name, source_type, region_scope, base_url, reliability_tier, topics, fetch_config, schedule_cron, rate_limit_per_hour, is_active, last_consulted_at, last_fetch_status, last_error, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    const pgCode = insertRes.error?.code;
    return {
      ok: false,
      statusCode: pgCode === "23505" ? 409 : 500,
      code: pgCode === "23505" ? "DUPLICATE_SOURCE_SLUG" : "SOURCE_CREATE_FAILED",
      message:
        pgCode === "23505"
          ? "Ya existe una fuente con ese slug."
          : insertRes.error?.message ?? "No fue posible registrar la fuente.",
    };
  }

  const created = mapSourceRow(insertRes.data as DbEditorialSourceRow);
  await recordAuditBestEffort(client, {
    actorType: "admin",
    actorId: adminProfileId,
    action: "editorial.news_source_created",
    entityType: "editorial_sources",
    entityId: created.id,
    versionRef: created.slug,
    afterState: {
      sourceType: created.sourceType,
      regionScope: created.regionScope,
      topics: created.topics,
      scheduleCron: created.scheduleCron,
    },
    reason: `Fuente '${created.name}' configurada para cobertura ${created.regionScope}.`,
  });

  return { ok: true, data: created };
}

export async function toggleNewsSourceActive(
  client: NewsSupabaseClient,
  adminProfileId: string,
  sourceId: string,
  isActive: boolean,
): Promise<NewsServiceResult<NewsSourceRecord>> {
  assertServerEnvironment("toggleNewsSourceActive");

  const updateRes = await client
    .from("editorial_sources")
    .update({ is_active: isActive })
    .eq("id", sourceId)
    .select(
      "id, slug, name, source_type, region_scope, base_url, reliability_tier, topics, fetch_config, schedule_cron, rate_limit_per_hour, is_active, last_consulted_at, last_fetch_status, last_error, created_at",
    )
    .maybeSingle();

  if (updateRes.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "SOURCE_UPDATE_FAILED",
      message: updateRes.error.message ?? "No fue posible actualizar la fuente.",
    };
  }
  if (!updateRes.data) {
    return {
      ok: false,
      statusCode: 404,
      code: "NOT_FOUND",
      message: "La fuente indicada no existe.",
    };
  }

  const updated = mapSourceRow(updateRes.data as DbEditorialSourceRow);
  await recordAuditBestEffort(client, {
    actorType: "admin",
    actorId: adminProfileId,
    action: isActive ? "editorial.news_source_enabled" : "editorial.news_source_disabled",
    entityType: "editorial_sources",
    entityId: updated.id,
    versionRef: updated.slug,
    reason: `Fuente '${updated.name}' ${isActive ? "activada" : "pausada"}.`,
  });

  return { ok: true, data: updated };
}

/**
 * Ejecuta una corrida de investigación y recopilación de noticias (programada o bajo demanda),
 * con aislamiento de fallos por fuente, reanudación mediante checkpoints en `production_jobs`,
 * deduplicación por URL canónica y similitud, rate-limit, caché y registro de costos.
 */
export async function executeNewsResearchRun(
  client: NewsSupabaseClient,
  rawInput: TriggerResearchRunInput,
  options: RunNewsResearchOptions,
): Promise<NewsServiceResult<ResearchRunReport>> {
  assertServerEnvironment("executeNewsResearchRun");

  const parsed = triggerResearchRunSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Parámetros de captura inválidos.",
    };
  }

  const input = parsed.data;
  const nowFn = options.now ?? (() => new Date());
  const fetcher = options.fetcher ?? defaultHttpFetcher;
  const runStart = nowFn();

  // 1. Cargar fuentes activas + proveedores + noticias primarias existentes para deduplicación
  const [sourcesRes, existingNewsRes, providersRes] = await Promise.all([
    client
      .from("editorial_sources")
      .select(
        "id, slug, name, source_type, region_scope, base_url, reliability_tier, topics, fetch_config, schedule_cron, rate_limit_per_hour, is_active, last_consulted_at, last_fetch_status, last_error, created_at",
      )
      .eq("is_active", true)
      .limit(100),
    client
      .from("news_items")
      .select("id, canonical_url, title, summary, dedupe_cluster_key, duplicate_of_news_item_id")
      .order("created_at", { ascending: false })
      .limit(500),
    client
      .from("provider_configs")
      .select("id, capability, provider_code, display_name, priority_order, non_secret_config, is_active")
      .eq("is_active", true)
      .limit(20),
  ]);

  const initErr = sourcesRes.error ?? existingNewsRes.error ?? providersRes.error;
  if (initErr) {
    return {
      ok: false,
      statusCode: 500,
      code: "RESEARCH_INIT_FAILED",
      message: initErr.message ?? "No fue posible preparar la captura de noticias.",
    };
  }

  const allActiveSources = ((sourcesRes.data ?? []) as DbEditorialSourceRow[])
    .map(mapSourceRow)
    .filter((s) => Boolean(s.baseUrl));

  let targetSources = allActiveSources.filter((src) => {
    if (input.regions && input.regions.length > 0 && !input.regions.includes(src.regionScope)) {
      return false;
    }
    if (input.sourceIds && input.sourceIds.length > 0 && !input.sourceIds.includes(src.id)) {
      return false;
    }
    return true;
  });

  // 2. Crear o reanudar job en production_jobs (FR-33)
  let jobRow: DbProductionJobRow;
  let completedSourceIds = new Set<string>();

  if (input.resumeJobId) {
    const resumeRes = await client
      .from("production_jobs")
      .select(
        "id, job_type, idempotency_key, status, attempt_count, max_attempts, next_retry_at, checkpoint_payload, input_payload, output_payload, error_code, error_message, started_at, finished_at, created_at",
      )
      .eq("id", input.resumeJobId)
      .maybeSingle();

    if (resumeRes.error || !resumeRes.data) {
      return {
        ok: false,
        statusCode: 404,
        code: "JOB_NOT_FOUND",
        message: "El job de captura a reanudar no existe.",
      };
    }

    jobRow = resumeRes.data as DbProductionJobRow;
    const prevCompleted = jobRow.checkpoint_payload?.completedSourceIds;
    if (Array.isArray(prevCompleted)) {
      completedSourceIds = new Set(
        prevCompleted.filter((id): id is string => typeof id === "string"),
      );
    }
    const prevFailed = jobRow.checkpoint_payload?.failedSourceIds;
    if (Array.isArray(prevFailed) && prevFailed.length > 0) {
      const failedSet = new Set(
        prevFailed.filter((id): id is string => typeof id === "string"),
      );
      targetSources = targetSources.filter(
        (src) => failedSet.has(src.id) && !completedSourceIds.has(src.id),
      );
    } else {
      targetSources = targetSources.filter((src) => !completedSourceIds.has(src.id));
    }

    await client
      .from("production_jobs")
      .update({
        status: "running",
        attempt_count: Math.min(jobRow.attempt_count + 1, jobRow.max_attempts),
        started_at: runStart.toISOString(),
      })
      .eq("id", jobRow.id);
  } else {
    const idempotencyKey =
      options.idempotencyKey ??
      `news-research:${input.triggerMode}:${runStart.toISOString()}:${Math.random().toString(36).slice(2, 8)}`;

    const jobInsertRes = await client
      .from("production_jobs")
      .insert({
        job_type: "news_research",
        idempotency_key: idempotencyKey,
        status: "running",
        attempt_count: 1,
        max_attempts: 3,
        started_at: runStart.toISOString(),
        input_payload: {
          triggerMode: input.triggerMode,
          regions: input.regions ?? [...NEWS_REGIONS],
          similarityThreshold: input.similarityThreshold,
          cacheTtlMinutes: input.cacheTtlMinutes,
        },
        checkpoint_payload: {
          completedSourceIds: [],
          failedSourceIds: [],
          resumable: false,
        },
      })
      .select(
        "id, job_type, idempotency_key, status, attempt_count, max_attempts, next_retry_at, checkpoint_payload, input_payload, output_payload, error_code, error_message, started_at, finished_at, created_at",
      )
      .single();

    if (jobInsertRes.error || !jobInsertRes.data) {
      return {
        ok: false,
        statusCode: 500,
        code: "JOB_CREATE_FAILED",
        message:
          jobInsertRes.error?.message ?? "No fue posible crear el job de captura de noticias.",
      };
    }

    jobRow = jobInsertRes.data as DbProductionJobRow;
  }

  // Cargar dedupe primaries en memoria para deduplicación intra-corrida y contra histórico
  const dedupePrimaries: DedupeCandidate[] = (
    (existingNewsRes.data ?? []) as Array<{
      id: string;
      canonical_url: string | null;
      title: string;
      summary: string;
      dedupe_cluster_key: string | null;
      duplicate_of_news_item_id: string | null;
    }>
  )
    .filter((row) => row.duplicate_of_news_item_id === null)
    .map((row) => ({
      id: row.id,
      canonicalUrl: row.canonical_url,
      title: row.title,
      summary: row.summary,
      dedupeClusterKey: row.dedupe_cluster_key,
    }));

  const providers = (providersRes.data ?? []) as DbProviderConfigRow[];
  const researchProvider =
    providers.find((p) => p.capability === "research") ??
    providers.find((p) => p.capability === "text") ??
    null;

  const oneHourAgoIso = new Date(runStart.getTime() - 60 * 60 * 1000).toISOString();
  const recentLogsRes = await client
    .from("news_source_fetch_logs")
    .select("source_id, consulted_at, status, cache_hit")
    .gte("consulted_at", oneHourAgoIso)
    .order("consulted_at", { ascending: false })
    .limit(500);

  const recentHourLogs = (recentLogsRes.data ?? []) as Array<{
    source_id: string;
    consulted_at: string;
    status: FetchStatus;
    cache_hit: boolean;
  }>;

  const failedSourceIds: string[] = [];
  const sourceSummaries: SourceRunSummary[] = [];
  const createdNoticias: NoticiaRaw[] = [];
  const coverageCounts = emptyCoverageCounts();

  let totalFetched = 0;
  let totalCreated = 0;
  let totalDeduplicated = 0;
  let sourcesSucceeded = 0;
  let sourcesCached = 0;
  let totalCostUsd = 0;

  // 3. Ejecutar captura fuente por fuente con aislamiento total de fallos
  for (const source of targetSources) {
    const sourceStartMs = nowFn().getTime();
    const consultedAtIso = nowFn().toISOString();
    const sourceUrl =
      typeof source.fetchConfig.feedUrl === "string" && source.fetchConfig.feedUrl.trim().length > 0
        ? source.fetchConfig.feedUrl.trim()
        : source.baseUrl!;
    const timeoutMs =
      typeof source.fetchConfig.timeoutMs === "number" ? source.fetchConfig.timeoutMs : 8000;
    const maxItems =
      typeof source.fetchConfig.maxItemsPerRun === "number"
        ? source.fetchConfig.maxItemsPerRun
        : 15;

    const logsForSource = recentHourLogs.filter((l) => l.source_id === source.id);

    // 3a. Caché por TTL para evitar consultas y costos repetidos (FR-29)
    if (input.cacheTtlMinutes > 0) {
      const latestSuccess = logsForSource.find((l) => l.status === "success");
      if (latestSuccess) {
        const ageMs = nowFn().getTime() - Date.parse(latestSuccess.consulted_at);
        if (ageMs >= 0 && ageMs < input.cacheTtlMinutes * 60 * 1000) {
          sourcesCached += 1;
          completedSourceIds.add(source.id);

          await client.from("news_source_fetch_logs").insert({
            production_job_id: jobRow.id,
            source_id: source.id,
            consulted_at: consultedAtIso,
            status: "cached",
            http_status: 304,
            items_fetched: 0,
            items_created: 0,
            items_deduplicated: 0,
            duration_ms: 0,
            cache_hit: true,
            cost_usd: 0,
          });

          await client
            .from("editorial_sources")
            .update({
              last_consulted_at: consultedAtIso,
              last_fetch_status: "cached",
              last_error: null,
            })
            .eq("id", source.id);

          sourceSummaries.push({
            sourceId: source.id,
            sourceSlug: source.slug,
            sourceName: source.name,
            regionScope: source.regionScope,
            status: "cached",
            httpStatus: 304,
            itemsFetched: 0,
            itemsCreated: 0,
            itemsDeduplicated: 0,
            cacheHit: true,
            costUsd: 0,
            durationMs: 0,
            errorCode: null,
            errorMessage: null,
            consultedAt: consultedAtIso,
          });
          continue;
        }
      }
    }

    // 3b. Límite de rate por fuente/proveedor por hora
    const nonCachedCountLastHour = logsForSource.filter((l) => !l.cache_hit).length;
    if (nonCachedCountLastHour >= source.rateLimitPerHour) {
      const errMsg = `Límite de tasa alcanzado (${nonCachedCountLastHour}/${source.rateLimitPerHour} consultas/hora) para ${source.name}.`;
      failedSourceIds.push(source.id);

      await client.from("news_source_fetch_logs").insert({
        production_job_id: jobRow.id,
        source_id: source.id,
        consulted_at: consultedAtIso,
        status: "rate_limited",
        http_status: 429,
        items_fetched: 0,
        items_created: 0,
        items_deduplicated: 0,
        duration_ms: 0,
        cache_hit: false,
        cost_usd: 0,
        error_code: "RATE_LIMIT_EXCEEDED",
        error_message: errMsg,
      });

      await client
        .from("editorial_sources")
        .update({
          last_consulted_at: consultedAtIso,
          last_fetch_status: "rate_limited",
          last_error: errMsg,
        })
        .eq("id", source.id);

      sourceSummaries.push({
        sourceId: source.id,
        sourceSlug: source.slug,
        sourceName: source.name,
        regionScope: source.regionScope,
        status: "rate_limited",
        httpStatus: 429,
        itemsFetched: 0,
        itemsCreated: 0,
        itemsDeduplicated: 0,
        cacheHit: false,
        costUsd: 0,
        durationMs: 0,
        errorCode: "RATE_LIMIT_EXCEEDED",
        errorMessage: errMsg,
        consultedAt: consultedAtIso,
      });
      continue;
    }

    // 3c. Captura HTTP + parseo determinista + enriquecimiento LLM opcional
    try {
      const response = await fetcher(sourceUrl, { timeoutMs, source });
      const durationMs = Math.max(0, nowFn().getTime() - sourceStartMs);

      if (!response.ok) {
        const errCode = `HTTP_${response.status}`;
        const errMsg = `La fuente '${source.name}' respondió HTTP ${response.status}.`;
        failedSourceIds.push(source.id);

        await client.from("news_source_fetch_logs").insert({
          production_job_id: jobRow.id,
          source_id: source.id,
          consulted_at: consultedAtIso,
          status: "error",
          http_status: response.status,
          items_fetched: 0,
          items_created: 0,
          items_deduplicated: 0,
          duration_ms: durationMs,
          cache_hit: false,
          cost_usd: 0,
          error_code: errCode,
          error_message: errMsg,
        });

        await client
          .from("editorial_sources")
          .update({
            last_consulted_at: consultedAtIso,
            last_fetch_status: "error",
            last_error: errMsg,
          })
          .eq("id", source.id);

        sourceSummaries.push({
          sourceId: source.id,
          sourceSlug: source.slug,
          sourceName: source.name,
          regionScope: source.regionScope,
          status: "error",
          httpStatus: response.status,
          itemsFetched: 0,
          itemsCreated: 0,
          itemsDeduplicated: 0,
          cacheHit: false,
          costUsd: 0,
          durationMs,
          errorCode: errCode,
          errorMessage: errMsg,
          consultedAt: consultedAtIso,
        });
        continue;
      }

      const rawItems = parseSourceBody(source, response, sourceUrl, maxItems);
      let createdForSource = 0;
      let dedupedForSource = 0;
      let sourceCostUsd = 0;

      for (const rawEntry of rawItems) {
        let llmEnrichment: { resumen?: string; tema?: NewsTopic } | null = null;
        if (input.useLlmEnrichment && options.llmEnricher) {
          try {
            const enriched = await options.llmEnricher({ raw: rawEntry, source });
            llmEnrichment = { resumen: enriched.resumen, tema: enriched.tema };
            sourceCostUsd += enriched.costUsd ?? 0;
          } catch {
            // Si el enriquecimiento LLM falla, continuar con extracción determinista sin detener captura.
          }
        }

        let canonical: string;
        try {
          canonical = canonicalizeUrl(rawEntry.link);
        } catch {
          continue;
        }

        const hash = sha256Hex(
          JSON.stringify({
            url: canonical,
            title: rawEntry.title.trim(),
            description: rawEntry.description ?? "",
          }),
        );

        const normalized = normalizeRawEntryToNoticiaRaw({
          raw: rawEntry,
          source,
          consultedAtIso,
          estadoFuente: "success",
          contentSha256: hash,
          llmEnrichment,
        });

        if (!normalized.ok) {
          continue;
        }

        const noticia = normalized.noticia;
        const dup = findDuplicateMatch(
          {
            canonicalUrl: noticia.url_canonica,
            title: noticia.titulo,
            summary: noticia.resumen,
          },
          dedupePrimaries,
          input.similarityThreshold,
        );

        const publishedAt =
          noticia.fecha_publicacion === NOT_AVAILABLE_VALUE
            ? null
            : noticia.fecha_publicacion;

        if (dup.isDuplicate) {
          const dupInsert = await client
            .from("news_items")
            .insert({
              source_id: source.id,
              external_ref: `dup:${noticia.content_sha256.slice(0, 16)}:${Date.now()}`,
              title: noticia.titulo,
              summary: noticia.resumen,
              region_scope: source.regionScope,
              suggested_section_key: noticia.tema,
              lifecycle_status: "detected",
              content_sha256: noticia.content_sha256,
              published_source_at: publishedAt,
              canonical_url: noticia.url_canonica,
              media_outlet: noticia.medio,
              author_name: noticia.autor,
              language_code: noticia.idioma,
              regions: noticia.regiones,
              topic_key: noticia.tema,
              consulted_at: noticia.hora_consulta,
              raw_payload: noticia as unknown as Record<string, unknown>,
              dedupe_cluster_key: dup.dedupeClusterKey,
              duplicate_of_news_item_id: dup.primaryItemId,
              similarity_score: dup.similarityScore,
              collected_by_job_id: jobRow.id,
            })
            .select("id")
            .maybeSingle();

          if (!dupInsert.error) {
            dedupedForSource += 1;
            totalDeduplicated += 1;
          }
          continue;
        }

        const clusterKey = `cluster-${noticia.content_sha256.slice(0, 12)}`;
        const primaryInsert = await client
          .from("news_items")
          .insert({
            source_id: source.id,
            external_ref: noticia.url_canonica,
            title: noticia.titulo,
            summary: noticia.resumen,
            region_scope: source.regionScope,
            suggested_section_key: noticia.tema,
            lifecycle_status: "detected",
            content_sha256: noticia.content_sha256,
            published_source_at: publishedAt,
            canonical_url: noticia.url_canonica,
            media_outlet: noticia.medio,
            author_name: noticia.autor,
            language_code: noticia.idioma,
            regions: noticia.regiones,
            topic_key: noticia.tema,
            consulted_at: noticia.hora_consulta,
            raw_payload: noticia as unknown as Record<string, unknown>,
            dedupe_cluster_key: clusterKey,
            duplicate_of_news_item_id: null,
            similarity_score: null,
            collected_by_job_id: jobRow.id,
          })
          .select("id")
          .single();

        if (!primaryInsert.error && primaryInsert.data) {
          const insertedId = (primaryInsert.data as { id: string }).id;
          dedupePrimaries.unshift({
            id: insertedId,
            canonicalUrl: noticia.url_canonica,
            title: noticia.titulo,
            summary: noticia.resumen,
            dedupeClusterKey: clusterKey,
          });
          createdForSource += 1;
          totalCreated += 1;
          coverageCounts[source.regionScope] += 1;
          createdNoticias.push(noticia);
        }
      }

      totalFetched += rawItems.length;
      sourcesSucceeded += 1;
      sourceCostUsd = Number(sourceCostUsd.toFixed(6));
      totalCostUsd = Number((totalCostUsd + sourceCostUsd).toFixed(6));
      completedSourceIds.add(source.id);

      await client.from("news_source_fetch_logs").insert({
        production_job_id: jobRow.id,
        source_id: source.id,
        consulted_at: consultedAtIso,
        status: "success",
        http_status: response.status,
        items_fetched: rawItems.length,
        items_created: createdForSource,
        items_deduplicated: dedupedForSource,
        duration_ms: durationMs,
        cache_hit: false,
        cost_usd: sourceCostUsd,
      });

      await client
        .from("editorial_sources")
        .update({
          last_consulted_at: consultedAtIso,
          last_fetch_status: "success",
          last_error: null,
        })
        .eq("id", source.id);

      sourceSummaries.push({
        sourceId: source.id,
        sourceSlug: source.slug,
        sourceName: source.name,
        regionScope: source.regionScope,
        status: "success",
        httpStatus: response.status,
        itemsFetched: rawItems.length,
        itemsCreated: createdForSource,
        itemsDeduplicated: dedupedForSource,
        cacheHit: false,
        costUsd: sourceCostUsd,
        durationMs,
        errorCode: null,
        errorMessage: null,
        consultedAt: consultedAtIso,
      });
    } catch (err) {
      const durationMs = Math.max(0, nowFn().getTime() - sourceStartMs);
      const isTimeout =
        err instanceof Error &&
        (err.name === "TimeoutError" ||
          err.name === "AbortError" ||
          /timeout|aborted/i.test(err.message));

      const status: FetchStatus = isTimeout ? "timeout" : "error";
      const errCode = isTimeout ? "SOURCE_TIMEOUT" : "SOURCE_FETCH_ERROR";
      const errMsg =
        err instanceof Error
          ? err.message
          : `Error desconocido consultando la fuente '${source.name}'.`;

      failedSourceIds.push(source.id);

      await client.from("news_source_fetch_logs").insert({
        production_job_id: jobRow.id,
        source_id: source.id,
        consulted_at: consultedAtIso,
        status,
        http_status: null,
        items_fetched: 0,
        items_created: 0,
        items_deduplicated: 0,
        duration_ms: durationMs,
        cache_hit: false,
        cost_usd: 0,
        error_code: errCode,
        error_message: errMsg,
      });

      await client
        .from("editorial_sources")
        .update({
          last_consulted_at: consultedAtIso,
          last_fetch_status: status,
          last_error: errMsg,
        })
        .eq("id", source.id);

      sourceSummaries.push({
        sourceId: source.id,
        sourceSlug: source.slug,
        sourceName: source.name,
        regionScope: source.regionScope,
        status,
        httpStatus: null,
        itemsFetched: 0,
        itemsCreated: 0,
        itemsDeduplicated: 0,
        cacheHit: false,
        costUsd: 0,
        durationMs,
        errorCode: errCode,
        errorMessage: errMsg,
        consultedAt: consultedAtIso,
      });
    }
  }

  // 4. Registrar costo de corrida en cost_ledger cuando aplique (FR-29, worker con proveedor activo)
  if (options.actorType === "worker" && researchProvider && totalCostUsd >= 0) {
    try {
      await client.from("cost_ledger").insert({
        provider_config_id: researchProvider.id,
        production_job_id: jobRow.id,
        process_type: "news_research",
        usage_units: totalFetched,
        unit_type: "items",
        cost_usd: totalCostUsd,
      });
    } catch {
      // No fallar corrida si el registro de cost_ledger no aplica en modo cliente SSR.
    }
  }

  const finishedIso = nowFn().toISOString();
  const hasFailures = failedSourceIds.length > 0;
  const finalStatus: "succeeded" | "paused" | "failed" = !hasFailures
    ? "succeeded"
    : jobRow.attempt_count < jobRow.max_attempts
      ? "paused"
      : "failed";
  const resumable = hasFailures;

  const checkpointPayload = {
    completedSourceIds: Array.from(completedSourceIds),
    failedSourceIds,
    resumable,
    lastRunAt: finishedIso,
  };

  const outputPayload = {
    triggerMode: input.triggerMode,
    totalSourcesTargeted: targetSources.length,
    sourcesSucceeded,
    sourcesCached,
    sourcesFailed: failedSourceIds.length,
    itemsFetched: totalFetched,
    itemsCreated: totalCreated,
    itemsDeduplicated: totalDeduplicated,
    totalCostUsd,
    coverageCounts,
  };

  await client
    .from("production_jobs")
    .update({
      status: finalStatus,
      checkpoint_payload: checkpointPayload,
      output_payload: outputPayload,
      next_retry_at:
        finalStatus === "paused"
          ? new Date(nowFn().getTime() + 15 * 60 * 1000).toISOString()
          : null,
      error_code: hasFailures ? "PARTIAL_SOURCE_FAILURES" : null,
      error_message: hasFailures
        ? `${failedSourceIds.length} fuente(s) fallaron; el job quedó reanudable.`
        : null,
      finished_at: finishedIso,
    })
    .eq("id", jobRow.id);

  await recordAuditBestEffort(client, {
    actorType: options.actorType,
    actorId: options.actorType === "admin" ? (options.adminProfileId ?? null) : null,
    action: "editorial.news_research_run_completed",
    entityType: "production_jobs",
    entityId: jobRow.id,
    versionRef: finalStatus,
    afterState: outputPayload,
    reason: `Corrida de recopilación (${input.triggerMode}): ${totalCreated} nuevas, ${totalDeduplicated} duplicadas, ${failedSourceIds.length} fuentes con error.`,
  });

  return {
    ok: true,
    data: {
      jobId: jobRow.id,
      status: finalStatus,
      resumable,
      triggerMode: input.triggerMode,
      totalSourcesTargeted: targetSources.length,
      sourcesSucceeded,
      sourcesCached,
      sourcesFailed: failedSourceIds.length,
      itemsFetched: totalFetched,
      itemsCreated: totalCreated,
      itemsDeduplicated: totalDeduplicated,
      totalCostUsd,
      coverageCounts,
      sourceSummaries,
      createdNoticias,
    },
  };
}
