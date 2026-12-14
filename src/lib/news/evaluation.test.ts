import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EVALUATION_WEIGHTS,
  EVALUATION_DIMENSIONS,
  EVALUATION_PROMPT_VERSION,
  EVALUATION_RUBRIC,
  EVALUATION_RUBRIC_VERSION,
  EditorialEvaluationOutputSchema,
  EvaluationWeightsSchema,
  buildEditorialEvaluationPrompt,
  computeCompositePriority,
  enforceEvaluationGuardrails,
  evaluateNewsItemDeterministic,
  type EvaluableNewsInput,
  type EvaluationWeights,
} from "@/lib/news/evaluation";
import {
  BENCHMARK_REFERENCE_NOW,
  EDITORIAL_EVALUATION_BENCHMARK_SET,
  runEvaluationBenchmark,
} from "@/lib/news/evaluation-benchmark";
import { NOT_AVAILABLE_VALUE } from "@/lib/news/schema";

describe("US-011 Evaluación editorial (rúbrica 7D, guardrails y benchmark)", () => {
  it("EVA-UNIT-01: calcula 7 dimensiones (0–100), prioridad compuesta y justificación citando la fuente", () => {
    const input: EvaluableNewsInput = {
      title: "Activan contingencia ambiental Fase 1 y Doble Hoy No Circula hoy en CDMX y Edomex",
      summary:
        "La CAMe publicó alerta oficial por ozono con medidas urgentes de salud pública y transporte para millones de usuarios del Valle de México.",
      mediaOutlet: "Portal Oficial CAMe",
      authorName: "Comisión Ambiental de la Megalópolis",
      canonicalUrl: "https://came.gob.mx/alertas/fase-1",
      regionScope: "cdmx",
      regions: ["cdmx", "edomex", "mexico"],
      topicKey: "medio_ambiente",
      publishedSourceAt: "2026-12-14T16:00:00.000Z",
      consultedAt: "2026-12-14T17:00:00.000Z",
      sourceReliabilityTier: "high",
      sourceType: "official",
    };

    const result = evaluateNewsItemDeterministic(
      input,
      DEFAULT_EVALUATION_WEIGHTS,
      BENCHMARK_REFERENCE_NOW,
    );

    expect(EditorialEvaluationOutputSchema.safeParse(result).success).toBe(true);
    for (const dim of EVALUATION_DIMENSIONS) {
      expect(result.scores[dim]).toBeGreaterThanOrEqual(0);
      expect(result.scores[dim]).toBeLessThanOrEqual(100);
    }

    expect(result.compositePriority).toBe(
      computeCompositePriority(result.scores, DEFAULT_EVALUATION_WEIGHTS),
    );
    expect(result.priorityBand).toBe("critica");
    expect(result.claimNature).toBe("hecho");
    expect(result.reliabilityFlag).toBe("normal");
    expect(result.rationale).toContain("Portal Oficial CAMe");
    expect(result.citedSourceEvidence.some((e) => e.campo === "url_canonica")).toBe(true);
  });

  it("EVA-UNIT-02: valida suma de pesos = 1.00 y refleja cambios de pesos en prioridad compuesta", () => {
    const invalidSum = EvaluationWeightsSchema.safeParse({
      impacto_social: 0.5,
      relevancia_institucional: 0.5,
      urgencia: 0.2,
      actualidad: 0.1,
      consecuencias_mexico: 0.1,
      interes_publico: 0.1,
      confiabilidad: 0.1,
    });
    expect(invalidSum.success).toBe(false);

    const validUrgencyHeavy: EvaluationWeights = {
      impacto_social: 0.1,
      relevancia_institucional: 0.1,
      urgencia: 0.4,
      actualidad: 0.1,
      consecuencias_mexico: 0.1,
      interes_publico: 0.1,
      confiabilidad: 0.1,
    };
    expect(EvaluationWeightsSchema.safeParse(validUrgencyHeavy).success).toBe(true);

    const scores = {
      impacto_social: 50,
      relevancia_institucional: 50,
      urgencia: 95,
      actualidad: 50,
      consecuencias_mexico: 50,
      interes_publico: 50,
      confiabilidad: 50,
    };
    const baseComposite = computeCompositePriority(scores, DEFAULT_EVALUATION_WEIGHTS);
    const heavyComposite = computeCompositePriority(scores, validUrgencyHeavy);
    expect(heavyComposite).toBeGreaterThan(baseComposite);
  });

  it("EVA-UNIT-03: distingue explícitamente hecho, declaración, versión y opinión", () => {
    const baseMeta = {
      mediaOutlet: "Diario Nacional",
      authorName: "Redacción",
      canonicalUrl: "https://diarionacional.mx/nota-1",
      regionScope: "mexico" as const,
      regions: ["mexico" as const],
      topicKey: "politica" as const,
      publishedSourceAt: "2026-12-14T15:00:00.000Z",
      consultedAt: "2026-12-14T16:00:00.000Z",
      sourceReliabilityTier: "standard" as const,
    };

    const hecho = evaluateNewsItemDeterministic(
      {
        ...baseMeta,
        title: "El Senado aprobó el decreto de presupuesto federal para 2027",
        summary:
          "El pleno publicó la votación oficial con 82 votos a favor para el ejercicio presupuestal del próximo año en México.",
      },
      DEFAULT_EVALUATION_WEIGHTS,
      BENCHMARK_REFERENCE_NOW,
    );
    const declaracion = evaluateNewsItemDeterministic(
      {
        ...baseMeta,
        title: "El secretario de Economía afirmó que la inversión crecerá en 2027",
        summary:
          "En conferencia de prensa, el funcionario aseguró que el plan industrial generará empleos y pidió apoyo legislativo.",
      },
      DEFAULT_EVALUATION_WEIGHTS,
      BENCHMARK_REFERENCE_NOW,
    );
    const version = evaluateNewsItemDeterministic(
      {
        ...baseMeta,
        title: "Trascendió que presuntamente habría cambios en la dirección de movilidad",
        summary:
          "Según versiones extraoficiales de fuentes cercanas, sin confirmación oficial, se especula un relevo esta semana.",
      },
      DEFAULT_EVALUATION_WEIGHTS,
      BENCHMARK_REFERENCE_NOW,
    );
    const opinion = evaluateNewsItemDeterministic(
      {
        ...baseMeta,
        title: "Opinión: El transporte metropolitano debería replantear sus tarifas",
        summary:
          "Columna de análisis: a mi juicio es lamentable que no exista un plan integral y considero que se debe corregir.",
      },
      DEFAULT_EVALUATION_WEIGHTS,
      BENCHMARK_REFERENCE_NOW,
    );

    expect(hecho.claimNature).toBe("hecho");
    expect(declaracion.claimNature).toBe("declaracion");
    expect(version.claimNature).toBe("version");
    expect(opinion.claimNature).toBe("opinion");
    expect(declaracion.classifiedElements[0]?.atribucion).toContain("Diario Nacional");
  });

  it("EVA-UNIT-04 (prueba negativa): noticia sin datos suficientes se marca baja_confiabilidad con explicación y sin inventar datos", () => {
    const sparseInput: EvaluableNewsInput = {
      title: "Reportan incidente vial en el centro",
      summary: "Sin detalles.",
      mediaOutlet: NOT_AVAILABLE_VALUE,
      authorName: NOT_AVAILABLE_VALUE,
      canonicalUrl: null,
      regionScope: "queretaro",
      regions: ["queretaro"],
      topicKey: "general",
      publishedSourceAt: null,
      consultedAt: "2026-12-14T17:00:00.000Z",
      sourceReliabilityTier: "requires_corroboration",
    };

    const result = evaluateNewsItemDeterministic(
      sparseInput,
      DEFAULT_EVALUATION_WEIGHTS,
      BENCHMARK_REFERENCE_NOW,
    );

    expect(result.reliabilityFlag).toBe("baja_confiabilidad");
    expect(result.scores.confiabilidad).toBeLessThanOrEqual(32);
    expect(result.missingDataNotes.length).toBeGreaterThanOrEqual(3);
    expect(result.rationale).toContain("baja_confiabilidad");
    expect(result.rationale.toLowerCase()).toContain("url");
    // No inventa cifras ni fuentes inexistentes
    expect(result.rationale).not.toMatch(/\b(reuters|efe|ap news|secretaria de salud)\b/i);
  });

  it("EVA-UNIT-05: enforceEvaluationGuardrails impide que un LLM oculte baja_confiabilidad o altere la ponderación", () => {
    const sparseInput: EvaluableNewsInput = {
      title: "Mensaje sin verificar en redes",
      summary: "Pendiente.",
      mediaOutlet: "Foro Anónimo",
      authorName: NOT_AVAILABLE_VALUE,
      canonicalUrl: null,
      regionScope: "cdmx",
      regions: ["cdmx"],
      topicKey: "seguridad",
      publishedSourceAt: null,
      consultedAt: "2026-12-14T17:00:00.000Z",
      sourceReliabilityTier: "requires_corroboration",
    };

    const optimisticLlmOutput = EditorialEvaluationOutputSchema.parse({
      promptVersion: EVALUATION_PROMPT_VERSION,
      rubricVersion: EVALUATION_RUBRIC_VERSION,
      scores: {
        impacto_social: 80,
        relevancia_institucional: 70,
        urgencia: 85,
        actualidad: 90,
        consecuencias_mexico: 80,
        interes_publico: 75,
        confiabilidad: 95,
      },
      compositePriority: 99,
      priorityBand: "critica",
      reliabilityFlag: "normal",
      claimNature: "hecho",
      classifiedElements: [
        { tipo: "hecho", fragmento: "Mensaje sin verificar", atribucion: "Foro Anónimo" },
      ],
      rationale: "Evento muy importante con gran impacto ciudadano.",
      citedSourceEvidence: [{ campo: "titulo", valor: sparseInput.title }],
      missingDataNotes: [],
    });

    const guarded = enforceEvaluationGuardrails(
      optimisticLlmOutput,
      sparseInput,
      DEFAULT_EVALUATION_WEIGHTS,
    );

    expect(guarded.reliabilityFlag).toBe("baja_confiabilidad");
    expect(guarded.scores.confiabilidad).toBeLessThanOrEqual(22);
    expect(guarded.compositePriority).toBe(
      computeCompositePriority(guarded.scores, DEFAULT_EVALUATION_WEIGHTS),
    );
    expect(guarded.rationale).toContain("Foro Anónimo");
    expect(guarded.rationale).toContain("baja_confiabilidad");
  });

  it("EVA-UNIT-06: prompt versionado incluye rúbrica explícita de las 7 dimensiones", () => {
    const sample = EDITORIAL_EVALUATION_BENCHMARK_SET[0].input;
    const prompt = buildEditorialEvaluationPrompt(sample, DEFAULT_EVALUATION_WEIGHTS);

    expect(prompt).toContain(EVALUATION_PROMPT_VERSION);
    expect(prompt).toContain(EVALUATION_RUBRIC_VERSION);
    expect(EVALUATION_RUBRIC).toHaveLength(7);
    for (const dim of EVALUATION_DIMENSIONS) {
      expect(prompt).toContain(dim);
    }
    expect(prompt).toContain("baja_confiabilidad");
    expect(prompt).toContain("nunca aprueba");
  });

  it("EVA-BENCH-01: el set de prueba (12 noticias) alcanza concordancia >= 80% con juicio humano", () => {
    const report = runEvaluationBenchmark(DEFAULT_EVALUATION_WEIGHTS);

    expect(report.totalCases).toBe(12);
    expect(report.concordanceRate).toBeGreaterThanOrEqual(0.8);
    expect(report.bandConcordanceRate).toBeGreaterThanOrEqual(0.8);
    expect(report.claimNatureConcordanceRate).toBeGreaterThanOrEqual(0.8);
    expect(report.reliabilityGuardrailRate).toBe(1);
  });

  it("EVA-SQL-01: migración 0015 cumple RLS estricto US-006, append-only y no concede UPDATE en selection_gate", () => {
    const migrationSql = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "0015_editorial_evaluation.sql"),
      "utf8",
    );
    const auditSql = readFileSync(
      path.join(process.cwd(), "supabase", "tests", "us011_editorial_evaluation_audit.sql"),
      "utf8",
    );

    const migrationNoComments = migrationSql.replace(/--.*$/gm, "");
    expect(migrationNoComments).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migrationNoComments).not.toMatch(/\bFOR\s+ALL\b/i);
    expect(migrationNoComments).not.toMatch(/GRANT\s+[^\n]*\bTO\s+(anon|PUBLIC)\b/i);
    expect(migrationNoComments).not.toMatch(/GRANT\s+UPDATE\s*\([^)]*selection_gate/i);
    expect(migrationSql).toContain("SET search_path = pg_catalog, public");
    expect(migrationSql).toContain("EXECUTE FUNCTION public.enforce_append_only()");
    expect(auditSql).toContain("EVA-01");
    expect(auditSql).toContain("EVA-05");
  });
});
