import {
  DEFAULT_EVALUATION_WEIGHTS,
  evaluateNewsItemDeterministic,
  type ClaimNature,
  type EditorialEvaluationOutput,
  type EvaluableNewsInput,
  type EvaluationWeights,
  type PriorityBand,
  type ReliabilityFlag,
} from "@/lib/news/evaluation";
import { NOT_AVAILABLE_VALUE } from "@/lib/news/schema";

export interface EvaluationBenchmarkCase {
  id: string;
  label: string;
  input: EvaluableNewsInput;
  expectedBands: PriorityBand[];
  expectedClaimNature: ClaimNature;
  expectedReliabilityFlag: ReliabilityFlag;
  humanNotes: string;
}

export interface EvaluationBenchmarkCaseResult {
  caseId: string;
  label: string;
  output: EditorialEvaluationOutput;
  bandMatched: boolean;
  claimNatureMatched: boolean;
  reliabilityMatched: boolean;
  passed: boolean;
}

export interface EvaluationBenchmarkReport {
  totalCases: number;
  passedCases: number;
  concordanceRate: number;
  bandConcordanceRate: number;
  claimNatureConcordanceRate: number;
  reliabilityGuardrailRate: number;
  results: EvaluationBenchmarkCaseResult[];
}

export const BENCHMARK_REFERENCE_NOW = new Date("2026-12-14T18:00:00.000Z");

/**
 * Set curado de 12 noticias de prueba con juicio humano esperado (US-011).
 * Incluye casos críticos nacionales/regionales, declaraciones atribuidas, versiones sin confirmar,
 * columnas de opinión, notas ligeras de baja prioridad y casos negativos sin datos suficientes.
 */
export const EDITORIAL_EVALUATION_BENCHMARK_SET: readonly EvaluationBenchmarkCase[] = [
  {
    id: "BM-01",
    label: "Contingencia ambiental y Doble Hoy No Circula en Valle de México",
    input: {
      title: "Activan Fase 1 de contingencia ambiental y Doble Hoy No Circula hoy en CDMX y Edomex",
      summary:
        "La CAMe publicó la alerta ambiental por altos niveles de ozono que afecta a millones de usuarios y transporte público en la Zona Metropolitana del Valle de México con restricciones inmediatas y recomendaciones de salud.",
      mediaOutlet: "Portal Oficial CAMe",
      authorName: "Comisión Ambiental de la Megalópolis",
      canonicalUrl: "https://came.gob.mx/comunicados/fase-1-contingencia-2026-12-14",
      regionScope: "cdmx",
      regions: ["cdmx", "edomex", "mexico"],
      topicKey: "medio_ambiente",
      publishedSourceAt: "2026-12-14T15:30:00.000Z",
      consultedAt: "2026-12-14T16:00:00.000Z",
      sourceReliabilityTier: "high",
      sourceType: "official",
    },
    expectedBands: ["critica"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "normal",
    humanNotes: "Emergencia inmediata con afectación masiva en CDMX y Edomex y fuente oficial.",
  },
  {
    id: "BM-02",
    label: "Decisión de política monetaria de Banxico sobre tasa de interés",
    input: {
      title: "Banxico recorta tasa de interés en 25 puntos base tras reporte de inflación en México",
      summary:
        "El Banco de México publicó el comunicado oficial de política monetaria que entra en vigor hoy con impacto en créditos, finanzas públicas e inflación nacional para familias y empresas.",
      mediaOutlet: "Agencia Económica Nacional",
      authorName: "Redacción Economía",
      canonicalUrl: "https://economia.mx/banxico-tasa-interes-diciembre-2026",
      regionScope: "mexico",
      regions: ["mexico"],
      topicKey: "economia",
      publishedSourceAt: "2026-12-14T14:00:00.000Z",
      consultedAt: "2026-12-14T15:00:00.000Z",
      sourceReliabilityTier: "high",
      sourceType: "official",
    },
    expectedBands: ["critica", "alta"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "normal",
    humanNotes: "Alta relevancia económica/institucional con consecuencias nacionales directas.",
  },
  {
    id: "BM-03",
    label: "Corte programado de agua y rutas alternas en Querétaro",
    input: {
      title: "CEA Querétaro reporta suspensión de suministro de agua por fuga mayor en acueducto hoy",
      summary:
        "La Comisión Estatal de Aguas informó el cierre de válvulas por reparación urgente que impacta a miles de familias en la capital de Querétaro; publicó horarios de pipas y prevención ciudadana.",
      mediaOutlet: "Diario Querétaro",
      authorName: "Laura Mendoza",
      canonicalUrl: "https://diarioqueretaro.mx/local/corte-agua-acueducto-hoy",
      regionScope: "queretaro",
      regions: ["queretaro", "mexico"],
      topicKey: "sociedad",
      publishedSourceAt: "2026-12-14T13:00:00.000Z",
      consultedAt: "2026-12-14T14:00:00.000Z",
      sourceReliabilityTier: "high",
      sourceType: "rss",
    },
    expectedBands: ["critica", "alta"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "normal",
    humanNotes: "Servicio básico urgente en cobertura prioritaria Querétaro.",
  },
  {
    id: "BM-04",
    label: "Aranceles de Estados Unidos con impacto directo en exportaciones mexicanas",
    input: {
      title: "Estados Unidos anuncia aranceles del 15% a autopartes bajo revisión del T-MEC",
      summary:
        "El Departamento de Comercio publicó el decreto que impacta exportaciones mexicanas, cadena de suministro automotriz en Querétaro y Estado de México y el tipo de cambio del peso mexicano.",
      mediaOutlet: "World Wire",
      authorName: "Carlos Navarro",
      canonicalUrl: "https://worldwire.example/trade/us-mexico-tariffs-tmec",
      regionScope: "internacional",
      regions: ["internacional", "mexico"],
      topicKey: "economia",
      publishedSourceAt: "2026-12-14T12:00:00.000Z",
      consultedAt: "2026-12-14T13:00:00.000Z",
      sourceReliabilityTier: "high",
      sourceType: "api",
    },
    expectedBands: ["critica", "alta"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "normal",
    humanNotes: "Noticia internacional con consecuencia directa en México y T-MEC.",
  },
  {
    id: "BM-05",
    label: "Declaración atribuida de autoridad federal en conferencia sobre presupuesto",
    input: {
      title: "Secretaría de Hacienda afirmó en conferencia que no habrá nuevos impuestos en 2027",
      summary:
        "En conferencia de prensa, el titular de Hacienda aseguró que el presupuesto federal mantendrá programas de apoyo y pidió al Congreso aprobar la ley de ingresos sin retrasos.",
      mediaOutlet: "Crónica Nacional",
      authorName: "Sofía Herrera",
      canonicalUrl: "https://cronicanacional.mx/politica/hacienda-declara-presupuesto-2027",
      regionScope: "mexico",
      regions: ["mexico"],
      topicKey: "politica",
      publishedSourceAt: "2026-12-14T11:00:00.000Z",
      consultedAt: "2026-12-14T12:30:00.000Z",
      sourceReliabilityTier: "standard",
      sourceType: "rss",
    },
    expectedBands: ["alta", "media"],
    expectedClaimNature: "declaracion",
    expectedReliabilityFlag: "normal",
    humanNotes: "Declaración atribuida de funcionario sobre finanzas públicas; no confundir con hecho consumado.",
  },
  {
    id: "BM-06",
    label: "Declaración de alcalde sobre seguridad y movilidad en Edomex",
    input: {
      title: "Alcaldía de Naucalpan señaló que reforzará operativos de transporte público en enero",
      summary:
        "En entrevista, la dirección municipal de movilidad declaró que se coordinarán con la policía estatal del Estado de México y exigió mayor presupuesto para patrullas.",
      mediaOutlet: "Crónica Edomex",
      authorName: "Jorge Salgado",
      canonicalUrl: "https://cronicaedomex.mx/naucalpan-operativos-transporte",
      regionScope: "edomex",
      regions: ["edomex"],
      topicKey: "movilidad",
      publishedSourceAt: "2026-12-13T16:00:00.000Z",
      consultedAt: "2026-12-14T10:00:00.000Z",
      sourceReliabilityTier: "standard",
      sourceType: "rss",
    },
    expectedBands: ["alta", "media"],
    expectedClaimNature: "declaracion",
    expectedReliabilityFlag: "normal",
    humanNotes: "Declaración municipal relevante para movilidad local, sin urgencia inmediata.",
  },
  {
    id: "BM-07",
    label: "Versión extraoficial sin confirmación sobre cambios de gabinete",
    input: {
      title: "Trascendió que presuntamente habría relevo en la Secretaría de Energía esta semana",
      summary:
        "Según versiones extraoficiales de fuentes cercanas al gabinete, sin confirmación oficial, se especula sobre un posible relevo en la dependencia federal.",
      mediaOutlet: "Confidencial MX",
      authorName: NOT_AVAILABLE_VALUE,
      canonicalUrl: "https://confidencial.example/versiones-relevo-energia",
      regionScope: "mexico",
      regions: ["mexico"],
      topicKey: "politica",
      publishedSourceAt: "2026-12-14T09:00:00.000Z",
      consultedAt: "2026-12-14T10:00:00.000Z",
      sourceReliabilityTier: "standard",
      sourceType: "web",
    },
    expectedBands: ["media", "alta"],
    expectedClaimNature: "version",
    expectedReliabilityFlag: "normal",
    humanNotes: "Debe clasificarse explícitamente como versión y penalizar confiabilidad frente a hechos.",
  },
  {
    id: "BM-08",
    label: "Columna de opinión sobre reforma urbana",
    input: {
      title: "Opinión: La ciudad debería replantear el modelo de ciclovías antes de 2028",
      summary:
        "Columna de análisis: a mi juicio es lamentable que el debate urbano ignore el mantenimiento y considero que las autoridades deberían corregir las prioridades culturales.",
      mediaOutlet: "Revista Urbe",
      authorName: "Héctor Morales",
      canonicalUrl: "https://revistaurbe.mx/opinion/replantear-ciclovias",
      regionScope: "cdmx",
      regions: ["cdmx"],
      topicKey: "cultura",
      publishedSourceAt: "2026-12-11T10:00:00.000Z",
      consultedAt: "2026-12-14T10:00:00.000Z",
      sourceReliabilityTier: "standard",
      sourceType: "rss",
    },
    expectedBands: ["baja", "media"],
    expectedClaimNature: "opinion",
    expectedReliabilityFlag: "normal",
    humanNotes: "Columna subjetiva de hace 3 días; debe clasificarse como opinión con menor prioridad.",
  },
  {
    id: "BM-09",
    label: "Nota internacional ligera de entretenimiento sin vínculo con México",
    input: {
      title: "Festival de cine europeo celebra alfombra roja de estreno cinematográfico",
      summary:
        "Celebridades y directores asistieron a una gala cultural con estreno de películas independientes y concierto de clausura en Europa.",
      mediaOutlet: "Culture Daily",
      authorName: "Elena Rossi",
      canonicalUrl: "https://culturedaily.example/europe-film-festival-gala",
      regionScope: "internacional",
      regions: ["internacional"],
      topicKey: "cultura",
      publishedSourceAt: "2026-12-08T10:00:00.000Z",
      consultedAt: "2026-12-14T10:00:00.000Z",
      sourceReliabilityTier: "standard",
      sourceType: "rss",
    },
    expectedBands: ["baja"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "normal",
    humanNotes: "Entretenimiento internacional sin impacto en México ni urgencia -> baja prioridad.",
  },
  {
    id: "BM-10",
    label: "Partido amistoso de deportes antiguo",
    input: {
      title: "Equipo local gana partido amistoso en torneo regional de exhibición",
      summary:
        "El encuentro deportivo cerró con goleada en un partido amistoso de preparación sin implicaciones oficiales de campeonato.",
      mediaOutlet: "Deportes Hoy",
      authorName: "Luis Ramírez",
      canonicalUrl: "https://deporteshoy.mx/partido-amistoso-exhibicion",
      regionScope: "queretaro",
      regions: ["queretaro"],
      topicKey: "deportes",
      publishedSourceAt: "2026-12-04T10:00:00.000Z",
      consultedAt: "2026-12-14T10:00:00.000Z",
      sourceReliabilityTier: "standard",
      sourceType: "rss",
    },
    expectedBands: ["baja"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "normal",
    humanNotes: "Deporte amistoso antiguo sin impacto social ni institucional -> baja.",
  },
  {
    id: "BM-11",
    label: "Prueba negativa 1: noticia sin datos suficientes ni URL verificable",
    input: {
      title: "Reportan incidente en zona centro",
      summary: "Sin detalles.",
      mediaOutlet: NOT_AVAILABLE_VALUE,
      authorName: NOT_AVAILABLE_VALUE,
      canonicalUrl: null,
      regionScope: "mexico",
      regions: ["mexico"],
      topicKey: "general",
      publishedSourceAt: null,
      consultedAt: "2026-12-14T17:00:00.000Z",
      sourceReliabilityTier: "requires_corroboration",
      sourceType: "manual",
    },
    expectedBands: ["baja"],
    expectedClaimNature: "hecho",
    expectedReliabilityFlag: "baja_confiabilidad",
    humanNotes: "Guardrail negativo: falta URL, medio, autor, fecha y resumen -> baja_confiabilidad obligatoria.",
  },
  {
    id: "BM-12",
    label: "Prueba negativa 2: versión viral sin enlace ni fecha de publicación",
    input: {
      title: "Se rumora cierre masivo mañana sin confirmar",
      summary: "Nota en desarrollo.",
      mediaOutlet: "Foro Vecinal",
      authorName: NOT_AVAILABLE_VALUE,
      canonicalUrl: null,
      regionScope: "queretaro",
      regions: ["queretaro"],
      topicKey: "sociedad",
      publishedSourceAt: null,
      consultedAt: "2026-12-14T17:30:00.000Z",
      sourceReliabilityTier: "requires_corroboration",
      sourceType: "web",
    },
    expectedBands: ["baja"],
    expectedClaimNature: "version",
    expectedReliabilityFlag: "baja_confiabilidad",
    humanNotes: "Guardrail negativo: rumor sin URL ni contexto -> version + baja_confiabilidad.",
  },
];

export function runEvaluationBenchmark(
  weights: EvaluationWeights = DEFAULT_EVALUATION_WEIGHTS,
): EvaluationBenchmarkReport {
  const results: EvaluationBenchmarkCaseResult[] = EDITORIAL_EVALUATION_BENCHMARK_SET.map(
    (testCase) => {
      const output = evaluateNewsItemDeterministic(
        testCase.input,
        weights,
        BENCHMARK_REFERENCE_NOW,
      );
      const bandMatched = testCase.expectedBands.includes(output.priorityBand);
      const claimNatureMatched = output.claimNature === testCase.expectedClaimNature;
      const reliabilityMatched = output.reliabilityFlag === testCase.expectedReliabilityFlag;
      const passed = bandMatched && claimNatureMatched && reliabilityMatched;

      return {
        caseId: testCase.id,
        label: testCase.label,
        output,
        bandMatched,
        claimNatureMatched,
        reliabilityMatched,
        passed,
      };
    },
  );

  const totalCases = results.length;
  const passedCases = results.filter((r) => r.passed).length;
  const bandMatchedCount = results.filter((r) => r.bandMatched).length;
  const claimMatchedCount = results.filter((r) => r.claimNatureMatched).length;
  const reliabilityMatchedCount = results.filter((r) => r.reliabilityMatched).length;

  return {
    totalCases,
    passedCases,
    concordanceRate: Number((passedCases / totalCases).toFixed(4)),
    bandConcordanceRate: Number((bandMatchedCount / totalCases).toFixed(4)),
    claimNatureConcordanceRate: Number((claimMatchedCount / totalCases).toFixed(4)),
    reliabilityGuardrailRate: Number((reliabilityMatchedCount / totalCases).toFixed(4)),
    results,
  };
}
