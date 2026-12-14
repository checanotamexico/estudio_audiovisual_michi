import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_VERIFICATION_POLICY,
  ReporteVerificacionSchema,
  VERIFICATION_ENGINE_VERSION,
  VERIFICATION_PROMPT_VERSION,
  buildSourceVerificationReport,
  classifyVerifiedText,
  shouldTriggerVerificationByThreshold,
  type SourceLinkChecker,
} from "@/lib/dossier/verification";

const FIXED_NOW = new Date("2026-12-14T19:00:00.000Z");

const alwaysValidLinkChecker: SourceLinkChecker = async () => ({
  valid: true,
  httpStatus: 200,
});

describe("US-012 Verificación de fuentes (3 escenarios, guardrails anti-alucinación y SQL 0016)", () => {
  it("VER-UNIT-01 (Escenario 1 - noticia verdadera): contrasta >= 2 fuentes independientes con enlaces válidos, fecha y hora_consulta sin afirmaciones huérfanas", async () => {
    const report = await buildSourceVerificationReport({
      newsTitle: "Banxico recorta tasa de interés en 25 puntos base el 14 de diciembre de 2026",
      newsSummary:
        "El Banco de México publicó su comunicado oficial reduciendo la tasa objetivo en 25 puntos base tras la reunión de política monetaria.",
      candidateSources: [
        {
          medio: "Banco de México",
          url: "https://www.banxico.org.mx/comunicados/politica-monetaria-2026-12-14",
          fechaPublicacion: "2026-12-14T14:00:00.000Z",
          extracto:
            "El 14 de diciembre de 2026, Banxico aprobó reducir la tasa de interés en 25 puntos base en comunicado oficial.",
          reliabilityTier: "high",
        },
        {
          medio: "El Economista MX",
          url: "https://eleconomista.com.mx/mercados/banxico-recorta-25-puntos-base",
          fechaPublicacion: "2026-12-14T14:25:00.000Z",
          extracto:
            "Banxico determinó el 14 de diciembre de 2026 un recorte de 25 puntos base en su tasa de referencia.",
          reliabilityTier: "standard",
        },
      ],
      linkChecker: alwaysValidLinkChecker,
      now: FIXED_NOW,
    });

    expect(ReporteVerificacionSchema.safeParse(report).success).toBe(true);
    expect(report.estado_verificacion).toBe("verificado");
    expect(report.fuentes_independientes_validas).toBe(2);
    expect(report.inconsistencias).toHaveLength(0);
    expect(report.fuentes_consultadas).toHaveLength(2);
    for (const src of report.fuentes_consultadas) {
      expect(src.link_valido).toBe(true);
      expect(src.hora_consulta).toBe(FIXED_NOW.toISOString());
      expect(src.fecha_publicacion).not.toBe("no_disponible");
    }
    expect(report.claims.length).toBeGreaterThanOrEqual(2);
    for (const claim of report.claims) {
      expect(claim.fuentes_urls.length).toBeGreaterThanOrEqual(1);
      expect(["hecho", "declaracion", "version", "opinion"]).toContain(
        claim.clasificacion,
      );
    }
  });

  it("VER-UNIT-02 (Escenario 2 - inconsistencia sembrada): detecta conflictos de cifra, fecha y atribución con severidad", async () => {
    const report = await buildSourceVerificationReport({
      newsTitle: "Secretaría de Hacienda reporta aumento del 12% en inversión pública el 10 de enero de 2027",
      newsSummary:
        "Reporte de cierre fiscal sobre recursos federales y fecha de aplicación.",
      candidateSources: [
        {
          medio: "Portal Oficial Hacienda",
          url: "https://www.gob.mx/shcp/comunicado-inversion-2027",
          fechaPublicacion: "2026-12-14T15:00:00.000Z",
          extracto:
            "La Secretaría de Hacienda confirmó el 10 de enero de 2027 un incremento de 12% en inversión de infraestructura.",
          reliabilityTier: "high",
        },
        {
          medio: "Diario Reforma Alterno",
          url: "https://diarioalterno.mx/economia/ajuste-inversion-2027",
          fechaPublicacion: "2026-12-14T16:10:00.000Z",
          extracto:
            "La Secretaría de Hacienda desmintió el aumento y reportó el 15 de marzo de 2027 una variación de 4% en el presupuesto.",
          reliabilityTier: "standard",
        },
      ],
      linkChecker: alwaysValidLinkChecker,
      now: FIXED_NOW,
    });

    expect(report.estado_verificacion).toBe("con_inconsistencias");
    expect(report.fuentes_independientes_validas).toBe(2);
    expect(report.inconsistencias.length).toBeGreaterThanOrEqual(3);

    const fields = new Set(report.inconsistencias.map((i) => i.campo));
    expect(fields.has("cifra")).toBe(true);
    expect(fields.has("fecha")).toBe(true);
    expect(fields.has("atribucion")).toBe(true);

    for (const inc of report.inconsistencias) {
      expect(inc.valores_en_conflicto.length).toBeGreaterThanOrEqual(2);
      expect(["alta", "media", "baja"]).toContain(inc.severidad);
      expect(inc.fuentes_urls.length).toBeGreaterThanOrEqual(2);
    }
    expect(report.inconsistencias.some((i) => i.severidad === "alta")).toBe(true);
  });

  it("VER-UNIT-03 (Escenario 3 - noticia sin fuentes o enlaces rotos / mismo dominio): marca verificacion_insuficiente sin inferir veracidad", async () => {
    // Caso A: cero fuentes candidatas
    const reportZero = await buildSourceVerificationReport({
      newsTitle: "Cadena anónima asegura cierre de carreteras en Querétaro",
      newsSummary: "Mensaje sin enlaces verificables ni respaldo documental.",
      candidateSources: [],
      linkChecker: alwaysValidLinkChecker,
      now: FIXED_NOW,
    });

    expect(reportZero.estado_verificacion).toBe("verificacion_insuficiente");
    expect(reportZero.fuentes_independientes_validas).toBe(0);
    expect(reportZero.claims).toHaveLength(0);
    expect(reportZero.motivo_insuficiencia).toContain("No se infiere veracidad");

    // Caso B: dos URLs pero del MISMO dominio (no son independientes) + una rota (HTTP 404)
    const linkCheckerWithBroken: SourceLinkChecker = async (url) =>
      url.includes("rota.example")
        ? { valid: false, httpStatus: 404 }
        : { valid: true, httpStatus: 200 };

    const reportDuplicateAndBroken = await buildSourceVerificationReport({
      newsTitle: "Nota reproducida únicamente en un mismo portal y un enlace caído",
      newsSummary: "Solo un medio publicó la nota y el segundo enlace devuelve 404.",
      candidateSources: [
        {
          medio: "Portal Único MX",
          url: "https://portalunico.mx/nota-1",
          extracto: "Portal Único MX reportó un cierre vial temporal en el centro.",
        },
        {
          medio: "Portal Único Móvil",
          url: "https://m.portalunico.mx/nota-1-copia",
          extracto: "Misma nota del mismo dominio portalunico.mx en versión móvil.",
        },
        {
          medio: "Blog Caído",
          url: "https://rota.example/noticia-inexistente",
          extracto: "Enlace que no resuelve en validación automática HTTP.",
        },
      ],
      linkChecker: linkCheckerWithBroken,
      now: FIXED_NOW,
    });

    expect(reportDuplicateAndBroken.estado_verificacion).toBe("verificacion_insuficiente");
    expect(reportDuplicateAndBroken.fuentes_independientes_validas).toBe(1);
    expect(
      reportDuplicateAndBroken.fuentes_consultadas.find((s) =>
        s.url.includes("rota.example"),
      )?.link_valido,
    ).toBe(false);
    // La única claim cita únicamente la URL válida, nunca la rota
    expect(reportDuplicateAndBroken.claims).toHaveLength(1);
    expect(reportDuplicateAndBroken.claims[0].estado).toBe("sin_confirmar");
    expect(reportDuplicateAndBroken.claims[0].fuentes_urls).toEqual([
      "https://portalunico.mx/nota-1",
    ]);
  });

  it("VER-UNIT-04 (guardrail anti-alucinación): ReporteVerificacionSchema rechaza URLs no consultadas, enlaces inválidos y afirmaciones huérfanas", () => {
    const hallucinatedUrl = ReporteVerificacionSchema.safeParse({
      prompt_version: VERIFICATION_PROMPT_VERSION,
      engine_version: VERIFICATION_ENGINE_VERSION,
      estado_verificacion: "verificado",
      minimo_fuentes_requeridas: 2,
      fuentes_independientes_validas: 2,
      fuentes_consultadas: [
        {
          medio: "Fuente A",
          dominio: "fuentea.mx",
          url: "https://fuentea.mx/a",
          fecha_publicacion: "2026-12-14T12:00:00.000Z",
          hora_consulta: FIXED_NOW.toISOString(),
          link_valido: true,
          http_status: 200,
          extracto: "Extracto A.",
        },
        {
          medio: "Fuente B",
          dominio: "fuenteb.mx",
          url: "https://fuenteb.mx/b",
          fecha_publicacion: "2026-12-14T12:00:00.000Z",
          hora_consulta: FIXED_NOW.toISOString(),
          link_valido: false,
          http_status: 404,
          extracto: "Extracto B roto.",
        },
      ],
      claims: [
        {
          claim_id: "c1",
          texto: "Afirmación citando URL inventada",
          clasificacion: "hecho",
          atribucion: "Fuente Inventada",
          estado: "corroborada",
          fuentes_urls: ["https://inventada.example/alucinacion"],
        },
      ],
      inconsistencias: [],
      resumen: "Reporte con URL inventada que debe ser rechazado.",
      motivo_insuficiencia: null,
      generado_en: FIXED_NOW.toISOString(),
    });
    expect(hallucinatedUrl.success).toBe(false);

    const orphanClaim = ReporteVerificacionSchema.safeParse({
      prompt_version: VERIFICATION_PROMPT_VERSION,
      engine_version: VERIFICATION_ENGINE_VERSION,
      estado_verificacion: "verificacion_insuficiente",
      minimo_fuentes_requeridas: 2,
      fuentes_independientes_validas: 0,
      fuentes_consultadas: [],
      claims: [
        {
          claim_id: "huerfana",
          texto: "Afirmación sin fuente vinculada",
          clasificacion: "hecho",
          atribucion: "Nadie",
          estado: "sin_confirmar",
          fuentes_urls: [],
        },
      ],
      inconsistencias: [],
      resumen: "Reporte con afirmación huérfana.",
      motivo_insuficiencia: "Sin fuentes.",
      generado_en: FIXED_NOW.toISOString(),
    });
    expect(orphanClaim.success).toBe(false);
  });

  it("VER-UNIT-05: clasifica hecho/declaración/versión/opinión y evalúa umbrales configurables", () => {
    expect(classifyVerifiedText("El Congreso aprobó la reforma fiscal.")).toBe("hecho");
    expect(classifyVerifiedText("La Secretaría afirmó que no habrá aumentos.")).toBe("declaracion");
    expect(classifyVerifiedText("Trascendió que presuntamente habría cambios.")).toBe("version");
    expect(classifyVerifiedText("Opinión: considero que debería revisarse el plan.")).toBe("opinion");

    expect(
      shouldTriggerVerificationByThreshold(
        { compositePriority: 72, socialImpactScore: 50 },
        DEFAULT_VERIFICATION_POLICY,
      ).triggered,
    ).toBe(true);
    expect(
      shouldTriggerVerificationByThreshold(
        { compositePriority: 50, socialImpactScore: 78 },
        DEFAULT_VERIFICATION_POLICY,
      ).triggered,
    ).toBe(true);
    expect(
      shouldTriggerVerificationByThreshold(
        { compositePriority: 48, socialImpactScore: 45 },
        DEFAULT_VERIFICATION_POLICY,
      ).triggered,
    ).toBe(false);
  });

  it("VER-SQL-01: migración 0016 cumple RLS US-006, append-only y nunca concede UPDATE sobre selection_gate/title/summary", () => {
    const migrationSql = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "0016_source_verification_reports.sql"),
      "utf8",
    );
    const auditSql = readFileSync(
      path.join(process.cwd(), "supabase", "tests", "us012_source_verification_audit.sql"),
      "utf8",
    );
    const noComments = migrationSql.replace(/--.*$/gm, "");

    expect(noComments).toContain("ENABLE ROW LEVEL SECURITY");
    expect(noComments).not.toMatch(/\bFOR\s+ALL\b/i);
    expect(noComments).not.toMatch(/GRANT\s+[^\n]*\bTO\s+(anon|PUBLIC)\b/i);
    expect(noComments).not.toMatch(
      /GRANT\s+UPDATE\s*\([^)]*(selection_gate|selection_approval_id|\btitle\b|\bsummary\b)/i,
    );
    expect(noComments).toContain("SET search_path = pg_catalog, public");
    expect(noComments).toContain("EXECUTE FUNCTION public.enforce_append_only()");
    expect(auditSql).toContain("VER-01");
    expect(auditSql).toContain("VER-06");
  });
});
