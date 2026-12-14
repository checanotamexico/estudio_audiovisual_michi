# US-011 — Evaluación editorial (7 dimensiones, pesos versionados y guardrails)

- **Historia:** US-011 — Evaluación editorial (Fase 2: Redacción digital semiautomatizada)
- **Módulo:** Centro de noticias / Evaluación (`/admin/noticias`)
- **Referencias PRD:** FR-08, FR-21, FR-29
- **Rama:** `feature/us-011-editorial-evaluation`
- **Versión de rúbrica / prompt:** `rubric-7d-v1.0.0` / `us011-eval-v1.0.0`

---

## 1. Principios rectores y límites de alcance

1. **La IA evalúa y ordena; el humano decide:** la evaluación editorial **nunca** cambia `news_items.selection_gate` ni `selection_approval_id` a `"approved"`. La autorización sigue gobernada exclusivamente por US-008 (`editorial_approvals`).
2. **Distinción explícita de naturaleza informativa:** cada noticia y sus elementos extraídos se clasifican como `hecho`, `declaracion`, `version` u `opinion`, conservando atribución explícita.
3. **Cero invención de datos (guardrails):** cuando faltan URL canónica, medio identificable, contexto suficiente en el resumen o metadatos críticos, el evaluador marca `reliability_flag = 'baja_confiabilidad'`, topa `confiabilidad <= 32` (o `<= 22` si faltan URL y resumen), documenta `missing_data_notes` y cita únicamente información presente en la fuente.
4. **Fuera de alcance en US-011:** verificación con fuentes independientes (US-012) y decisión humana de selección/aprobación (US-008).

---

## 2. Rúbrica explícita de 7 dimensiones (`rubric-7d-v1.0.0`)

Cada noticia recibe una puntuación `0–100` por dimensión y una prioridad compuesta ponderada (`0–100`):

$$\text{prioridad\_compuesta} = \sum_{d=1}^{7} \text{puntaje}_d \times \text{peso}_d$$

| Dimensión | Clave | Peso v1 | 0–25 | 26–50 | 51–75 | 76–100 |
| --- | --- | ---: | --- | --- | --- | --- |
| Impacto social | `impacto_social` | 18% | Nicho / anécdota | Sector acotado | Comunidad amplia / transporte / precios | Salud, agua, energía, seguridad o canasta básica |
| Relevancia política / económica / institucional | `relevancia_institucional` | 16% | Sin impacto institucional | Agenda rutinaria | Gobiernos estatales/municipales o indicadores | Reformas, Banxico, presupuesto, tratados o crisis |
| Urgencia | `urgencia` | 14% | Atemporal | Relevante en la semana | Cobertura el mismo día / cierre / plazo | Emergencia activa, contingencia o alerta oficial |
| Actualidad | `actualidad` | 12% | > 7 días o sin fecha | 3–7 días | 24–72 horas | Últimas 24 horas o en desarrollo |
| Consecuencias para México | `consecuencias_mexico` | 14% | Sin vínculo con México | Impacto indirecto | Comercio, remesas o una entidad | Impacto directo nacional o en Qro / CDMX / Edomex |
| Interés público | `interes_publico` | 14% | Entretenimiento / curiosidad | Interés temático moderado | Útil para decisiones ciudadanas | Rendición de cuentas, prevención o derechos |
| Confiabilidad | `confiabilidad` | 12% | Datos insuficientes (`baja_confiabilidad`) | Requiere corroboración / versión extraoficial | Fuente estándar con URL y fecha | Fuente oficial / alta confiabilidad con metadatos completos |

**Bandas de prioridad compuesta:**
- `critica`: `>= 75`
- `alta`: `60 – 74.99`
- `media`: `42 – 59.99`
- `baja`: `< 42`

---

## 3. Modelo de datos incremental (`0015_editorial_evaluation.sql`)

Migración incremental sin alterar `0001`–`0014`:

1. **`public.editorial_evaluation_weight_configs`**
   - Versiones inmutables de los 7 pesos (`version_number` único, `is_active` con índice único parcial `uq_eval_weight_configs_single_active`, `CHECK` que garantiza presencia de las 7 claves en `[0,1]` y suma `1.00 ± 0.005`, `change_reason` obligatorio).
   - Semilla inicial `v1` activa.
   - Trigger `trg_eval_weight_configs_guard`: bloquea `DELETE`, bloquea escritura de `service_role`, impide modificar pesos históricos (solo permite alternar `is_active` al crear una nueva versión) y exige administrador humano activo (`created_by = current_admin_profile_id()`).
2. **`public.news_editorial_evaluations`**
   - Historial **append-only** por noticia (`(news_item_id, evaluation_version)` único, `parent_evaluation_id`, `news_content_sha256`, `weight_config_id`, `weight_config_version`, `prompt_version`, `rubric_version`, `scores` con `CHECK` 7D `0..100`, `composite_priority`, `priority_band`, `reliability_flag`, `claim_nature`, `classified_elements`, `rationale`, `cited_source_evidence`, `missing_data_notes`, `provider_config_id`, `provider_code`, `model_name`, `cost_usd`, `evaluated_by_admin_id`, `evaluated_by_job_id`).
   - Triggers: `enforce_append_only()` (bloquea `UPDATE`/`DELETE`) y `guard_news_editorial_evaluations_insert()` (valida linaje de versión y evita suplantación de identidad admin desde `service_role`).
3. **Columnas aditivas en `public.news_items`**
   - Reutiliza `evaluation_scores`, `ai_priority` y `ai_rationale` (de `0005`) y añade `latest_evaluation_id`, `reliability_flag`, `claim_nature` + índice `idx_news_items_priority_sort`.
   - `GRANT UPDATE` acotado exclusivamente a `(latest_evaluation_id, reliability_flag, claim_nature)` — **nunca** `selection_gate` ni `selection_approval_id`.

### Seguridad y RLS (compatibilidad US-006)
- `ENABLE ROW LEVEL SECURITY` en ambas tablas nuevas (**38/38 tablas** en `public` con RLS).
- Cero políticas `FOR ALL`, cero políticas `DELETE`, cero privilegios a `anon` ni `PUBLIC` (**39/39 SELECT `anon` denegados con `42501`**).
- Todas las funciones trigger fijan `SET search_path = pg_catalog, public` y revocan `EXECUTE` a `PUBLIC`, `anon`, `authenticated` y `service_role`.
- Cero uso de `createSupabaseAdminClient` o `SUPABASE_SERVICE_ROLE_KEY` en rutas, servicios y componentes de US-011.

---

## 4. Arquitectura de aplicación y endpoints

- **Dominio y rúbrica (client-safe):** `src/lib/news/evaluation.ts`
  - Esquemas Zod (`EvaluationScoresSchema`, `EvaluationWeightsSchema`, `EditorialEvaluationOutputSchema`, `updateEvaluationWeightsSchema`, `evaluateNewsRequestSchema`).
  - `buildEditorialEvaluationPrompt`, `evaluateNewsItemDeterministic`, `enforceEvaluationGuardrails`, `computeCompositePriority`, `classifyPriorityBand`.
- **Set de evaluación benchmark:** `src/lib/news/evaluation-benchmark.ts`
  - 12 noticias curadas (`BM-01` a `BM-12`) cubriendo emergencias nacionales/regionales (CDMX, Edomex, Querétaro, México, Internacional/T-MEC), declaraciones atribuidas, versiones extraoficiales, columnas de opinión, notas ligeras y 2 pruebas negativas de datos insuficientes (`baja_confiabilidad`).
  - Validado automáticamente en `EVA-BENCH-01` con concordancia `>= 80%` frente a juicio humano y `100%` en guardrails negativos.
- **Servicio de servidor (SSR + RLS):** `src/lib/news/evaluation-server.ts`
  - `listEvaluationWeightConfigs`, `createEvaluationWeightsVersion`, `evaluateNewsItems`.
  - Versionado automático cuando cambia `news_items.content_sha256` o `weight_config_version`, con detección de evaluaciones desactualizadas (`isStale`).
  - Registro de proveedor/modelo/costo en `news_editorial_evaluations` y `cost_ledger` (FR-29) y trazabilidad en `audit_events`.
- **Rutas protegidas (`/api/admin/news/*`):**
  - `GET /api/admin/news`: ordena por `compositePriority DESC` por defecto y soporta filtros `dimension`, `minScore`, `priorityBand`, `claimNature`, `reliabilityFlag`, `sortBy` además de los filtros US-010.
  - `POST /api/admin/news/evaluate`: evalúa una noticia o el lote pendiente/desactualizado.
  - `GET /api/admin/news/evaluation-weights` y `POST /api/admin/news/evaluation-weights`: consulta historial y crea nueva versión inmutable de pesos.
- **Interfaz administrativa (`/admin/noticias`):**
  - Bandeja ordenada por prioridad compuesta con filtros por dimensión (y puntaje mínimo), banda de prioridad, naturaleza (`hecho`/`declaracion`/`version`/`opinion`) y `baja_confiabilidad`.
  - Ficha por noticia con los 7 puntajes, prioridad compuesta, justificación citando la fuente, elementos clasificados, metadatos de proveedor/modelo/costo, alerta de `baja_confiabilidad` y botón de evaluación/reevaluación versionada.
  - Pestaña **Evaluación y pesos (US-011)** con editor interactivo de pesos (validador de suma 100% + motivo obligatorio), tabla de historial versionado y rúbrica explícita.

---

## 5. Evidencia de verificación y notas operativas

### Verificación en PostgreSQL 17 local (`supabase db reset --local`)
- Migraciones `0001`–`0015` aplicadas limpiamente.
- `supabase/tests/us011_editorial_evaluation_audit.sql`: `EVA-01` a `EVA-05 OK`.
- `supabase/tests/us010_news_research_audit.sql`: `NRS-01` a `NRS-05 OK`.
- `supabase/tests/us007_editorial_dossier_audit.sql`: `DOS-01` a `DOS-09 OK`.
- `supabase/tests/us006_rls_security_audit.sql`: `RLS-01` a `RLS-08 OK` (38/38 tablas con RLS, 39/39 bloqueos `anon`, 14 `SECURITY DEFINER` + 38 triggers verificados).

### Notas operativas antes de despliegue a producción
1. **Migración remota pendiente de autorización:** `0015_editorial_evaluation.sql` no ha sido aplicada contra Supabase remoto; requiere autorización explícita del administrador antes de ejecutar `supabase db push`.
2. **Coordinación de prefijo `0015`:** en el repositorio local existe una rama paralela (`feature/us-018-environments-props`) que también propone un archivo con prefijo `0015`. La segunda rama en fusionarse a `main` deberá renumerar su migración a `0016` antes del merge para mantener secuencia única.
