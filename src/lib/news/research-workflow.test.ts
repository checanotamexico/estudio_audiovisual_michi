import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const {
  revalidatePathMock,
  getAdminAuthContextMock,
  createSupabaseServerClientMock,
  createSupabaseAdminClientMock,
} = vi.hoisted(() => ({
  revalidatePathMock: vi.fn(),
  getAdminAuthContextMock: vi.fn(),
  createSupabaseServerClientMock: vi.fn(),
  createSupabaseAdminClientMock: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock("@/lib/auth/server", () => ({
  getAdminAuthContext: getAdminAuthContextMock,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: createSupabaseServerClientMock,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: createSupabaseAdminClientMock,
}));

import { GET as getNewsCenterRoute } from "@/app/api/admin/news/route";
import { POST as postCreateSourceRoute } from "@/app/api/admin/news/sources/route";
import { POST as postTriggerRunRoute } from "@/app/api/admin/news/runs/route";
import { POST as postCronResearchRoute } from "@/app/api/cron/news-research/route";
import type { AuthenticatedAdminSession } from "@/lib/auth/resolver";
import { NEWS_REGIONS, NOT_AVAILABLE_VALUE, type NewsRegion } from "@/lib/news/schema";
import {
  type DbEditorialSourceRow,
  type DbNewsItemResearchRow,
  type DbProductionJobRow,
  type DbProviderConfigRow,
  type DbSourceFetchLogRow,
  type NewsSupabaseClient,
  type SourceHttpFetcher,
  executeNewsResearchRun,
  getNewsCenterSnapshot,
} from "@/lib/news/server";

const ADMIN_ID = "90000000-0000-4000-8000-000000000010";
const ADMIN_AUTH_ID = "10000000-0000-4000-8000-000000000010";
const PROVIDER_ID = "80000000-0000-4000-8000-000000000010";

const ACTIVE_SESSION: AuthenticatedAdminSession = {
  userId: ADMIN_AUTH_ID,
  email: "admin@michinoticiero.mx",
  profile: {
    id: ADMIN_ID,
    authUserId: ADMIN_AUTH_ID,
    role: "admin",
    displayName: "Dirección Editorial",
    timezone: "America/Mexico_City",
    isActive: true,
  },
};

interface InMemoryNewsDb {
  editorial_sources: DbEditorialSourceRow[];
  news_items: DbNewsItemResearchRow[];
  news_source_fetch_logs: DbSourceFetchLogRow[];
  production_jobs: DbProductionJobRow[];
  provider_configs: DbProviderConfigRow[];
  cost_ledger: Array<Record<string, unknown>>;
  audit_events: Array<Record<string, unknown>>;
}

function makeSource(
  idx: number,
  region: NewsRegion,
  name: string,
  slug: string,
  sourceType: DbEditorialSourceRow["source_type"],
  url: string,
  rateLimitPerHour = 60,
): DbEditorialSourceRow {
  return {
    id: `50000000-0000-4000-8000-${String(idx).padStart(12, "0")}`,
    slug,
    name,
    source_type: sourceType,
    region_scope: region,
    base_url: url,
    reliability_tier: "high",
    topics: ["economia", "politica"],
    fetch_config: { timeoutMs: 4000, maxItemsPerRun: 10 },
    schedule_cron: "0 */2 * * *",
    rate_limit_per_hour: rateLimitPerHour,
    is_active: true,
    last_consulted_at: null,
    last_fetch_status: null,
    last_error: null,
    created_at: "2026-12-14T08:00:00Z",
  };
}

function createSeededDb(): InMemoryNewsDb {
  return {
    editorial_sources: [
      makeSource(1, "mexico", "Agencia Nacional MX", "rss-mexico-nacional", "rss", "https://mx.test/rss.xml"),
      makeSource(2, "queretaro", "Diario Querétaro API", "api-queretaro", "api", "https://qro.test/api/news"),
      makeSource(3, "cdmx", "Portal CDMX", "web-cdmx", "web", "https://cdmx.test/noticias"),
      makeSource(4, "edomex", "Crónica Edomex RSS", "rss-edomex", "rss", "https://edomex.test/feed.xml"),
      makeSource(5, "internacional", "World Wire API", "api-internacional", "api", "https://intl.test/api/v1/news"),
      makeSource(6, "queretaro", "Espejo Querétaro Inestable", "rss-queretaro-flaky", "rss", "https://flaky-qro.test/rss.xml"),
    ],
    news_items: [],
    news_source_fetch_logs: [],
    production_jobs: [],
    provider_configs: [
      {
        id: PROVIDER_ID,
        capability: "research",
        provider_code: "michi-research-v1",
        display_name: "Investigador Configurable",
        priority_order: 1,
        non_secret_config: {},
        is_active: true,
      },
    ],
    cost_ledger: [],
    audit_events: [],
  };
}

function createFakeNewsClient(db: InMemoryNewsDb): NewsSupabaseClient {
  let seq = 100;
  const nextUuid = (prefix: string) =>
    `${prefix}000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  function buildSelectChain(table: keyof InMemoryNewsDb) {
    type FilterFn = (row: Record<string, unknown>) => boolean;
    const filters: FilterFn[] = [];
    let limitCount: number | null = null;

    const resolveRows = () => {
      const source = (db[table] ?? []) as unknown as Array<Record<string, unknown>>;
      const filtered = source.filter((row) => filters.every((fn) => fn(row)));
      return limitCount !== null ? filtered.slice(0, limitCount) : filtered;
    };

    const chain = {
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return chain;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return chain;
      },
      gte(col: string, val: unknown) {
        filters.push((r) => String(r[col] ?? "") >= String(val));
        return chain;
      },
      order() {
        return chain;
      },
      limit(n: number) {
        limitCount = n;
        return chain;
      },
      maybeSingle() {
        return Promise.resolve({ data: resolveRows()[0] ?? null, error: null });
      },
      then<TResult1 = { data: unknown[]; error: null }, TResult2 = never>(
        onfulfilled?: ((value: { data: unknown[]; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) {
        return Promise.resolve({ data: resolveRows(), error: null }).then(
          onfulfilled,
          onrejected,
        );
      },
    };
    return chain;
  }

  return {
    from(table: string) {
      return {
        select() {
          return buildSelectChain(table as keyof InMemoryNewsDb);
        },
        insert(values: Record<string, unknown>) {
          const now = "2026-12-14T18:00:00Z";
          let inserted: Record<string, unknown> = { ...values };

          if (table === "editorial_sources") {
            const row: DbEditorialSourceRow = {
              id: nextUuid("50"),
              slug: String(values.slug),
              name: String(values.name),
              source_type: values.source_type as DbEditorialSourceRow["source_type"],
              region_scope: values.region_scope as NewsRegion,
              base_url: (values.base_url as string | null) ?? null,
              reliability_tier:
                (values.reliability_tier as DbEditorialSourceRow["reliability_tier"]) ??
                "standard",
              topics: (values.topics as string[] | null) ?? ["general"],
              fetch_config: (values.fetch_config as Record<string, unknown> | null) ?? {},
              schedule_cron: (values.schedule_cron as string | null) ?? null,
              rate_limit_per_hour: Number(values.rate_limit_per_hour ?? 60),
              is_active: Boolean(values.is_active ?? true),
              last_consulted_at: null,
              last_fetch_status: null,
              last_error: null,
              created_at: now,
            };
            db.editorial_sources.push(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "production_jobs") {
            const row: DbProductionJobRow = {
              id: nextUuid("60"),
              job_type: String(values.job_type),
              idempotency_key: String(values.idempotency_key),
              status: String(values.status ?? "queued"),
              attempt_count: Number(values.attempt_count ?? 1),
              max_attempts: Number(values.max_attempts ?? 3),
              next_retry_at: null,
              checkpoint_payload:
                (values.checkpoint_payload as Record<string, unknown> | null) ?? {},
              input_payload: (values.input_payload as Record<string, unknown> | null) ?? {},
              output_payload: {},
              error_code: null,
              error_message: null,
              started_at: (values.started_at as string | null) ?? now,
              finished_at: null,
              created_at: now,
            };
            db.production_jobs.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "news_items") {
            const row: DbNewsItemResearchRow = {
              id: nextUuid("70"),
              source_id: (values.source_id as string | null) ?? null,
              external_ref: (values.external_ref as string | null) ?? null,
              title: String(values.title),
              summary: String(values.summary),
              region_scope: values.region_scope as NewsRegion,
              suggested_section_key: (values.suggested_section_key as string | null) ?? null,
              lifecycle_status: String(values.lifecycle_status ?? "detected"),
              selection_gate: "awaiting_approval",
              content_sha256: String(values.content_sha256),
              published_source_at: (values.published_source_at as string | null) ?? null,
              canonical_url: (values.canonical_url as string | null) ?? null,
              media_outlet: (values.media_outlet as string | null) ?? null,
              author_name: String(values.author_name ?? NOT_AVAILABLE_VALUE),
              language_code: String(values.language_code ?? NOT_AVAILABLE_VALUE),
              regions: (values.regions as string[] | null) ?? [],
              topic_key: (values.topic_key as string | null) ?? null,
              consulted_at: (values.consulted_at as string | null) ?? null,
              raw_payload: (values.raw_payload as Record<string, unknown> | null) ?? {},
              dedupe_cluster_key: (values.dedupe_cluster_key as string | null) ?? null,
              duplicate_of_news_item_id:
                (values.duplicate_of_news_item_id as string | null) ?? null,
              similarity_score:
                values.similarity_score !== null && values.similarity_score !== undefined
                  ? Number(values.similarity_score)
                  : null,
              collected_by_job_id: (values.collected_by_job_id as string | null) ?? null,
              created_at: now,
            };
            db.news_items.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "news_source_fetch_logs") {
            const row: DbSourceFetchLogRow = {
              id: nextUuid("80"),
              production_job_id: (values.production_job_id as string | null) ?? null,
              source_id: String(values.source_id),
              consulted_at: String(values.consulted_at ?? now),
              status: values.status as DbSourceFetchLogRow["status"],
              http_status: (values.http_status as number | null) ?? null,
              items_fetched: Number(values.items_fetched ?? 0),
              items_created: Number(values.items_created ?? 0),
              items_deduplicated: Number(values.items_deduplicated ?? 0),
              duration_ms: (values.duration_ms as number | null) ?? null,
              cache_hit: Boolean(values.cache_hit ?? false),
              cost_usd: Number(values.cost_usd ?? 0),
              error_code: (values.error_code as string | null) ?? null,
              error_message: (values.error_message as string | null) ?? null,
              metadata: (values.metadata as Record<string, unknown> | null) ?? {},
              created_at: now,
            };
            db.news_source_fetch_logs.unshift(row);
            inserted = row as unknown as Record<string, unknown>;
          } else if (table === "cost_ledger") {
            db.cost_ledger.unshift({ id: nextUuid("91"), ...values });
          } else if (table === "audit_events") {
            db.audit_events.unshift({ id: seq++, ...values });
          }

          const result: { data: unknown; error: null } = { data: inserted, error: null };
          return {
            select() {
              return {
                single() {
                  return Promise.resolve(result);
                },
                maybeSingle() {
                  return Promise.resolve(result);
                },
              };
            },
            then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
              onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve(result).then(onfulfilled, onrejected);
            },
          };
        },
        update(values: Record<string, unknown>) {
          const filters: Array<(row: Record<string, unknown>) => boolean> = [];
          const apply = () => {
            const list = (db[table as keyof InMemoryNewsDb] ?? []) as unknown as Array<
              Record<string, unknown>
            >;
            let last: Record<string, unknown> | null = null;
            for (const row of list) {
              if (filters.every((fn) => fn(row))) {
                Object.assign(row, values);
                last = row;
              }
            }
            return { data: last, error: null };
          };

          const chain = {
            eq(col: string, val: unknown) {
              filters.push((r) => r[col] === val);
              return chain;
            },
            select() {
              const res = apply();
              return {
                single() {
                  return Promise.resolve(res);
                },
                maybeSingle() {
                  return Promise.resolve(res);
                },
              };
            },
            then<TResult1 = { data: unknown; error: null }, TResult2 = never>(
              onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
              onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
            ) {
              return Promise.resolve(apply()).then(onfulfilled, onrejected);
            },
          };
          return chain;
        },
      };
    },
  };
}

function buildFiveCoverageFetcher(failFlakySource: boolean): SourceHttpFetcher {
  return async (url) => {
    const host = new URL(url).hostname;
    if (host === "flaky-qro.test") {
      if (failFlakySource) {
        const timeoutErr = new Error("The operation was aborted due to timeout");
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      return {
        ok: true,
        status: 200,
        contentType: "application/rss+xml",
        bodyText: `<rss version="2.0"><channel><language>es</language>
          <item>
            <title>Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro</title>
            <link>https://qro.test/movilidad-electrica?utm_source=mirror</link>
            <description>Renovación de flota Qrobús confirmada en primera etapa.</description>
          </item>
          <item>
            <title>Inauguran centro de innovación aeroespacial en El Marqués Querétaro</title>
            <link>https://flaky-qro.test/centro-aeroespacial</link>
            <description>Nuevo laboratorio tecnológico en parque industrial de Querétaro.</description>
          </item>
        </channel></rss>`,
      };
    }

    if (host === "mx.test") {
      return {
        ok: true,
        status: 200,
        contentType: "application/rss+xml",
        bodyText: `<rss version="2.0"><channel><language>es-MX</language>
          <item>
            <title>Banxico actualiza pronóstico de inflación nacional para 2027</title>
            <link>https://mx.test/banxico-inflacion-2027?utm_campaign=daily</link>
            <dc:creator>Mesa Económica</dc:creator>
            <pubDate>Mon, 14 Dec 2026 14:00:00 GMT</pubDate>
            <description>El banco central publicó su informe trimestral de economía.</description>
          </item>
          <item>
            <title>Senado aprueba reforma de eficiencia energética en México</title>
            <link>https://mx.test/senado-energia</link>
            <description>El pleno votó nuevas metas de transición solar y eólica.</description>
          </item>
        </channel></rss>`,
      };
    }

    if (host === "qro.test") {
      return {
        ok: true,
        status: 200,
        contentType: "application/json",
        bodyText: JSON.stringify({
          articles: [
            {
              title: "Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro",
              url: "https://qro.test/movilidad-electrica",
              author: "Laura Méndez",
              publishedAt: "2026-12-14T13:30:00Z",
              description: "La agencia de movilidad anunció 120 unidades eléctricas Qrobús.",
              language: "es",
            },
            {
              title: "Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro hoy",
              url: "https://qro.test/movilidad-electrica-nota-2",
              description: "La agencia de movilidad anunció 120 unidades eléctricas Qrobús en Querétaro.",
              language: "es",
            },
            {
              title: "Festival cultural de invierno abre cartelera gratuita en Querétaro",
              url: "https://qro.test/festival-invierno",
              publishedAt: "2026-12-14T12:00:00Z",
              description: "Habrá conciertos y exposiciones de museo en el centro histórico.",
              language: "es",
            },
          ],
        }),
      };
    }

    if (host === "cdmx.test") {
      return {
        ok: true,
        status: 200,
        contentType: "text/html",
        bodyText: `<html lang="es"><body>
          <article>
            <h2><a href="/metrobus-corredor-sur">Amplían corredor eléctrico de Metrobús en CDMX</a></h2>
            <p>La red capitalina incorporará estaciones accesibles en zona sur.</p>
            <time datetime="2026-12-14T11:00:00Z">14 dic</time>
          </article>
          <article>
            <h2><a href="/salud-vacunacion-cdmx">Campaña invernal de vacunación avanza en hospitales de CDMX</a></h2>
            <p>La secretaría de salud habilitó módulos gratuitos en las 16 alcaldías.</p>
          </article>
        </body></html>`,
      };
    }

    if (host === "edomex.test") {
      return {
        ok: true,
        status: 200,
        contentType: "application/rss+xml",
        bodyText: `<rss version="2.0"><channel><language>es</language>
          <item>
            <title>Modernizan red de agua potable en Toluca y Metepec Edomex</title>
            <link>https://edomex.test/agua-toluca</link>
            <pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate>
            <description>Obras hidráulicas beneficiarán a colonias del valle de Toluca.</description>
          </item>
          <item>
            <title>Operativo de seguridad vial inicia en carreteras del Estado de México</title>
            <link>https://edomex.test/seguridad-vial</link>
            <description>Policía estatal refuerza vigilancia en tramos de alta afluencia.</description>
          </item>
        </channel></rss>`,
      };
    }

    return {
      ok: true,
      status: 200,
      contentType: "application/json",
      bodyText: JSON.stringify({
        articles: [
          {
            title: "ONU presenta acuerdo global de energías renovables en cumbre climática",
            url: "https://intl.test/onu-renovables",
            author: "Global Desk",
            publishedAt: "2026-12-14T09:00:00Z",
            description: "Delegaciones de Europa, Asia y Latinoamérica firman hoja de ruta ambiental.",
            language: "es",
          },
          {
            title: "Observatorio espacial descubre exoplaneta con atmósfera rica en agua",
            url: "https://intl.test/exoplaneta-agua",
            description: "Investigación científica internacional confirma hallazgo satelital.",
            language: "en",
          },
        ],
      }),
    };
  };
}

function collectTsFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe("US-010 · Corrida de prueba 5 coberturas, tolerancia a fallos, reanudación, filtros y seguridad", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    getAdminAuthContextMock.mockResolvedValue({
      status: "authorized",
      session: ACTIVE_SESSION,
    });
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("corrida de prueba completa: captura >= 2 ítems por cada una de las 5 coberturas, aísla fallo de fuente, agrupa duplicados, reanuda, usa caché/rate-limit y registra costo", async () => {
    const db = createSeededDb();
    const client = createFakeNewsClient(db);
    let currentTimeMs = Date.parse("2026-12-14T18:00:00Z");
    const clock = () => new Date(currentTimeMs);

    // 1) Corrida inicial con 1 fuente fallando por timeout (flaky-qro.test)
    const run1 = await executeNewsResearchRun(
      client,
      {
        triggerMode: "scheduled",
        similarityThreshold: 0.72,
        cacheTtlMinutes: 15,
        useLlmEnrichment: true,
        resumeJobId: null,
      },
      {
        actorType: "worker",
        fetcher: buildFiveCoverageFetcher(true),
        llmEnricher: async ({ raw, source }) => ({
          resumen: `Según ${source.name}: ${raw.description ?? raw.title}`,
          costUsd: 0.0005,
        }),
        now: clock,
      },
    );

    expect(run1.ok).toBe(true);
    if (!run1.ok) return;

    // Las 5 coberturas obtuvieron >= 2 ítems únicos cada una (10 ítems únicos, 1 duplicado por similitud en Querétaro)
    for (const region of NEWS_REGIONS) {
      expect(run1.data.coverageCounts[region]).toBeGreaterThanOrEqual(2);
    }
    expect(run1.data.itemsCreated).toBe(10);
    expect(run1.data.itemsDeduplicated).toBe(1);
    expect(run1.data.sourcesSucceeded).toBe(5);
    expect(run1.data.sourcesFailed).toBe(1);
    expect(run1.data.status).toBe("paused");
    expect(run1.data.resumable).toBe(true);
    expect(run1.data.totalCostUsd).toBeGreaterThan(0);
    expect(db.cost_ledger).toHaveLength(1);

    // Verificar evidencia de logs: 6 fuentes registradas (5 success + 1 timeout con causa y timestamp)
    expect(db.news_source_fetch_logs).toHaveLength(6);
    const failedLog = db.news_source_fetch_logs.find((l) => l.status === "timeout");
    expect(failedLog).toBeDefined();
    expect(failedLog?.error_code).toBe("SOURCE_TIMEOUT");
    expect(failedLog?.consulted_at).toBeTruthy();

    // Ninguna noticia se autoaprueba y los campos ausentes son 'no_disponible'
    expect(db.news_items.every((n) => n.selection_gate === "awaiting_approval")).toBe(true);
    expect(db.news_items.every((n) => Boolean(n.consulted_at))).toBe(true);
    expect(db.news_items.some((n) => n.author_name === NOT_AVAILABLE_VALUE)).toBe(true);

    // 2) Reanudar el job pausado -> reintenta SOLO la fuente fallida (ahora recuperada)
    currentTimeMs += 60 * 1000;
    const resumed = await executeNewsResearchRun(
      client,
      {
        triggerMode: "on_demand",
        resumeJobId: run1.data.jobId,
        similarityThreshold: 0.72,
        cacheTtlMinutes: 15,
        useLlmEnrichment: false,
      },
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        fetcher: buildFiveCoverageFetcher(false),
        now: clock,
      },
    );

    expect(resumed.ok).toBe(true);
    if (!resumed.ok) return;
    expect(resumed.data.totalSourcesTargeted).toBe(1);
    expect(resumed.data.status).toBe("succeeded");
    expect(resumed.data.resumable).toBe(false);
    // De los 2 ítems del espejo Querétaro: 1 era URL duplicada (agrupado) y 1 era nuevo
    expect(resumed.data.itemsDeduplicated).toBe(1);
    expect(resumed.data.itemsCreated).toBe(1);

    // 3) Corrida inmediata dentro del TTL de caché (15 min) -> evita llamadas externas y costo 0
    currentTimeMs += 2 * 60 * 1000;
    const fetcherSpy = vi.fn(buildFiveCoverageFetcher(false));
    const cachedRun = await executeNewsResearchRun(
      client,
      {
        triggerMode: "on_demand",
        similarityThreshold: 0.72,
        cacheTtlMinutes: 15,
        useLlmEnrichment: false,
        resumeJobId: null,
      },
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        fetcher: fetcherSpy,
        now: clock,
      },
    );
    expect(cachedRun.ok).toBe(true);
    if (!cachedRun.ok) return;
    expect(cachedRun.data.sourcesCached).toBe(6);
    expect(cachedRun.data.totalCostUsd).toBe(0);
    expect(fetcherSpy).not.toHaveBeenCalled();

    // 4) Rate limit alcanzado en fuente con límite 1/hora -> status rate_limited sin detener el resto
    db.editorial_sources[0].rate_limit_per_hour = 1;
    const rateLimitedRun = await executeNewsResearchRun(
      client,
      {
        triggerMode: "on_demand",
        sourceIds: [db.editorial_sources[0].id],
        similarityThreshold: 0.72,
        cacheTtlMinutes: 0,
        useLlmEnrichment: false,
        resumeJobId: null,
      },
      {
        actorType: "admin",
        adminProfileId: ADMIN_ID,
        fetcher: fetcherSpy,
        now: clock,
      },
    );
    expect(rateLimitedRun.ok).toBe(true);
    if (!rateLimitedRun.ok) return;
    expect(rateLimitedRun.data.sourceSummaries[0].status).toBe("rate_limited");

    // 5) Centro de noticias agrupa duplicados (no los presenta como propuestas separadas) y filtra por región, tema, medio y fecha
    const fullSnap = await getNewsCenterSnapshot(client);
    expect(fullSnap.totals.uniqueItems).toBe(11);
    expect(fullSnap.totals.groupedDuplicates).toBe(2);
    const qroBusItem = fullSnap.items.find((i) =>
      i.title.includes("120 autobuses eléctricos"),
    );
    expect(qroBusItem?.duplicateCount).toBe(2);

    const filteredQro = await getNewsCenterSnapshot(client, {
      region: "queretaro",
      topic: "movilidad",
      media: "Diario Querétaro",
      date: "2026-12-14",
    });
    expect(filteredQro.items).toHaveLength(1);
    expect(filteredQro.items[0].id).toBe(qroBusItem?.id);
  });

  it("rutas API administrativas y scheduler cron respetan autenticación, CRON_SECRET y fronteras sin service_role en UI", async () => {
    const db = createSeededDb();
    const client = createFakeNewsClient(db);
    createSupabaseServerClientMock.mockResolvedValue(client);
    createSupabaseAdminClientMock.mockReturnValue(client);

    // 1) Admin autenticado puede consultar Centro de Noticias y registrar nueva fuente
    const getRes = await getNewsCenterRoute(
      new Request("http://localhost:3000/api/admin/news?region=mexico"),
    );
    expect(getRes.status).toBe(200);

    const createSrcRes = await postCreateSourceRoute(
      new Request("http://localhost:3000/api/admin/news/sources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "rss-nueva-cdmx",
          name: "Diario Capitalino",
          sourceType: "rss",
          regionScope: "cdmx",
          baseUrl: "https://capitalino.mx/rss.xml",
          topics: ["movilidad"],
          scheduleCron: "0 */3 * * *",
          rateLimitPerHour: 30,
        }),
      }),
    );
    expect(createSrcRes.status).toBe(201);

    // 2) Anónimo -> 401; inactivo -> 403
    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "unauthenticated",
      reason: "missing_session",
    });
    expect(
      (
        await postTriggerRunRoute(
          new Request("http://localhost:3000/api/admin/news/runs", { method: "POST" }),
        )
      ).status,
    ).toBe(401);

    getAdminAuthContextMock.mockResolvedValueOnce({
      status: "forbidden",
      reason: "inactive_admin",
    });
    expect(
      (
        await getNewsCenterRoute(
          new Request("http://localhost:3000/api/admin/news"),
        )
      ).status,
    ).toBe(403);

    // 3) Cron endpoint fail-closed sin CRON_SECRET (503) y 401 con secreto inválido
    delete process.env.CRON_SECRET;
    const noSecretRes = await postCronResearchRoute(
      new Request("http://localhost:3000/api/cron/news-research", { method: "POST" }),
    );
    expect(noSecretRes.status).toBe(503);

    process.env.CRON_SECRET = "super-secret-cron-token-123";
    const badSecretRes = await postCronResearchRoute(
      new Request("http://localhost:3000/api/cron/news-research", {
        method: "POST",
        headers: { authorization: "Bearer wrong-token" },
      }),
    );
    expect(badSecretRes.status).toBe(401);

    // 4) Frontera estática: ningún archivo en UI/admin/rutas admin importa service_role
    const dirs = [
      path.join(process.cwd(), "src", "app", "admin", "noticias"),
      path.join(process.cwd(), "src", "app", "api", "admin", "news"),
      path.join(process.cwd(), "src", "components", "news"),
    ];
    const files = [
      ...dirs.flatMap((d) => collectTsFiles(d)),
      path.join(process.cwd(), "src", "lib", "news", "schema.ts"),
      path.join(process.cwd(), "src", "lib", "news", "normalizer.ts"),
      path.join(process.cwd(), "src", "lib", "news", "server.ts"),
      path.join(process.cwd(), "src", "lib", "news", "http.ts"),
    ];
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content).not.toMatch(/supabase\/admin/);
      expect(content).not.toMatch(/createSupabaseAdminClient/);
      expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    }
  });
});
