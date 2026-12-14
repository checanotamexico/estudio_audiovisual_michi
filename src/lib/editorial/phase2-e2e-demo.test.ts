import { describe, expect, it } from "vitest";
import { analyzeEditorialUpdate } from "@/lib/dossier/updates";
import { buildSourceVerificationReport } from "@/lib/dossier/verification";
import {
  DEFAULT_EVALUATION_WEIGHTS,
  evaluateNewsItemDeterministic,
} from "@/lib/news/evaluation";
import { normalizeRawEntryToNoticiaRaw } from "@/lib/news/normalizer";
import { NEWS_REGIONS, type NewsRegion } from "@/lib/news/schema";
import {
  DEFAULT_SECTION_COVERAGE_POLICY,
  evaluateSectionCoverage,
  type SectionNewsCandidate,
} from "@/lib/rundown/coverage";

/**
 * Demo automatizada de cierre de Fase 2 (US-010 -> US-011 -> US-012 -> US-013 -> US-014):
 * Demuestra un día completo de redacción semiautomatizada sobre las 5 coberturas con 3 expedientes:
 *  1) Noticia verificada con >= 2 fuentes independientes
 *  2) Noticia con inconsistencia detectada entre fuentes
 *  3) Noticia publicada en múltiples canales con actualización posterior (fe de erratas)
 * Además de control sin relleno sobre una sección vacía.
 */
describe("Cierre de Fase 2 · Demo end-to-end de la redacción digital semiautomatizada", () => {
  const DAY_NOW = new Date("2026-12-14T18:00:00.000Z");

  it("ejecuta el flujo completo US-010 + US-011 + US-012 + US-013 + US-014 manteniendo control humano en todas las decisiones", async () => {
    // 1. US-010: Recopilación normalizada en las 5 coberturas (NoticiaRaw con hora_consulta y cita de fuente)
    const rawDayEntries: Array<{
      region: NewsRegion;
      sourceId: string;
      slug: string;
      medio: string;
      title: string;
      summary: string;
      url: string;
      publishedAt: string;
    }> = [
      {
        region: "mexico",
        sourceId: "50000000-0000-4000-8000-000000000001",
        slug: "banxico-oficial",
        medio: "Banco de México",
        title: "Banxico recorta tasa de interés en 25 puntos base el 14 de diciembre de 2026",
        summary: "Comunicado oficial de política monetaria con impacto en créditos e inflación nacional.",
        url: "https://banxico.org.mx/comunicados/2026-12-14",
        publishedAt: "2026-12-14T14:00:00.000Z",
      },
      {
        region: "cdmx",
        sourceId: "50000000-0000-4000-8000-000000000002",
        slug: "came-oficial",
        medio: "Portal Oficial CAMe",
        title: "Activan contingencia ambiental Fase 1 y Doble Hoy No Circula hoy en CDMX y Edomex",
        summary: "Alerta ambiental oficial por ozono que impacta transporte y salud pública en el Valle de México.",
        url: "https://came.gob.mx/alertas/fase-1-2026-12-14",
        publishedAt: "2026-12-14T15:00:00.000Z",
      },
      {
        region: "edomex",
        sourceId: "50000000-0000-4000-8000-000000000003",
        slug: "cronica-edomex",
        medio: "Crónica Edomex",
        title: "Secretaría de Hacienda reporta aumento del 12% en inversión de infraestructura en Edomex",
        summary: "Presupuesto estatal contempla obras de movilidad metropolitana para el ejercicio fiscal.",
        url: "https://cronicaedomex.mx/inversion-12-por-ciento",
        publishedAt: "2026-12-14T13:00:00.000Z",
      },
      {
        region: "queretaro",
        sourceId: "50000000-0000-4000-8000-000000000004",
        slug: "salud-qro",
        medio: "Secretaría de Salud Querétaro",
        title: "Secretaría de Salud anuncia vacunación con 100 mil dosis el 15 de diciembre de 2026",
        summary: "Jornada gratuita de vacunación con 100 mil dosis en 12 municipios de Querétaro.",
        url: "https://salud.queretaro.gob.mx/boletin-vacunacion",
        publishedAt: "2026-12-14T12:00:00.000Z",
      },
      {
        region: "internacional",
        sourceId: "50000000-0000-4000-8000-000000000005",
        slug: "world-wire",
        medio: "World Wire",
        title: "Estados Unidos anuncia revisión arancelaria del 15% a autopartes bajo T-MEC",
        summary: "Medida comercial con impacto directo en exportaciones mexicanas y cadena automotriz.",
        url: "https://worldwire.example/tmec-aranceles-2026",
        publishedAt: "2026-12-14T11:00:00.000Z",
      },
    ];

    const normalized = rawDayEntries.map((entry) => {
      const res = normalizeRawEntryToNoticiaRaw({
        raw: {
          title: entry.title,
          description: entry.summary,
          link: entry.url,
          publishedAt: entry.publishedAt,
          author: "Redacción",
          language: "es",
          categories: [],
        },
        source: {
          id: entry.sourceId,
          slug: entry.slug,
          name: entry.medio,
          regionScope: entry.region,
          topics: ["economia", "salud", "medio_ambiente", "movilidad"],
        },
        consultedAtIso: DAY_NOW.toISOString(),
        estadoFuente: "success",
        contentSha256: "a".repeat(64),
      });
      if (!res.ok) {
        throw new Error(`Fallo normalización demo Fase 2: ${res.error}`);
      }
      return res.noticia;
    });

    expect(normalized).toHaveLength(5);
    const coveredRegions = new Set(normalized.flatMap((n) => n.regiones));
    for (const r of NEWS_REGIONS) {
      expect(coveredRegions.has(r)).toBe(true);
    }

    // 2. US-011: Evaluación editorial en 7 dimensiones y ordenamiento por prioridad compuesta
    const evaluated = normalized
      .map((n) => ({
        noticia: n,
        evaluation: evaluateNewsItemDeterministic(
          {
            title: n.titulo,
            summary: n.resumen,
            mediaOutlet: n.medio,
            authorName: n.autor,
            canonicalUrl: n.url_canonica,
            regionScope: n.regiones[0],
            regions: n.regiones,
            topicKey: n.tema,
            publishedSourceAt:
              n.fecha_publicacion === "no_disponible" ? null : n.fecha_publicacion,
            consultedAt: n.hora_consulta,
            sourceReliabilityTier: "high",
          },
          DEFAULT_EVALUATION_WEIGHTS,
          DAY_NOW,
        ),
      }))
      .sort((a, b) => b.evaluation.compositePriority - a.evaluation.compositePriority);

    expect(evaluated[0].evaluation.compositePriority).toBeGreaterThanOrEqual(70);

    // 3. US-012 — Expediente 1 (noticia verificada con >= 2 fuentes independientes)
    const exp1Verified = await buildSourceVerificationReport({
      newsTitle: normalized[0].titulo,
      newsSummary: normalized[0].resumen,
      candidateSources: [
        {
          medio: "Banco de México",
          url: "https://banxico.org.mx/comunicados/2026-12-14",
          fechaPublicacion: "2026-12-14T14:00:00.000Z",
          extracto: "El 14 de diciembre de 2026 Banxico aprobó recortar 25 puntos base la tasa objetivo.",
          reliabilityTier: "high",
        },
        {
          medio: "El Economista MX",
          url: "https://eleconomista.com.mx/banxico-25-pb-diciembre",
          fechaPublicacion: "2026-12-14T14:20:00.000Z",
          extracto: "Banxico recortó 25 puntos base la tasa de interés el 14 de diciembre de 2026.",
          reliabilityTier: "standard",
        },
      ],
      linkChecker: async () => ({ valid: true, httpStatus: 200 }),
      now: DAY_NOW,
    });
    expect(exp1Verified.estado_verificacion).toBe("verificado");
    expect(exp1Verified.fuentes_independientes_validas).toBe(2);

    // 4. US-012 — Expediente 2 (noticia con inconsistencia detectada)
    const exp2Inconsistent = await buildSourceVerificationReport({
      newsTitle: normalized[2].titulo,
      newsSummary: normalized[2].resumen,
      candidateSources: [
        {
          medio: "Crónica Edomex",
          url: "https://cronicaedomex.mx/inversion-12-por-ciento",
          fechaPublicacion: "2026-12-14T13:00:00.000Z",
          extracto: "La Secretaría de Hacienda confirmó un aumento de 12% en inversión para Edomex.",
          reliabilityTier: "standard",
        },
        {
          medio: "Portal Oficial Finanzas",
          url: "https://finanzas.edomex.gob.mx/comunicado-aclaratorio",
          fechaPublicacion: "2026-12-14T15:00:00.000Z",
          extracto: "La Secretaría de Hacienda desmintió esa cifra y reportó un ajuste de 4% en el presupuesto.",
          reliabilityTier: "high",
        },
      ],
      linkChecker: async () => ({ valid: true, httpStatus: 200 }),
      now: DAY_NOW,
    });
    expect(exp2Inconsistent.estado_verificacion).toBe("con_inconsistencias");
    expect(exp2Inconsistent.inconsistencias.some((i) => i.severidad === "alta")).toBe(true);

    // 5. US-013 — Control sin relleno sobre sección sin noticias suficientes (0 calificadas)
    const weakSection = evaluateSectionCoverage({
      sectionKey: "queretaro",
      candidates: [] as SectionNewsCandidate[],
      peerSections: [
        { sectionKey: "nacional", sectionLabel: "México / Nacional", qualifiedCount: 2, avgPriority: 82 },
      ],
      policy: DEFAULT_SECTION_COVERAGE_POLICY,
    });
    expect(weakSection.coverage_status).toBe("cobertura_insuficiente");
    expect(weakSection.alternatives.map((a) => a.tipo).sort()).toEqual([
      "contexto",
      "seguimiento",
      "servicio_publico",
    ]);
    expect(weakSection.duration_reduction_proposal?.sujeta_a_aprobacion).toBe(true);
    expect(weakSection.approval_gate).toBe("awaiting_approval");

    // 6. US-014 — Expediente 3 (noticia publicada en múltiples canales con actualización posterior)
    const exp3Update = analyzeEditorialUpdate({
      monitoredLifecycleStatus: "published",
      currentVersion: {
        versionNumber: 1,
        title: normalized[3].titulo,
        summary: normalized[3].resumen,
        contextNotes: null,
        contentSha256: normalized[3].content_sha256,
      },
      originalSourceUrls: [normalized[3].url_canonica],
      incoming: {
        sourceName: "Secretaría de Salud Querétaro",
        sourceUrl: "https://salud.queretaro.gob.mx/fe-de-erratas-vacunacion",
        consultedAt: "2026-12-14T21:00:00.000Z",
        updateExcerpt:
          "Fe de erratas: corregimos a 140 mil dosis y arranque el 16 de diciembre de 2026.",
        proposedSummary:
          "Fe de erratas oficial: jornada de vacunación con 140 mil dosis a partir del 16 de diciembre de 2026.",
      },
      affectedPublications: [
        {
          publication_id: "29000000-0000-4000-8000-000000000001",
          channel_code: "youtube",
          status: "published",
          published_at: "2026-12-14T18:00:00.000Z",
          edition_id: "20000000-0000-4000-8000-000000000001",
          edition_code: "MN-2026-12-14",
          deliverable_version_id: "27000000-0000-4000-8000-000000000001",
          deliverable_kind: "full_episode",
        },
        {
          publication_id: "29000000-0000-4000-8000-000000000002",
          channel_code: "tiktok",
          status: "published",
          published_at: "2026-12-14T18:10:00.000Z",
          edition_id: "20000000-0000-4000-8000-000000000001",
          edition_code: "MN-2026-12-14",
          deliverable_version_id: "27000000-0000-4000-8000-000000000002",
          deliverable_kind: "short_clip",
        },
      ],
      affectedVersionsSummary: {
        edition_ids: ["20000000-0000-4000-8000-000000000001"],
        edition_codes: ["MN-2026-12-14"],
        script_version_ids: ["26000000-0000-4000-8000-000000000001"],
        capsule_ids: ["24000000-0000-4000-8000-000000000001"],
        capsule_version_ids: ["25000000-0000-4000-8000-000000000001"],
        deliverable_version_ids: [
          "27000000-0000-4000-8000-000000000001",
          "27000000-0000-4000-8000-000000000002",
        ],
        publication_channels: ["tiktok", "youtube"],
      },
    });

    expect(exp3Update.estado_propuesta).toBe("propuesta");
    expect(exp3Update.update_kind).toBe("correccion_fuente");
    expect(exp3Update.requiere_aprobacion_humana).toBe(true);
    expect(exp3Update.republicacion_automatica).toBe(false);
    expect(exp3Update.publicaciones_afectadas).toHaveLength(2);
  });
});
