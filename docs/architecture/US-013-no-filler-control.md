# US-013 — Control de contenido y ausencia de relleno

- **Historia:** US-013 — Control de contenido y ausencia de relleno (Fase 2: Redacción digital semiautomatizada)
- **Módulo:** Escaleta / Control editorial (`/admin/escaleta`)
- **Referencias PRD:** FR-10, FR-11, principio "no rellenar secciones"
- **Rama:** `feature/us-013-no-filler-control`
- **Versión de prompt / motor:** `us013-no-filler-v1.0.0` / `no-filler-v1.0.0`

---

## 1. Principios rectores y límites de alcance

1. **Prohibido rellenar secciones o inventar noticias:** si una sección no alcanza el umbral configurable de noticias calificadas, el agente **nunca** crea noticias nuevas ni afirma hechos sin fuente (`es_noticia_nueva: false`, guardrail `detectUnsourcedFactualClaims` + validación posterior `validateNoFillerOutput`).
2. **Alternativas etiquetadas por tipo y origen:** toda sección con `cobertura_insuficiente` recibe al menos una alternativa de `contexto`, `seguimiento` y `servicio_publico`, etiquetada como `basada_en_fuentes` (con URL real) o `sugerencia_editorial` (con `afirmaciones_factuales: []`).
3. **Reducción de cápsula y redistribución de tiempo como propuesta:** calcula duración resultante y segundos liberados redistribuidos hacia las secciones con cobertura suficiente, siempre con `sujeta_a_aprobacion: true` y `approval_gate: "awaiting_approval"`.
4. **Fuera de alcance respetado:** no aprueba la escaleta ni produce cápsulas (gobernado por aprobación humana US-008 y fases posteriores).

---

## 2. Modelo de datos incremental (`0017_no_filler_rundown_control.sql`)

Sin modificar migraciones históricas `0001`–`0016`:

1. **`public.editorial_section_coverage_policies`**: umbrales configurables versionados e inmutables (`min_qualified_news_per_section = 2`, `min_composite_priority = 55`, `min_reliability_score = 50`, `exclude_low_reliability = true`, `default_section_duration_sec = 120`, `min_reduced_duration_sec = 45`, `reduction_ratio = 0.50`, semilla `v1` activa).
2. **`public.rundown_coverage_proposals`**: registro **append-only** de propuestas por sección vinculadas opcionalmente a `edition_id`, `dossier_id` y `news_item_id`, con `approval_gate = 'awaiting_approval'` obligatorio en inserción, `alternatives`, `duration_reduction_proposal`, actor/proceso generador, proveedor/modelo y costo.

### Seguridad y RLS (US-006)
- `ENABLE ROW LEVEL SECURITY` en ambas tablas (**42/42 tablas** en `public` con RLS).
- Cero políticas `FOR ALL`, cero políticas `DELETE`, cero permisos a `anon`/`PUBLIC` (**43/43 SELECT `anon` denegados con `42501`**).
- Triggers con `SET search_path = pg_catalog, public` y `REVOKE ALL ON FUNCTION`.
- Cero uso de `createSupabaseAdminClient` o `SUPABASE_SERVICE_ROLE_KEY`.

---

## 3. Rutas, acciones y tablero (`/admin/escaleta`)

- **Motor y guardrails:** `src/lib/rundown/coverage.ts`
- **Servicio servidor (SSR + RLS):** `src/lib/rundown/coverage-server.ts`
- **APIs protegidas:**
  - `GET/POST /api/admin/rundown/coverage`
  - `GET/POST /api/admin/rundown/policy`
- **UI administrativa:** `/admin/escaleta` ([page.tsx](file:///c:/estudio_audiovisual_michi/src/app/admin/escaleta/page.tsx), [RundownCoverageWorkspace.tsx](file:///c:/estudio_audiovisual_michi/src/components/rundown/RundownCoverageWorkspace.tsx)), accesible desde la navegación superior y el panel principal (`/admin`), con indicador visual **`cobertura insuficiente`**, tarjetas etiquetadas de `Contexto`, `Seguimiento` y `Servicio público`, propuesta de reducción/redistribución de tiempo, registro auditable en expediente y editor versionado de umbrales.

---

## 4. Pruebas de los 3 escenarios y validación PostgreSQL 17

- [coverage.test.ts](file:///c:/estudio_audiovisual_michi/src/lib/rundown/coverage.test.ts) y [coverage-workflow.test.ts](file:///c:/estudio_audiovisual_michi/src/lib/rundown/coverage-workflow.test.ts):
  1. **Sección vacía:** genera `contexto`, `seguimiento`, `servicio_publico` (`sugerencia_editorial`, `0` afirmaciones factuales sin fuente) + reducción `120s → 60s` con redistribución sujeta a aprobación.
  2. **Sección con una sola noticia débil:** marca `cobertura_insuficiente`, documenta motivos de debilidad (`baja_confiabilidad`, `verificacion_insuficiente`), vincula expediente (`dossier_id`) y registra auditoría con fecha, proceso y motivo.
  3. **Sección suficiente:** permanece `suficiente`, `triggered = false`, `0` alternativas y `duration_reduction_proposal = null` (no se activa).
  4. **Prueba negativa anti-relleno:** rechaza con error de esquema / HTTP `422` cualquier salida (incluyendo LLM) que intente inventar hechos, cifras sin fuente o marcar `es_noticia_nueva = true`.
- PostgreSQL 17 local (`0001`–`0017`): `us013_no_filler_control_audit.sql` (`NOF-01` a `NOF-05`) + `us012`, `us011`, `us010`, `us007`, `us006` en verde (**42/42 tablas con RLS**, **43/43 bloqueos `anon`**).
