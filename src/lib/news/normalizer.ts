import {
  NEWS_REGIONS,
  NOT_AVAILABLE_VALUE,
  NoticiaRawSchema,
  type NewsRegion,
  type NewsSourceRecord,
  type NewsTopic,
  type NoticiaRaw,
} from "@/lib/news/schema";

const TRACKING_QUERY_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid",
  "dclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "si",
  "igshid",
]);

/**
 * Normaliza una URL a su forma canónica para deduplicación confiable.
 * Elimina parámetros de rastreo, fragmentos `#...`, normaliza dominio y ordena query params.
 */
export function canonicalizeUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  parsed.hash = "";
  parsed.hostname = parsed.hostname.toLowerCase();

  if (
    (parsed.protocol === "https:" && parsed.port === "443") ||
    (parsed.protocol === "http:" && parsed.port === "80")
  ) {
    parsed.port = "";
  }

  const keptParams: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (!TRACKING_QUERY_PARAMS.has(lowerKey) && !lowerKey.startsWith("utm_")) {
      keptParams.push([key, value]);
    }
  }
  keptParams.sort(([a], [b]) => a.localeCompare(b));

  parsed.search = "";
  for (const [key, value] of keptParams) {
    parsed.searchParams.append(key, value);
  }

  let normalizedPath = parsed.pathname.replace(/\/{2,}/g, "/");
  if (normalizedPath.length > 1 && normalizedPath.endsWith("/")) {
    normalizedPath = normalizedPath.slice(0, -1);
  }
  parsed.pathname = normalizedPath;

  return parsed.toString();
}

export interface RawFeedItem {
  title: string;
  link: string;
  author: string | null;
  publishedAt: string | null;
  description: string | null;
  language: string | null;
  categories: string[];
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}

export function stripHtml(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTagContent(block: string, tagNames: string[]): string | null {
  for (const tag of tagNames) {
    const escaped = tag.replace(":", "\\:");
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
    const match = block.match(regex);
    if (match?.[1]) {
      const cleaned = stripHtml(match[1]);
      if (cleaned.length > 0) return cleaned;
    }
  }
  return null;
}

function extractAtomLink(block: string): string | null {
  const altMatch = block.match(
    /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i,
  );
  if (altMatch?.[1]) return decodeHtmlEntities(altMatch[1]).trim();

  const hrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (hrefMatch?.[1]) return decodeHtmlEntities(hrefMatch[1]).trim();

  return extractTagContent(block, ["link", "guid"]);
}

/**
 * Parser determinista para feeds RSS 2.0 y Atom (sin dependencias externas).
 */
export function parseRssOrAtomFeed(xml: string, maxItems = 25): RawFeedItem[] {
  const feedLang =
    extractTagContent(xml, ["language"])?.slice(0, 5).toLowerCase() ??
    xml.match(/xml:lang=["']([a-zA-Z-]{2,10})["']/i)?.[1]?.toLowerCase() ??
    null;

  const rssItems = Array.from(xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)).map(
    (m) => m[1],
  );
  const atomEntries =
    rssItems.length === 0
      ? Array.from(xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)).map((m) => m[1])
      : [];

  const blocks = rssItems.length > 0 ? rssItems : atomEntries;
  const parsed: RawFeedItem[] = [];

  for (const block of blocks.slice(0, maxItems)) {
    const title = extractTagContent(block, ["title"]);
    const link = rssItems.length > 0
      ? extractTagContent(block, ["link"]) ?? extractAtomLink(block)
      : extractAtomLink(block);

    if (!title || !link) continue;

    const author =
      extractTagContent(block, ["dc:creator", "author", "creator"]) ??
      extractTagContent(block, ["name"]);
    const publishedAt = extractTagContent(block, [
      "pubDate",
      "published",
      "updated",
      "dc:date",
    ]);
    const description = extractTagContent(block, [
      "description",
      "summary",
      "content:encoded",
      "content",
    ]);
    const categories = Array.from(
      block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi),
    )
      .map((m) => stripHtml(m[1]))
      .filter((c) => c.length > 0);

    parsed.push({
      title,
      link,
      author,
      publishedAt,
      description,
      language: feedLang,
      categories,
    });
  }

  return parsed;
}

/**
 * Parser determinista para respuestas JSON de APIs de noticias (`articles`, `items`, `results`, `data`).
 */
export function parseNewsApiJson(payload: unknown, maxItems = 25): RawFeedItem[] {
  if (!payload || typeof payload !== "object") return [];

  const record = payload as Record<string, unknown>;
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(record.articles)
      ? record.articles
      : Array.isArray(record.items)
        ? record.items
        : Array.isArray(record.results)
          ? record.results
          : Array.isArray(record.data)
            ? record.data
            : [];

  const parsed: RawFeedItem[] = [];
  for (const raw of list.slice(0, maxItems)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === "string" ? stripHtml(item.title) : null;
    const link =
      typeof item.url === "string"
        ? item.url.trim()
        : typeof item.link === "string"
          ? item.link.trim()
          : null;

    if (!title || !link) continue;

    const author =
      typeof item.author === "string" && item.author.trim().length > 0
        ? stripHtml(item.author)
        : Array.isArray(item.creator) && typeof item.creator[0] === "string"
          ? stripHtml(item.creator[0])
          : null;

    const publishedAt =
      typeof item.publishedAt === "string"
        ? item.publishedAt
        : typeof item.pubDate === "string"
          ? item.pubDate
          : typeof item.published_at === "string"
            ? item.published_at
            : null;

    const description =
      typeof item.description === "string"
        ? stripHtml(item.description)
        : typeof item.summary === "string"
          ? stripHtml(item.summary)
          : typeof item.content === "string"
            ? stripHtml(item.content)
            : null;

    const language =
      typeof item.language === "string" && item.language.trim().length >= 2
        ? item.language.trim().toLowerCase().slice(0, 10)
        : null;

    const categories = Array.isArray(item.category)
      ? item.category.filter((c): c is string => typeof c === "string")
      : typeof item.category === "string"
        ? [item.category]
        : [];

    parsed.push({
      title,
      link,
      author,
      publishedAt,
      description,
      language,
      categories,
    });
  }

  return parsed;
}

/**
 * Extractor determinista para sitios web permitidos (metadatos OpenGraph / HTML estándar).
 */
export function parseAllowedHtmlPage(
  html: string,
  pageUrl: string,
  maxItems = 10,
): RawFeedItem[] {
  const metaContent = (pattern: RegExp): string | null => {
    const match = html.match(pattern);
    return match?.[1] ? stripHtml(match[1]) : null;
  };

  const lang =
    html.match(/<html[^>]*lang=["']([a-zA-Z-]{2,10})["']/i)?.[1]?.toLowerCase() ?? null;

  const articles = Array.from(
    html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi),
  ).map((m) => m[1]);

  if (articles.length > 0) {
    const results: RawFeedItem[] = [];
    for (const block of articles.slice(0, maxItems)) {
      const linkMatch = block.match(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      const heading = extractTagContent(block, ["h1", "h2", "h3"]) ?? (linkMatch?.[2] ? stripHtml(linkMatch[2]) : null);
      if (!heading || !linkMatch?.[1]) continue;

      let resolvedUrl: string;
      try {
        resolvedUrl = new URL(decodeHtmlEntities(linkMatch[1]).trim(), pageUrl).toString();
      } catch {
        continue;
      }

      const paragraph = extractTagContent(block, ["p"]);
      const timeAttr = block.match(/<time[^>]*datetime=["']([^"']+)["']/i)?.[1] ?? null;

      results.push({
        title: heading,
        link: resolvedUrl,
        author: null,
        publishedAt: timeAttr,
        description: paragraph,
        language: lang,
        categories: [],
      });
    }
    if (results.length > 0) return results;
  }

  const title =
    metaContent(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ??
    extractTagContent(html, ["title", "h1"]);
  if (!title) return [];

  const canonical =
    metaContent(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i) ?? pageUrl;
  const description =
    metaContent(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i) ??
    metaContent(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
  const author = metaContent(/<meta[^>]*name=["']author["'][^>]*content=["']([^"']+)["']/i);
  const publishedAt = metaContent(
    /<meta[^>]*property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i,
  );

  return [
    {
      title,
      link: canonical,
      author,
      publishedAt,
      description,
      language: lang,
      categories: [],
    },
  ];
}

const TOPIC_KEYWORDS: Record<Exclude<NewsTopic, "general">, string[]> = {
  economia: [
    "economia", "inflacion", "peso", "dolar", "banxico", "inversion", "pib",
    "empresa", "mercado", "arancel", "presupuesto", "salario", "empleo", "finanzas",
  ],
  politica: [
    "congreso", "senado", "diputados", "gobierno", "presidencia", "eleccion",
    "reforma", "decreto", "alcaldia", "gobernador", "municipio", "legislativo",
  ],
  seguridad: [
    "seguridad", "policia", "fiscalia", "operativo", "delito", "guardia",
    "emergencia", "proteccion civil", "rescate", "detencion",
  ],
  movilidad: [
    "transporte", "metro", "metrobus", "trafico", "vialidad", "carretera",
    "tren", "autobus", "movilidad", "aeropuerto", "qrobus",
  ],
  salud: [
    "salud", "hospital", "vacuna", "imss", "issste", "epidemia", "medico",
    "clinica", "medicamento", "sanitario",
  ],
  ciencia_tecnologia: [
    "tecnologia", "inteligencia artificial", "ciencia", "satelite", "nasa",
    "software", "innovacion", "ciberseguridad", "investigacion", "espacio",
  ],
  cultura: [
    "cultura", "museo", "festival", "cine", "musica", "libro", "teatro",
    "patrimonio", "exposicion", "arte",
  ],
  deportes: [
    "futbol", "liga", "seleccion", "deporte", "olimpico", "maraton",
    "beisbol", "boxeo", "torneo", "estadio",
  ],
  medio_ambiente: [
    "clima", "lluvia", "sequia", "agua", "contaminacion", "contingencia",
    "ambiente", "ecologia", "bosque", "energia renovable", "solar",
  ],
  sociedad: [
    "educacion", "escuela", "universidad", "vivienda", "comunidad", "ciudadano",
    "servicios publicos", "agua potable", "beca",
  ],
  internacional: [
    "onu", "estados unidos", "europa", "china", "latinoamerica", "cumbre",
    "diplomacia", "frontera", "internacional", "mundial",
  ],
};

function normalizeForMatching(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyTopicDeterministic(
  title: string,
  description: string | null,
  sourceTopics: ReadonlyArray<NewsTopic>,
): NewsTopic {
  const haystack = normalizeForMatching(`${title} ${description ?? ""}`);
  let bestTopic: NewsTopic | null = null;
  let bestScore = 0;

  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS) as Array<
    [Exclude<NewsTopic, "general">, string[]]
  >) {
    let score = 0;
    for (const kw of keywords) {
      if (haystack.includes(kw)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestTopic = topic;
    }
  }

  if (bestTopic && bestScore > 0) return bestTopic;
  if (sourceTopics.length > 0) return sourceTopics[0];
  return "general";
}

const REGION_KEYWORDS: Record<NewsRegion, string[]> = {
  queretaro: ["queretaro", "corregidora", "el marques", "san juan del rio", "qrobus"],
  cdmx: ["cdmx", "ciudad de mexico", "iztapalapa", "cuauhtemoc", "metrobus", "zocalo", "coyoacan"],
  edomex: ["estado de mexico", "edomex", "toluca", "ecatepec", "naucalpan", "tlalnepantla", "nezahualcoyotl", "metepec"],
  mexico: ["mexico", "nacional", "republica mexicana", "banxico", "senado", "dof"],
  internacional: ["onu", "estados unidos", "europa", "asia", "internacional", "global", "mundial"],
};

export function detectRegions(
  primaryRegion: NewsRegion,
  title: string,
  description: string | null,
): NewsRegion[] {
  const regions = new Set<NewsRegion>([primaryRegion]);
  const haystack = normalizeForMatching(`${title} ${description ?? ""}`);

  for (const region of NEWS_REGIONS) {
    if (REGION_KEYWORDS[region].some((kw) => haystack.includes(kw))) {
      regions.add(region);
    }
  }

  return Array.from(regions);
}

/**
 * Genera un resumen objetivo basado únicamente en la fuente, citando explícitamente el medio.
 * Nunca inventa hechos ni información externa.
 */
export function buildSourceCitedSummary(
  medio: string,
  rawDescription: string | null,
  rawTitle: string,
): string {
  const bodySource =
    rawDescription && rawDescription.trim().length >= 12
      ? rawDescription.trim()
      : rawTitle.trim();

  const trimmed =
    bodySource.length > 340 ? `${bodySource.slice(0, 337).trimEnd()}…` : bodySource;

  const prefix = `Según ${medio}: `;
  if (trimmed.toLowerCase().includes(medio.toLowerCase())) {
    return trimmed;
  }
  return `${prefix}${trimmed}`;
}

export function normalizePublishedDate(rawDate: string | null): string {
  if (!rawDate || rawDate.trim().length === 0) {
    return NOT_AVAILABLE_VALUE;
  }
  const timestamp = Date.parse(rawDate.trim());
  if (Number.isNaN(timestamp)) {
    return NOT_AVAILABLE_VALUE;
  }
  return new Date(timestamp).toISOString();
}

export function normalizeRawEntryToNoticiaRaw(params: {
  raw: RawFeedItem;
  source: Pick<NewsSourceRecord, "id" | "slug" | "name" | "regionScope" | "topics">;
  consultedAtIso: string;
  estadoFuente: "success" | "cached";
  contentSha256: string;
  llmEnrichment?: {
    resumen?: string;
    tema?: NewsTopic;
  } | null;
}):
  | { ok: true; noticia: NoticiaRaw }
  | { ok: false; error: string } {
  const { raw, source, consultedAtIso, estadoFuente, contentSha256, llmEnrichment } = params;

  let canonicalUrl: string;
  try {
    canonicalUrl = canonicalizeUrl(raw.link);
  } catch {
    return { ok: false, error: `URL inválida en ítem '${raw.title}'.` };
  }

  const autor =
    raw.author && raw.author.trim().length > 0
      ? raw.author.trim()
      : NOT_AVAILABLE_VALUE;
  const fechaPublicacion = normalizePublishedDate(raw.publishedAt);
  const idioma =
    raw.language && raw.language.trim().length >= 2
      ? raw.language.trim().toLowerCase().slice(0, 10)
      : NOT_AVAILABLE_VALUE;

  const tema =
    llmEnrichment?.tema ??
    classifyTopicDeterministic(raw.title, raw.description, source.topics);

  const rawResumen =
    llmEnrichment?.resumen && llmEnrichment.resumen.trim().length >= 12
      ? llmEnrichment.resumen.trim()
      : raw.description;
  const resumen = buildSourceCitedSummary(source.name, rawResumen, raw.title);
  const regiones = detectRegions(source.regionScope, raw.title, raw.description);

  const candidate = {
    titulo: raw.title.trim(),
    medio: source.name.trim(),
    autor,
    fecha_publicacion: fechaPublicacion,
    url_canonica: canonicalUrl,
    regiones,
    tema,
    resumen,
    idioma,
    hora_consulta: consultedAtIso,
    estado_fuente: estadoFuente,
    fuente_id: source.id,
    fuente_slug: source.slug,
    content_sha256: contentSha256,
  };

  const parsed = NoticiaRawSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "El ítem no cumple el esquema NoticiaRaw.",
    };
  }

  return { ok: true, noticia: parsed.data };
}

const STOPWORDS = new Set([
  "de", "la", "el", "en", "y", "a", "los", "las", "del", "se", "un", "una",
  "por", "con", "para", "su", "al", "es", "que", "lo", "como", "mas", "o",
  "the", "and", "of", "to", "in", "for", "on", "with", "at", "by", "segun",
]);

function tokenize(text: string): string[] {
  return normalizeForMatching(text)
    .split(" ")
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

function toBigrams(tokens: string[]): Set<string> {
  const bigrams = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    bigrams.add(`${tokens[i]}_${tokens[i + 1]}`);
  }
  return bigrams;
}

/**
 * Calcula similitud determinista [0, 1] combinando Jaccard de tokens y bigramas.
 */
export function computeNewsSimilarity(textA: string, textB: string): number {
  const tokensA = tokenize(textA);
  const tokensB = tokenize(textB);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  const jaccard = union === 0 ? 0 : intersection / union;

  const bigramsA = toBigrams(tokensA);
  const bigramsB = toBigrams(tokensB);
  let bigramOverlap = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) bigramOverlap += 1;
  }
  const bigramScore =
    bigramsA.size + bigramsB.size === 0
      ? jaccard
      : (2 * bigramOverlap) / (bigramsA.size + bigramsB.size);

  return Number((0.65 * jaccard + 0.35 * bigramScore).toFixed(3));
}

export interface DedupeCandidate {
  id: string;
  canonicalUrl: string | null;
  title: string;
  summary: string;
  dedupeClusterKey: string | null;
}

export type DedupeMatchResult =
  | {
      isDuplicate: true;
      primaryItemId: string;
      dedupeClusterKey: string;
      similarityScore: number;
      reason: "canonical_url" | "content_similarity";
    }
  | {
      isDuplicate: false;
    };

/**
 * Detecta duplicados por URL canónica exacta o por similitud de título/contenido >= umbral.
 */
export function findDuplicateMatch(
  candidate: { canonicalUrl: string; title: string; summary: string },
  existingPrimaries: ReadonlyArray<DedupeCandidate>,
  similarityThreshold = 0.72,
): DedupeMatchResult {
  for (const existing of existingPrimaries) {
    if (existing.canonicalUrl && existing.canonicalUrl === candidate.canonicalUrl) {
      return {
        isDuplicate: true,
        primaryItemId: existing.id,
        dedupeClusterKey: existing.dedupeClusterKey ?? `cluster-${existing.id.slice(0, 8)}`,
        similarityScore: 1,
        reason: "canonical_url",
      };
    }
  }

  let bestMatch: DedupeCandidate | null = null;
  let bestScore = 0;

  const candidateTitleScoreText = candidate.title;
  const candidateCombined = `${candidate.title} ${candidate.summary}`;

  for (const existing of existingPrimaries) {
    const titleScore = computeNewsSimilarity(candidateTitleScoreText, existing.title);
    const combinedScore = computeNewsSimilarity(
      candidateCombined,
      `${existing.title} ${existing.summary}`,
    );
    const effectiveScore = Math.max(titleScore, combinedScore);

    if (effectiveScore >= similarityThreshold && effectiveScore > bestScore) {
      bestScore = effectiveScore;
      bestMatch = existing;
    }
  }

  if (bestMatch) {
    return {
      isDuplicate: true,
      primaryItemId: bestMatch.id,
      dedupeClusterKey: bestMatch.dedupeClusterKey ?? `cluster-${bestMatch.id.slice(0, 8)}`,
      similarityScore: bestScore,
      reason: "content_similarity",
    };
  }

  return { isDuplicate: false };
}
