# US-006 · Matriz de Seguridad, Privilegios y Políticas RLS (30 tablas MVP)

- **Historia:** US-006 — Seguridad y políticas RLS (EP-00 / EP-01)
- **Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)
- **Rama:** `feature/us-006-rls-security`
- **Migraciones cubiertas:** `0001`–`0012` (`0011_restrict_internal_function_execute.sql` y `0012_rls_security_hardening.sql`)

---

## 1. Modelo de seguridad en cuatro capas

1. **Capa A — Privilegios SQL mínimos (`GRANT`/`REVOKE` y `ALTER DEFAULT PRIVILEGES`):**
   - `PUBLIC` y `anon`: **0 privilegios** sobre el esquema `public` (`USAGE` revocado en `0012`), las 30 tablas, la vista `v_editorial_dossier`, las secuencias y las 44 funciones.
   - `authenticated`: privilegios por tabla y por columna; sin escritura directa en tablas `RPC-only` (`editorial_approvals`, `character_initial_approvals`, `approval_packages`, `approval_package_items`), sin `UPDATE` en columnas de autorización ni telemetría de workers, y `DELETE` habilitado **únicamente** en `rundown_segments` (sujeto a bloqueo por trigger).
   - `service_role` (workers): `BYPASSRLS` contenido por Capa A (sin escritura directa en tablas `RPC-only`, sin `EXECUTE` en las 4 RPCs humanas de aprobación/revocación, sin `UPDATE` en columnas de autorización ni configuración editorial) y por Capa D (triggers).
   - `pg_default_acl`: `deny-by-default` para futuras tablas, secuencias y funciones (incluyendo revocación global de `EXECUTE ON FUNCTIONS FROM PUBLIC`).

2. **Capa B — Row Level Security (RLS en las 30 tablas de `public`):**
   - `relrowsecurity = true` en **30/30 tablas**.
   - **0 políticas `FOR ALL` (`*`)**: todas las políticas son explícitas por comando (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) y coinciden 1:1 con Capa A.
   - **100% de las políticas apuntan exclusivamente a `authenticated`** (nunca a `PUBLIC` ni a `anon`) y exigen `public.is_active_admin()`.

3. **Capa C — Vistas con `security_invoker = true`:**
   - `public.v_editorial_dossier` declarada `WITH (security_invoker = true)`, `SELECT` revocado a `PUBLIC`/`anon`, otorgado solo a `authenticated` y `service_role`.

4. **Capa D — Triggers de integridad, inmutabilidad y RPCs `SECURITY DEFINER`:**
   - **14 funciones `SECURITY DEFINER`** y **28 funciones trigger** en `public`, todas con `SET search_path = pg_catalog, public`.
   - Ninguna función trigger otorga `EXECUTE` a `PUBLIC`, `anon`, `authenticated` ni `service_role`.
   - Protección anti-spoofing (`SEC-05`) en `is_active_admin()` y `current_admin_profile_id()` que rechaza `service_role` incluso si se inyectan GUCs `request.jwt.claim.*`.
   - Protección anti-suplantación (`SEC-01`) en `audit_events` que impide a `service_role` insertar eventos con `actor_type = 'admin'` o `actor_id IS NOT NULL`.

---

## 2. Matriz completa de permisos por entidad (30 tablas + 1 vista)

> **Regla transversal:** para las 30 tablas y `v_editorial_dossier`, **`anon` tiene acceso totalmente denegado (`42501`)** y **`authenticated` sin perfil o con perfil inactivo (`is_active = false`) recibe `0` filas y es bloqueado en cualquier escritura o RPC**.

| # | Entidad | Anillo | RLS | Políticas RLS (`authenticated`) | Admin activo (`authenticated`, Capa A) | Worker (`service_role`, Capa A + Capa D) | Protecciones críticas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `admin_profiles` | 1 | Sí | `SELECT` propio activo, `UPDATE` propio activo | `SELECT`, `UPDATE(display_name, timezone)` | `SELECT`, `INSERT`, `UPDATE(display_name, timezone, is_active)` | Índice único 1 admin activo; `DELETE` prohibido por trigger; admin no altera `role`/`is_active`. |
| 2 | `provider_configs` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE` | `SELECT` | Sin secretos en tabla; solo admin configura proveedores. |
| 3 | `audit_events` | 1 | Sí | `SELECT`, `INSERT` (`actor_type='admin'` propio) | `SELECT`, `INSERT` | `SELECT`, `INSERT` (`worker`/`system`, `actor_id IS NULL`) | `append-only`; `SEC-01` impide que `service_role` suplante `actor_type='admin'`. |
| 4 | `media_assets` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(section_key, manual_tags, is_reusable)` | `SELECT`, `INSERT` | Inmutabilidad de `storage_*`, `sha256`, `is_original`; sin `DELETE` de originales/finales. |
| 5 | `characters` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(name, editorial_function, section_key, default_segments, region_affinity, active_version_id, is_active)` | `SELECT` | `initial_governance_complete` solo vía RPC DOC-06; `CAT-01`–`CAT-08` protegidos. |
| 6 | `character_versions` | 1 | Sí | `SELECT`, `INSERT` | `SELECT`, `INSERT` | `SELECT` | Versiones inmutables; `approval_gate`/`approval_id` solo vía RPC; sin herencia. |
| 7 | `character_initial_approvals` | 1 | Sí | `SELECT` | `SELECT` (escritura **solo RPC**) | `SELECT` (**sin escrituras ni RPC**) | `append-only`; lock transaccional DOC-06; revocación única; `service_role` bloqueado. |
| 8 | `editorial_sources` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE` | `SELECT` | Gobierno exclusivo del administrador. |
| 9 | `news_items` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE` (sin `selection_gate`, `selection_approval_id`, `content_sha256`) | `SELECT`, `INSERT`, `UPDATE` (mismas columnas sin autorización) | Selección editorial solo vía `record_editorial_decision`. |
| 10 | `news_verifications` | 1 | Sí | `SELECT`, `INSERT` | `SELECT`, `INSERT` | `SELECT`, `INSERT` | `append-only` (trigger `enforce_append_only`). |
| 11 | `editions` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE` (sin `*_gate`, `*_approval_id`, `approved_final_version_id`) | `SELECT`, `INSERT`, `UPDATE(status)` (bloqueado `approved` y mutación de `published`) | `SEC-05` + `CR-03` impiden que `service_role` promueva a `approved`. |
| 12 | `rundown_segments` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`, `INSERT` | Regla `CAT-01` + DOC-06; `trg_rundown_segments_lock` bloquea mutaciones/borrados tras aprobar escaleta. |
| 13 | `script_versions` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(lifecycle_status)` | `SELECT`, `INSERT`, `UPDATE(lifecycle_status)` | Contenido/hash inmutables; `approval_gate`/`approval_id` solo vía RPC. |
| 14 | `production_jobs` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(status, priority, provider_config_id, next_retry_at)` | `SELECT`, `INSERT`, `UPDATE(status, attempt_count, next_retry_at, locked_at, worker_id, output_payload, checkpoint_payload, error_code, error_message, started_at, finished_at)` | `SEC-04`: separación admin (control) vs. worker (telemetría); bloqueo de especiales sin propuesta aprobada. |
| 15 | `capsules` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(status, active_version_id)` | `SELECT`, `INSERT`, `UPDATE(status, active_version_id)` | `SEC-04`: protege `id`, `edition_id`, `rundown_segment_id`, `created_at`. |
| 16 | `capsule_versions` | 1 | Sí | `SELECT`, `INSERT` | `SELECT`, `INSERT` | `SELECT`, `INSERT`, `UPDATE(qa_status)` | Contenido inmutable; `approval_gate`/`approval_id` solo vía RPC. |
| 17 | `deliverable_versions` | 1 | Sí | `SELECT`, `INSERT` | `SELECT`, `INSERT` | `SELECT`, `INSERT`, `UPDATE(qa_status)` | Contenido inmutable; `approval_gate`/`final_approval_id` solo vía RPC; sin herencia. |
| 18 | `qa_checks` | 1 | Sí | `SELECT` | `SELECT` | `SELECT`, `INSERT` | Resultados QA inmutables; excepción solo vía RPC humana. |
| 19 | `approval_packages` | 1 | Sí | `SELECT` | `SELECT` (creación solo vía `create_and_seal_approval_package`, aprobación solo vía RPC humana) | `SELECT` (creación vía `create_and_seal_approval_package`, **sin aprobación**) | Sellado atómico sin GUCs (`CONSTRAINT TRIGGER` diferido); paquete sellado inmutable. |
| 20 | `approval_package_items` | 1 | Sí | `SELECT` | `SELECT` (solo vía `create_and_seal_approval_package`) | `SELECT` (solo vía `create_and_seal_approval_package`) | Ítems inmutables tras sellado. |
| 21 | `editorial_approvals` | 1 | Sí | `SELECT` | `SELECT` (escritura **solo RPC humana**) | `SELECT` (**sin escrituras ni RPC**) | `append-only`; versión y `sha256` exactos; revocación única; `service_role` bloqueado. |
| 22 | `publication_targets` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE` | `SELECT` | 5 canales semilla desactivados; solo admin los habilita. |
| 23 | `publications` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(scheduled_for, manual_takedown_recorded_at, manual_takedown_evidence_asset_id)` | `SELECT`, `UPDATE` (solo columnas de despacho/reconciliación, sin `final_approval_id`) | Exige aprobación final vigente; monotonicidad de estados terminales y `post_publish_revocation` (`CR-04`). |
| 24 | `editorial_corrections` | 1 | Sí | `SELECT`, `INSERT`, `UPDATE` | `SELECT`, `INSERT`, `UPDATE(detected_update_summary, proposed_action, status)` | `SELECT`, `INSERT` | `approval_gate`/`approval_id` solo vía RPC humana. |
| 25 | `cost_ledger` | 2 | Sí | `SELECT` | `SELECT` | `SELECT`, `INSERT` | Monitoreo append-only sin corte automático. |
| 26 | `publication_metrics_snapshots` | 2 | Sí | `SELECT` | `SELECT` | `SELECT`, `INSERT` | Instantáneas append-only de métricas externas. |
| 27 | `audience_interactions` | 2 | Sí | `SELECT` | `SELECT` | `SELECT`, `INSERT` | Ingesta exclusiva de workers; lectura del admin. |
| 28 | `reply_drafts` | 2 | Sí | `SELECT`, `UPDATE` | `SELECT`, `UPDATE(draft_text, sent_manually_at)` | `SELECT`, `INSERT` | Sin respuesta automática; `sent_manually_at` exige aprobación vigente vía RPC humana; edición invalida aprobación previa. |
| 29 | `notifications` | 2 | Sí | `SELECT`, `UPDATE` | `SELECT`, `UPDATE(status)` | `SELECT`, `INSERT`, `UPDATE(status, sent_at)` | Workers emiten y despachan; admin consulta y marca lectura/estado. |
| 30 | `backup_records` | 2 | Sí | `SELECT`, `UPDATE` | `SELECT`, `UPDATE(restore_tested_at, restore_test_result, verified_by)` | `SELECT`, `INSERT`, `UPDATE(restore_tested_at, restore_test_result, verified_by)` | Metadatos de respaldo inmutables tras registro; solo evidencia de prueba de restauración actualizable. |
| V1 | `v_editorial_dossier` (vista) | 1 | `security_invoker=true` | Hereda RLS subyacente | `SELECT` | `SELECT` | `anon` revocado; evalúa permisos y RLS del invocador. |

---

## 3. Inventario de funciones `SECURITY DEFINER` y permisos `EXECUTE`

Todas las 14 funciones `SECURITY DEFINER` (y las 30 funciones restantes del esquema `public`, total 44 funciones tras `0012`) fijan `SET search_path = pg_catalog, public` y revocan `EXECUTE` a `PUBLIC` y `anon`:

| Categoría | Funciones | `authenticated` | `service_role` | `anon` / `PUBLIC` |
| --- | --- | --- | --- | --- |
| **RPCs de decisión y revocación humana (4)** | `record_character_initial_approval`, `revoke_character_initial_approval`, `record_editorial_decision`, `revoke_editorial_approval` | `EXECUTE` (valida `is_active_admin()` + identidad humana) | **DENEGADO** | **DENEGADO** |
| **Sellado atómico de paquetes (1)** | `create_and_seal_approval_package` | `EXECUTE` | `EXECUTE` | **DENEGADO** |
| **Helper interno privado (1, migración `0011`)** | `compute_approval_package_sha256` | **DENEGADO** | **DENEGADO** | **DENEGADO** |
| **Helpers de identidad y validación de solo lectura (8)** | `is_active_admin`, `current_admin_profile_id`, `has_complete_doc06_governance`, `is_character_version_production_ready`, `validate_edition_rundown_roster`, `is_editorial_approval_active`, `deliverable_has_unresolved_blocking_qa`, `deliverable_has_valid_doc06_characters` | `EXECUTE` | `EXECUTE` (`is_active_admin()` retorna `false` y `current_admin_profile_id()` retorna `NULL` siempre para `service_role`) | **DENEGADO** |
| **Funciones trigger (28)** | `guard_*`, `enforce_*`, `set_updated_at` | **DENEGADO** | **DENEGADO** | **DENEGADO** |
