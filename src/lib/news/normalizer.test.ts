import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSourceCitedSummary,
  canonicalizeUrl,
  classifyTopicDeterministic,
  computeNewsSimilarity,
  findDuplicateMatch,
  normalizeRawEntryToNoticiaRaw,
  parseAllowedHtmlPage,
  parseNewsApiJson,
  parseRssOrAtomFeed,
} from "@/lib/news/normalizer";
import { NOT_AVAILABLE_VALUE, NoticiaRawSchema } from "@/lib/news/schema";

const SOURCE_ID = "50000000-0000-4000-8000-000000000010";
const SHA_VALID = "a".repeat(64);

describe("US-010 · Normalización NoticiaRaw, parsers deterministas y deduplicación", () => {
  it("normaliza URL canónica eliminando parámetros de rastreo, hash y slash final", () => {
    const clean = canonicalizeUrl(
      "HTTPS://Diario.MX/economia/nota-123/?utm_source=x&fbclid=abc&id=9&a=1#seccion",
    );
    expect(clean).toBe("https://diario.mx/economia/nota-123?a=1&id=9");
  });

  it("parsea feeds RSS 2.0, Atom, JSON de APIs de noticias y páginas HTML permitidas", () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><language>es-MX</language>
        <item>
          <title><![CDATA[Anuncian inversión en transporte eléctrico en Querétaro]]></title>
          <link>https://qro.ejemplo.mx/transporte?utm_medium=rss</link>
          <dc:creator>Redacción Querétaro</dc:creator>
          <pubDate>Mon, 14 Dec 2026 12:00:00 GMT</pubDate>
          <description><![CDATA[<p>Se suman 120 unidades Qrobús para el primer trimestre.</p>]]></description>
        </item>
      </channel></rss>`;

    const rssItems = parseRssOrAtomFeed(rssXml);
    expect(rssItems).toHaveLength(1);
    expect(rssItems[0]).toMatchObject({
      title: "Anuncian inversión en transporte eléctrico en Querétaro",
      author: "Redacción Querétaro",
      language: "es-mx",
    });

    const apiItems = parseNewsApiJson({
      articles: [
        {
          title: "Banxico mantiene tasa de referencia sin cambios",
          url: "https://agencia.mx/banxico-tasa",
          description: "La junta de gobierno analizó la inflación general en México.",
          publishedAt: "2026-12-14T15:00:00Z",
          language: "es",
        },
      ],
    });
    expect(apiItems).toHaveLength(1);
    expect(apiItems[0].author).toBeNull();

    const htmlItems = parseAllowedHtmlPage(
      `<html lang="es"><head>
        <meta property="og:title" content="Nueva línea de Metrobús en CDMX" />
        <meta property="og:description" content="Autoridades capitalinas presentan trazo de movilidad." />
        <link rel="canonical" href="https://cdmx.ejemplo.mx/metrobus-linea" />
      </head><body></body></html>`,
      "https://cdmx.ejemplo.mx/metrobus-linea",
    );
    expect(htmlItems).toHaveLength(1);
    expect(htmlItems[0].title).toBe("Nueva línea de Metrobús en CDMX");
  });

  it("no inventa campos faltantes: marca autor, fecha_publicacion e idioma como no_disponible y cita la fuente", () => {
    const result = normalizeRawEntryToNoticiaRaw({
      raw: {
        title: "Avance en obras hídricas en el Estado de México",
        link: "https://edomex.ejemplo.mx/obras-agua?utm_source=social",
        author: null,
        publishedAt: "fecha-invalida",
        description: "Comisión de agua reporta rehabilitación de pozos en Toluca.",
        language: null,
        categories: [],
      },
      source: {
        id: SOURCE_ID,
        slug: "rss-edomex",
        name: "Boletín Edomex",
        regionScope: "edomex",
        topics: ["sociedad"],
      },
      consultedAtIso: "2026-12-14T18:00:00Z",
      estadoFuente: "success",
      contentSha256: SHA_VALID,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.noticia.autor).toBe(NOT_AVAILABLE_VALUE);
    expect(result.noticia.fecha_publicacion).toBe(NOT_AVAILABLE_VALUE);
    expect(result.noticia.idioma).toBe(NOT_AVAILABLE_VALUE);
    expect(result.noticia.url_canonica).toBe("https://edomex.ejemplo.mx/obras-agua");
    expect(result.noticia.resumen).toContain("Boletín Edomex");
    expect(result.noticia.hora_consulta).toBe("2026-12-14T18:00:00Z");
    expect(result.noticia.regiones).toContain("edomex");
  });

  it("rechaza en NoticiaRawSchema un resumen que no cite al medio de origen", () => {
    const bad = NoticiaRawSchema.safeParse({
      titulo: "Nota sin cita",
      medio: "Agencia Nacional",
      autor: NOT_AVAILABLE_VALUE,
      fecha_publicacion: NOT_AVAILABLE_VALUE,
      url_canonica: "https://agencia.mx/nota-1",
      regiones: ["mexico"],
      tema: "economia",
      resumen: "Resumen que omite mencionar la fuente original.",
      idioma: "es",
      hora_consulta: "2026-12-14T18:00:00Z",
      estado_fuente: "success",
      fuente_id: SOURCE_ID,
      fuente_slug: "agencia-mx",
      content_sha256: SHA_VALID,
    });
    expect(bad.success).toBe(false);
    expect(buildSourceCitedSummary("Agencia Nacional", "Reporte económico trimestral", "Título")).toContain(
      "Según Agencia Nacional:",
    );
  });

  it("deduplica por URL canónica exacta y por similitud de título/contenido >= umbral", () => {
    expect(classifyTopicDeterministic("Inflación y tasa de Banxico en México", null, ["general"])).toBe(
      "economia",
    );

    const existing = [
      {
        id: "10000000-0000-4000-8000-000000000001",
        canonicalUrl: "https://medio-a.mx/inversion-electrica-queretaro",
        title: "Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro",
        summary: "Según Medio A: el gobierno estatal renovará 120 autobuses eléctricos en Querétaro.",
        dedupeClusterKey: "cluster-qro-1",
      },
    ];

    // 1) Misma URL canónica
    const byUrl = findDuplicateMatch(
      {
        canonicalUrl: "https://medio-a.mx/inversion-electrica-queretaro",
        title: "Otro titular distinto",
        summary: "Otro resumen",
      },
      existing,
      0.72,
    );
    expect(byUrl).toMatchObject({
      isDuplicate: true,
      primaryItemId: "10000000-0000-4000-8000-000000000001",
      reason: "canonical_url",
      similarityScore: 1,
    });

    // 2) Distinta URL pero contenido casi idéntico (similitud >= 0.72)
    const sim = computeNewsSimilarity(
      "Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro",
      "Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro este año",
    );
    expect(sim).toBeGreaterThanOrEqual(0.72);

    const bySimilarity = findDuplicateMatch(
      {
        canonicalUrl: "https://medio-b.mx/autobuses-electricos-qro",
        title: "Anuncian inversión de 120 autobuses eléctricos para movilidad en Querétaro este año",
        summary: "Según Medio B: renovarán 120 autobuses eléctricos para movilidad en Querétaro.",
      },
      existing,
      0.72,
    );
    expect(bySimilarity).toMatchObject({
      isDuplicate: true,
      primaryItemId: "10000000-0000-4000-8000-000000000001",
      reason: "content_similarity",
    });

    // 3) Noticia distinta -> no duplicada
    const distinct = findDuplicateMatch(
      {
        canonicalUrl: "https://medio-c.mx/festival-cine-cdmx",
        title: "Inauguran festival internacional de cine documental en CDMX",
        summary: "Según Medio C: inicia muestra anual en cineteca capitalina.",
      },
      existing,
      0.72,
    );
    expect(distinct.isDuplicate).toBe(false);
  });

  it("verifica invariantes de seguridad RLS en migración 0014 y suite SQL US-010", () => {
    const migSql = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "0014_news_research_collection.sql"),
      "utf8",
    );
    expect(migSql).toContain("ALTER TABLE public.news_source_fetch_logs ENABLE ROW LEVEL SECURITY;");
    expect(migSql).not.toMatch(/FOR\s+ALL\s+TO/i);
    expect(migSql).not.toMatch(/^\s*GRANT\b[^;]*\bTO\b[^;]*\b(anon|PUBLIC)\b[^;]*;/gim);
    expect(migSql).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*public/i);
    expect(migSql).toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.guard_news_items_research_insert\(\)/i);

    const auditSql = readFileSync(
      path.join(process.cwd(), "supabase", "tests", "us010_news_research_audit.sql"),
      "utf8",
    );
    for (const marker of ["NRS-01", "NRS-02", "NRS-03", "NRS-04", "NRS-05"]) {
      expect(auditSql).toContain(marker);
    }
  });
});
