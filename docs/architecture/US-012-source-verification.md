# US-012 — Verificación de fuentes independientes

- **Historia:** US-012 — Verificación de fuentes (Fase 2: Redacción digital semiautomatizada)
- **Módulo:** Expediente editorial / Verificación (`/admin/expedientes/[id]`)
- **Referencias PRD:** FR-09, FR-21, FR-22
- **Rama:** `feature/us-012-source-verification`
- **Versión de prompt / motor:** `us012-verify-v1.0.0` / `verifier-v1.0.0`

---

## 1. Principios rectores y límites de alcance

1. **Contraste independiente trazable:** toda verificación consulta y valida enlaces (`HTTP`), registra medio, dominio registrable, fecha de publicación y `hora_consulta`, exigiendo un mínimo configurable de `>= 2` fuentes independientes (distinto dominio y distinto medio).
2. **Guardrail anti-alucinación:** toda URL citada en `claims` o `inconsistencias` debe existir en `fuentes_consultadas` y haber resuelto con `link_valido = true`. Cero afirmaciones huérfanas.
3. **Prohibido inferir veracidad:** cuando existen `< 2` fuentes independientes válidas, el reporte se marca obligatoriamente como `verificacion_insuficiente` con explicación explícita (`motivo_insuficiencia`).
4. **Fuera de alcance respetado:** el agente **nunca** decide si la noticia se publica (`selection_gate` intacto, delegado a US-008) y **nunca** corrige automáticamente el título ni el resumen de la noticia (solo documenta inconsistencias para decisión humana).

---

## 2. Contrato JSON `ReporteVerificacion`

Validado por `ReporteVerificacionSchema` en `src/lib/dossier/verification.ts`:
- `estado_verificacion`: `"verificado" | "con_inconsistencias" | "verificacion_insuficiente"`
- `minimo_fuentes_requeridas` (`>= 2`) y `fuentes_independientes_validas`
- `fuentes_consultadas[]`: `{ source_id, medio, dominio, url, fecha_publicacion, hora_consulta, link_valido, http_status, extracto, reliability_tier }`
- `claims[]`: `{ claim_id, texto, clasificacion (hecho|declaracion|version|opinion), atribucion, estado (corroborada|en_conflicto|sin_confirmar), fuentes_urls (min 1) }`
- `inconsistencias[]`: `{ campo (fecha|cifra|nombre|atribucion|lugar|hecho), valores_en_conflicto (min 2), severidad (alta|media|baja), descripcion, fuentes_urls (min 2) }`
- `resumen`, `motivo_insuficiencia`, `generado_en`

---

## 3. Modelo de datos incremental (`0016_source_verification_reports.sql`)

Sin modificar migraciones históricas `0001`–`0015`:

1. **`public.editorial_verification_policies`**: umbrales configurables versionados e inmutables (`min_composite_priority = 65`, `min_social_impact = 70`, `min_independent_sources = 2`, `require_url_resolution = true`, `change_reason`, `created_by`).
2. **`public.dossier_verification_reports`**: reportes `ReporteVerificacion` **append-only** versionados por expediente (`(dossier_id, report_version)`, `parent_report_id`, `trigger_mode`, `policy_version`, `news_content_sha256`, `verification_status`, `independent_sources_count`, `sources_consulted`, `claims_report`, `inconsistencies`, `provider_code`, `model_name`, `cost_usd`, `generated_by_actor_type`, `generated_by_admin_id`, `generated_by_job_id`).
   - Restricciones duras en PostgreSQL (`CHECK`):
     - Si `independent_sources_count < minimum_sources_required`, `verification_status` **debe** ser `'verificacion_insuficiente'` y `insufficient_reason` obligatorio.
     - Si `jsonb_array_length(inconsistencies) > 0`, `verification_status` **no puede** ser `'verificado'`.
3. **Columnas aditivas en `public.news_items`**: `verification_status` y `latest_verification_report_id`, con `GRANT UPDATE` acotado estrictamente a esas dos columnas (nunca `selection_gate`, `title` ni `summary`).

### Seguridad y RLS (US-006)
- `ENABLE ROW LEVEL SECURITY` en ambas tablas (**40/40 tablas** en `public` con RLS).
- Cero políticas `FOR ALL`, cero políticas `DELETE`, cero permisos a `anon`/`PUBLIC` (**41/41 SELECT `anon` denegados con `42501`**).
- Triggers con `SET search_path = pg_catalog, public` y `REVOKE ALL ON FUNCTION`.
- Cero referencias a `createSupabaseAdminClient` o `SUPABASE_SERVICE_ROLE_KEY` en módulos, rutas y UI de US-012.

---

## 4. Rutas, acciones y UI

- **Dominio y motor:** `src/lib/dossier/verification.ts`
- **Servicio servidor (SSR + RLS):** `src/lib/dossier/verification-server.ts`
- **APIs protegidas:**
  - `POST /api/admin/dossiers/[id]/verify`: ejecuta verificación manual o por umbral configurable.
  - `GET /api/admin/dossiers/verification-policy` y `POST /api/admin/dossiers/verification-policy`: consulta y versiona umbrales.
- **UI (`/admin/expedientes/[id]` → pestaña *Verificaciones y Contrastes*):**
  - Panel US-012 con modo manual o por umbral, fuente independiente adicional opcional, editor versionado de umbrales y visor completo del historial de `ReporteVerificacion` (`v1`, `v2`, ...) con inconsistencias por severidad, tabla de fuentes consultadas con validación de enlace y `hora_consulta`, afirmaciones clasificadas vinculadas a fuente y metadatos de proveedor/modelo/costo (FR-29).

---

## 5. Cobertura de pruebas (3 escenarios obligatorios)

- [verification.test.ts](file:///c:/estudio_audiovisual_michi/src/lib/dossier/verification.test.ts) y [verification-workflow.test.ts](file:///c:/estudio_audiovisual_michi/src/lib/dossier/verification-workflow.test.ts):
  1. **Escenario 1 (noticia verdadera):** `>= 2` fuentes independientes con enlaces válidos (`HTTP 200`), fecha y `hora_consulta` → `verificado`, 0 inconsistencias, claims vinculadas a fuentes.
  2. **Escenario 2 (inconsistencia sembrada):** discrepancias en cifra (`alta`), fecha y atribución → `con_inconsistencias` con severidad y valores en conflicto, versionado `v2` enlazado a `v1`, noticia original intacta.
  3. **Escenario 3 (noticia sin fuentes / enlace roto / mismo dominio):** `verificacion_insuficiente` con motivo explícito sin inferir veracidad y cero afirmaciones huérfanas.
- Auditoría SQL en PostgreSQL 17 local (`0001`–`0016`): `us012_source_verification_audit.sql` (`VER-01` a `VER-06`) + `us011`, `us010`, `us007`, `us006`.
