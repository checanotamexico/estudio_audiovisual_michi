import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPDATE_MONITOR_POLICY,
  PropuestaCorreccionSchema,
  analyzeEditorialUpdate,
  type AffectedPublicationRef,
  type AffectedVersionsSummary,
} from "@/lib/dossier/updates";

const FIXED_CONSULTED_AT = "2026-12-14T21:00:00.000Z";

const BASE_VERSION = {
  versionNumber: 1,
  title: "Secretaría de Salud anuncia campaña de vacunación con 100 mil dosis el 15 de diciembre de 2026",
  summary:
    "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
  contextNotes: "Cobertura prioritaria de salud pública.",
  contentSha256: "a".repeat(64),
};

const MULTI_CHANNEL_PUBS: AffectedPublicationRef[] = [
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
  {
    publication_id: "29000000-0000-4000-8000-000000000003",
    channel_code: "instagram",
    status: "published",
    published_at: "2026-12-14T18:15:00.000Z",
    edition_id: "20000000-0000-4000-8000-000000000001",
    edition_code: "MN-2026-12-14",
    deliverable_version_id: "27000000-0000-4000-8000-000000000003",
    deliverable_kind: "short_clip",
  },
];

const MULTI_CHANNEL_SUMMARY: AffectedVersionsSummary = {
  edition_ids: ["20000000-0000-4000-8000-000000000001"],
  edition_codes: ["MN-2026-12-14"],
  script_version_ids: ["26000000-0000-4000-8000-000000000001"],
  capsule_ids: ["24000000-0000-4000-8000-000000000001"],
  capsule_version_ids: ["25000000-0000-4000-8000-000000000001"],
  deliverable_version_ids: MULTI_CHANNEL_PUBS.map((p) => p.deliverable_version_id),
  publication_channels: ["instagram", "tiktok", "youtube"],
};

describe("US-014 Actualizaciones y correcciones (3 escenarios + PropuestaCorreccion + SQL 0019)", () => {
  it("UPD-UNIT-01 (Escenario 1 - actualización relevante): detecta nuevos datos, genera diff e identifica publicaciones multicanal afectadas", () => {
    const proposal = analyzeEditorialUpdate({
      monitoredLifecycleStatus: "published",
      currentVersion: BASE_VERSION,
      originalSourceUrls: ["https://salud.queretaro.gob.mx/boletin-vacunacion"],
      incoming: {
        sourceName: "Diario Querétaro",
        sourceUrl: "https://diarioqueretaro.mx/salud/amplian-vacunacion-180-mil-dosis",
        consultedAt: FIXED_CONSULTED_AT,
        updateExcerpt:
          "Horas después, autoridades ampliaron la meta a 180 mil dosis y movieron el arranque al 18 de diciembre de 2026 en los 18 municipios.",
        proposedTitle:
          "Secretaría de Salud amplía campaña de vacunación a 180 mil dosis desde el 18 de diciembre de 2026",
        proposedSummary:
          "La Secretaría de Salud amplió la jornada gratuita a 180 mil dosis e iniciará el 18 de diciembre de 2026 en los 18 municipios de Querétaro.",
      },
      affectedPublications: MULTI_CHANNEL_PUBS,
      affectedVersionsSummary: MULTI_CHANNEL_SUMMARY,
      policy: DEFAULT_UPDATE_MONITOR_POLICY,
    });

    expect(PropuestaCorreccionSchema.safeParse(proposal).success).toBe(true);
    expect(proposal.es_relevante).toBe(true);
    expect(proposal.estado_propuesta).toBe("propuesta");
    expect(proposal.relevance_score).toBeGreaterThanOrEqual(70);
    expect(["critico", "alto"]).toContain(proposal.impact_level);
    expect(proposal.diff.some((d) => d.campo === "cifras")).toBe(true);
    expect(proposal.diff.some((d) => d.campo === "fechas")).toBe(true);
    expect(proposal.publicaciones_afectadas).toHaveLength(3);
    expect(proposal.versiones_afectadas.publication_channels).toEqual([
      "instagram",
      "tiktok",
      "youtube",
    ]);
    expect(proposal.requiere_aprobacion_humana).toBe(true);
    expect(proposal.republicacion_automatica).toBe(false);
  });

  it("UPD-UNIT-02 (Escenario 2 - actualización irrelevante): cambio cosmético bajo umbral se marca descartada_irrelevante con motivo", () => {
    const proposal = analyzeEditorialUpdate({
      monitoredLifecycleStatus: "published",
      currentVersion: BASE_VERSION,
      originalSourceUrls: ["https://salud.queretaro.gob.mx/boletin-vacunacion"],
      incoming: {
        sourceName: "Portal Repetidor",
        sourceUrl: "https://repetidor.example/copia-boletin",
        consultedAt: FIXED_CONSULTED_AT,
        updateExcerpt:
          "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
        proposedTitle: BASE_VERSION.title,
        proposedSummary:
          "La Secretaría de Salud informó que iniciará el 15 de diciembre de 2026 una jornada gratuita con 100 mil dosis en 12 municipios de Querétaro.",
      },
      affectedPublications: MULTI_CHANNEL_PUBS,
      affectedVersionsSummary: MULTI_CHANNEL_SUMMARY,
      policy: DEFAULT_UPDATE_MONITOR_POLICY,
    });

    expect(proposal.es_relevante).toBe(false);
    expect(proposal.estado_propuesta).toBe("descartada_irrelevante");
    expect(proposal.impact_level).toBe("irrelevante");
    expect(proposal.update_kind).toBe("sin_cambio_relevante");
    expect(proposal.relevance_score).toBeLessThan(
      DEFAULT_UPDATE_MONITOR_POLICY.minRelevanceScore,
    );
    expect(proposal.motivo_descarte).toContain("relevancia insuficiente");
  });

  it("UPD-UNIT-03 (Escenario 3 - corrección de la propia fuente): fe de erratas del medio original se clasifica correccion_fuente con impacto crítico", () => {
    const proposal = analyzeEditorialUpdate({
      monitoredLifecycleStatus: "published",
      currentVersion: BASE_VERSION,
      originalSourceUrls: ["https://salud.queretaro.gob.mx/boletin-vacunacion"],
      incoming: {
        sourceName: "Secretaría de Salud Querétaro",
        sourceUrl: "https://salud.queretaro.gob.mx/fe-de-erratas-vacunacion",
        consultedAt: FIXED_CONSULTED_AT,
        updateExcerpt:
          "Fe de erratas: corregimos la cifra del boletín anterior; serán 140 mil dosis y la campaña inicia el 16 de diciembre de 2026.",
        proposedSummary:
          "Fe de erratas oficial: la Secretaría de Salud rectifica que la jornada contempla 140 mil dosis a partir del 16 de diciembre de 2026 en 12 municipios de Querétaro.",
      },
      affectedPublications: MULTI_CHANNEL_PUBS,
      affectedVersionsSummary: MULTI_CHANNEL_SUMMARY,
      policy: DEFAULT_UPDATE_MONITOR_POLICY,
    });

    expect(proposal.es_relevante).toBe(true);
    expect(proposal.update_kind).toBe("correccion_fuente");
    expect(proposal.evidencia.es_correccion_de_fuente_propia).toBe(true);
    expect(proposal.impact_level).toBe("critico");
    expect(proposal.estado_propuesta).toBe("propuesta");
    expect(proposal.accion_propuesta).toContain("Sin republicación automática");
  });

  it("UPD-SQL-01: migración 0019 cumple RLS US-006, bloquea auto-aplicación y service_role en aprobaciones", () => {
    const migrationSql = readFileSync(
      path.join(
        process.cwd(),
        "supabase",
        "migrations",
        "0019_editorial_updates_and_corrections.sql",
      ),
      "utf8",
    );
    const auditSql = readFileSync(
      path.join(process.cwd(), "supabase", "tests", "us014_updates_corrections_audit.sql"),
      "utf8",
    );
    const noComments = migrationSql.replace(/--.*$/gm, "");

    expect(noComments).toContain("ENABLE ROW LEVEL SECURITY");
    expect(noComments).not.toMatch(/\bFOR\s+ALL\b/i);
    expect(noComments).not.toMatch(/GRANT\s+[^\n]*\bTO\s+(anon|PUBLIC)\b/i);
    expect(noComments).not.toMatch(/GRANT\s+UPDATE[^\n]*\bpublications\b/i);
    expect(noComments).toContain("SET search_path = pg_catalog, public");
    expect(auditSql).toContain("UPD-01");
    expect(auditSql).toContain("UPD-06");
  });
});
