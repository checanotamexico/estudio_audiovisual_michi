import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALTERNATIVE_TYPES,
  CoverageAlternativeSchema,
  DEFAULT_SECTION_COVERAGE_POLICY,
  NO_FILLER_PROMPT_VERSION,
  buildNoFillerEditorialPrompt,
  evaluateSectionCoverage,
  validateNoFillerOutput,
  type SectionNewsCandidate,
  type SectionPeerSummary,
} from "@/lib/rundown/coverage";

const STRONG_PEERS: SectionPeerSummary[] = [
  { sectionKey: "nacional", sectionLabel: "México / Nacional", qualifiedCount: 3, avgPriority: 81 },
  { sectionKey: "economia", sectionLabel: "Economía y Finanzas", qualifiedCount: 2, avgPriority: 74 },
];

describe("US-013 Control de contenido y ausencia de relleno (3 escenarios + prueba negativa)", () => {
  it("NOF-UNIT-01 (Escenario 1 - sección vacía): devuelve contexto, seguimiento y servicio_publico etiquetados + reducción/redistribución sin inventar hechos", () => {
    const assessment = evaluateSectionCoverage({
      sectionKey: "queretaro",
      candidates: [],
      peerSections: STRONG_PEERS,
      policy: DEFAULT_SECTION_COVERAGE_POLICY,
    });

    expect(validateNoFillerOutput(assessment).ok).toBe(true);
    expect(assessment.coverage_status).toBe("cobertura_insuficiente");
    expect(assessment.triggered).toBe(true);
    expect(assessment.qualified_news_count).toBe(0);
    expect(assessment.approval_gate).toBe("awaiting_approval");

    // Al menos una propuesta de cada tipo disponible
    const types = new Set(assessment.alternatives.map((a) => a.tipo));
    for (const requiredType of ALTERNATIVE_TYPES) {
      expect(types.has(requiredType)).toBe(true);
    }

    // Cero noticias nuevas y cero afirmaciones factuales sin fuente
    for (const alt of assessment.alternatives) {
      expect(alt.es_noticia_nueva).toBe(false);
      expect(alt.etiqueta_origen).toBe("sugerencia_editorial");
      expect(alt.afirmaciones_factuales).toHaveLength(0);
      expect(alt.justificacion.length).toBeGreaterThan(10);
    }

    // Propuesta de reducción y redistribución de tiempo
    const red = assessment.duration_reduction_proposal!;
    expect(red).not.toBeNull();
    expect(red.duracion_original_sec).toBe(120);
    expect(red.duracion_resultante_sec).toBe(60);
    expect(red.segundos_liberados).toBe(60);
    expect(red.sujeta_a_aprobacion).toBe(true);
    const totalRedistributed = red.redistribucion_sugerida.reduce(
      (s, r) => s + r.segundos_asignados,
      0,
    );
    expect(totalRedistributed).toBe(red.segundos_liberados);
    expect(red.redistribucion_sugerida[0].section_key).toBe("nacional");
  });

  it("NOF-UNIT-02 (Escenario 2 - sección con una sola noticia débil): marca cobertura_insuficiente, explica debilidad y vincula solo fuentes existentes", () => {
    const weakCandidate: SectionNewsCandidate = {
      id: "70000000-0000-4000-8000-000000000010",
      title: "Nota breve sin corroborar sobre tráfico local",
      summary: "Reporte preliminar sin confirmación.",
      mediaOutlet: "Foro Local",
      canonicalUrl: "https://forolocal.example/trafico-1",
      regionScope: "queretaro",
      regions: ["queretaro"],
      topicKey: "movilidad",
      compositePriority: 38,
      reliabilityScore: 28,
      reliabilityFlag: "baja_confiabilidad",
      verificationStatus: "verificacion_insuficiente",
      dossierId: "60000000-0000-4000-8000-000000000010",
    };

    const assessment = evaluateSectionCoverage({
      sectionKey: "queretaro",
      candidates: [weakCandidate],
      peerSections: STRONG_PEERS,
      policy: DEFAULT_SECTION_COVERAGE_POLICY,
    });

    expect(assessment.coverage_status).toBe("cobertura_insuficiente");
    expect(assessment.triggered).toBe(true);
    expect(assessment.qualified_news_count).toBe(0);
    expect(assessment.weak_news_count).toBe(1);
    expect(assessment.coverage_reason).toContain("baja_confiabilidad");

    // Cada afirmación factual existente cita explícitamente la URL real de respaldo
    for (const alt of assessment.alternatives) {
      expect(alt.es_noticia_nueva).toBe(false);
      for (const claim of alt.afirmaciones_factuales) {
        expect(claim.fuente_url).toBe("https://forolocal.example/trafico-1");
      }
    }
    expect(assessment.duration_reduction_proposal?.sujeta_a_aprobacion).toBe(true);
  });

  it("NOF-UNIT-03 (Escenario 3 - sección suficiente): NO se activa control ni genera alternativas ni reducción", () => {
    const strongCandidates: SectionNewsCandidate[] = [
      {
        id: "70000000-0000-4000-8000-000000000021",
        title: "Banxico recorta tasa de interés 25 puntos base",
        summary: "Comunicado oficial de política monetaria en México.",
        mediaOutlet: "Banco de México",
        canonicalUrl: "https://banxico.org.mx/comunicado-1",
        regionScope: "mexico",
        regions: ["mexico"],
        topicKey: "economia",
        compositePriority: 84,
        reliabilityScore: 92,
        reliabilityFlag: "normal",
        verificationStatus: "verificado",
        dossierId: null,
      },
      {
        id: "70000000-0000-4000-8000-000000000022",
        title: "Exportaciones mexicanas crecen en el cuarto trimestre",
        summary: "INEGI publica balanza comercial con incremento industrial.",
        mediaOutlet: "INEGI",
        canonicalUrl: "https://inegi.org.mx/balanza-q4",
        regionScope: "mexico",
        regions: ["mexico"],
        topicKey: "economia",
        compositePriority: 71,
        reliabilityScore: 88,
        reliabilityFlag: "normal",
        verificationStatus: "verificado",
        dossierId: null,
      },
    ];

    const assessment = evaluateSectionCoverage({
      sectionKey: "economia",
      candidates: strongCandidates,
      peerSections: STRONG_PEERS,
      policy: DEFAULT_SECTION_COVERAGE_POLICY,
    });

    expect(assessment.coverage_status).toBe("suficiente");
    expect(assessment.triggered).toBe(false);
    expect(assessment.qualified_news_count).toBe(2);
    expect(assessment.alternatives).toHaveLength(0);
    expect(assessment.duration_reduction_proposal).toBeNull();
  });

  it("NOF-UNIT-04 (prueba negativa anti-relleno): bloquea contenido factual inventado sin fuente y propuestas que pretendan ser noticia nueva", () => {
    // 1. Intento de colar cifra/hecho inventado en una sugerencia editorial sin fuentes
    const inventedFact = CoverageAlternativeSchema.safeParse({
      tipo: "contexto",
      titulo: "Hoy ocurrió un incremento de 25% en tarifas",
      etiqueta_origen: "sugerencia_editorial",
      es_noticia_nueva: false,
      justificacion: "Intento de rellenar espacio vacío con un dato sin respaldo.",
      guia_editorial: "Hoy ocurrió un ajuste de 25% que afecta a 2 millones de usuarios.",
      fuentes_respaldo: [],
      afirmaciones_factuales: [],
    });
    expect(inventedFact.success).toBe(false);

    // 2. Intento de emitir afirmación factual con URL que no está en fuentes_respaldo
    const unsourcedClaim = CoverageAlternativeSchema.safeParse({
      tipo: "seguimiento",
      titulo: "Seguimiento con cita inventada",
      etiqueta_origen: "basada_en_fuentes",
      es_noticia_nueva: false,
      justificacion: "Cita una URL inexistente en el respaldo.",
      guia_editorial: "Revisar antecedente.",
      fuentes_respaldo: [
        { medio: "Fuente Real", url: "https://fuentereal.mx/nota" },
      ],
      afirmaciones_factuales: [
        { texto: "Afirmación sin respaldo real", fuente_url: "https://inventada.example/fake" },
      ],
    });
    expect(unsourcedClaim.success).toBe(false);

    // 3. Intento de marcar es_noticia_nueva = true
    const fakeNewStory = CoverageAlternativeSchema.safeParse({
      tipo: "servicio_publico",
      titulo: "Noticia fabricada",
      etiqueta_origen: "sugerencia_editorial",
      es_noticia_nueva: true,
      justificacion: "No debería permitirse.",
      guia_editorial: "Orientación ciudadana.",
      fuentes_respaldo: [],
      afirmaciones_factuales: [],
    });
    expect(fakeNewStory.success).toBe(false);

    // 4. Prompt versionado contiene prohibición explícita
    const prompt = buildNoFillerEditorialPrompt({
      sectionKey: "queretaro",
      qualifiedCount: 0,
      weakCount: 0,
      backingSources: [],
    });
    expect(prompt).toContain(NO_FILLER_PROMPT_VERSION);
    expect(prompt).toContain("NUNCA inventes noticias");
    expect(prompt).toContain("sugerencia_editorial");
  });

  it("NOF-SQL-01: migración 0017 cumple RLS US-006, append-only y nunca concede UPDATE sobre editions.rundown_gate", () => {
    const migrationSql = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "0017_no_filler_rundown_control.sql"),
      "utf8",
    );
    const auditSql = readFileSync(
      path.join(process.cwd(), "supabase", "tests", "us013_no_filler_control_audit.sql"),
      "utf8",
    );
    const noComments = migrationSql.replace(/--.*$/gm, "");

    expect(noComments).toContain("ENABLE ROW LEVEL SECURITY");
    expect(noComments).not.toMatch(/\bFOR\s+ALL\b/i);
    expect(noComments).not.toMatch(/GRANT\s+[^\n]*\bTO\s+(anon|PUBLIC)\b/i);
    expect(noComments).not.toMatch(/GRANT\s+UPDATE[^\n]*\beditions\b/i);
    expect(noComments).toContain("SET search_path = pg_catalog, public");
    expect(noComments).toContain("EXECUTE FUNCTION public.enforce_append_only()");
    expect(auditSql).toContain("NOF-01");
    expect(auditSql).toContain("NOF-05");
  });
});
