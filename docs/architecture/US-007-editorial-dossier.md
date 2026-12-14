# US-007 · Expediente Editorial y Trazabilidad de Fuentes

- **Historia:** US-007 (EP-01 — Gobierno de datos y control editorial · Prioridad Alta)
- **Rama:** `feature/us-007-editorial-dossier` (base `main` `0d31b32`)
- **Dependencias coordinadas:** US-003 (Auth SSR), US-005 (Modelo de datos), US-006 (Seguridad y RLS), US-008 (Aprobaciones humanas — sin duplicar responsabilidades ni eludir publicación).

---

## 1. Diagnóstico de auditoría previa sobre el repositorio

Antes de implementar, se auditó el esquema `0001`–`0012` y las capas Next.js en `main`:

1. **Tablas existentes reutilizadas sin duplicación:**
   - `public.news_items`: noticia base, `selection_gate`, `lifecycle_status`, `content_sha256`.
   - `public.editorial_sources`: catálogo de medios/fuentes.
   - `public.news_verifications`: registro append-only de verificaciones (extendido de forma aditiva con contraste de fuentes, acuerdos, contradicciones, criterio editorial, elementos pendientes y `claim_type = 'pending_verification'`).
   - `public.editorial_corrections`: correcciones integradas con US-008 `editorial_approvals` (extendida de forma aditiva con `dossier_id`, `corrected_field`, `previous_version_id`, `corrected_version_id`, `correction_reason`, `affected_edition_ids`, `affected_capsule_ids`, `recorded_by`).
   - `public.rundown_segments`, `public.editions`, `public.script_versions`, `public.capsules`, `public.capsule_versions`, `public.characters`, `public.character_versions`, `public.deliverable_versions`, `public.publications`, `public.publication_targets`, `public.media_assets`, `public.audit_events`.
2. **Brechas cubiertas por la migración incremental `0013_editorial_dossier_traceability.sql`:**
   - `public.editorial_dossiers`: expediente digital 1:1 con `news_items` (`UNIQUE(news_item_id)`), código único `dossier_code`, versión vigente y SHA-256.
   - `public.editorial_dossier_versions`: historial inmutable append-only de versiones del expediente con motivo obligatorio y SHA-256.
   - `public.editorial_dossier_sources`: fuentes consultadas por expediente con **URL original y fecha de consulta inmutables** por trigger.
   - `public.editorial_dossier_claims`: clasificación de elementos informativos (`fact`, `statement`, `version`, `opinion`, `pending_verification`) con **atribución obligatoria** en `CHECK` para declaraciones, versiones y opiniones.
   - `public.editorial_dossier_evidences`: evidencias vinculadas a fuente + afirmación + `media_asset` opcional, inmutables en contenido original (`excerpt_or_data`, `source_id`, `evidence_type`).

---

## 2. Seguridad y cumplimiento con US-006 (RLS)

| Tabla nueva (`0013`) | RLS | Políticas (`authenticated`) | `anon` / `PUBLIC` | `service_role` | Inmutabilidad |
| --- | --- | --- | --- | --- | --- |
| `editorial_dossiers` | Activo | `SELECT`, `INSERT`, `UPDATE` (sin `FOR ALL`, sin `DELETE`) | Sin privilegios | Solo `SELECT` (trigger bloquea escrituras) | Sin `DELETE`; `news_item_id`/`dossier_code`/`created_at` inmutables; `current_version_number` monotónico |
| `editorial_dossier_versions` | Activo | `SELECT`, `INSERT` (append-only) | Sin privilegios | Solo `SELECT` | `enforce_append_only()` bloquea `UPDATE`/`DELETE` |
| `editorial_dossier_sources` | Activo | `SELECT`, `INSERT`, `UPDATE` (columnas no inmutables) | Sin privilegios | `SELECT`, `INSERT` (sin `recorded_by_admin_id`) | Sin `DELETE`; `source_url` y `consulted_at` inmutables |
| `editorial_dossier_claims` | Activo | `SELECT`, `INSERT`, `UPDATE` | Sin privilegios | `SELECT`, `INSERT` (bloqueado en `fact` y `supported`) | Sin `DELETE`; atribución obligatoria en `statement`/`version`/`opinion` |
| `editorial_dossier_evidences` | Activo | `SELECT`, `INSERT`, `UPDATE` (solo revisión editorial) | Sin privilegios | `SELECT`, `INSERT` (solo `pending_review` sin `reviewed_by_admin_id`) | Sin `DELETE`; `excerpt_or_data`, `source_id`, `evidence_type` inmutables |

- Las 7 funciones trigger de `0013` fijan `SET search_path = pg_catalog, public` y tienen `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role`.
- En aplicación, `eslint.config.mjs` impide importar `@/lib/dossier/server`, `@/lib/dossier/http` o `@/lib/supabase/admin` en componentes cliente, y ningún archivo de US-007 usa `createSupabaseAdminClient`.

---

## 3. Guía funcional del expediente editorial

1. **Listado y creación (`/admin/expedientes`):**
   - Muestra KPIs de expedientes totales, con verificación pendiente, con contradicciones y enlazados a producción.
   - Permite crear un expediente para una noticia existente (evitando duplicados 1:1) o registrar noticia + expediente + versión `v1` simultáneamente.
2. **Espacio de trabajo del expediente (`/admin/expedientes/[id]`):**
   - **Fuentes:** registra nombre, URL original, tipo, autor/entidad, fechas de publicación y consulta, extracto, confiabilidad, disponibilidad y notas.
   - **Afirmaciones y Evidencias:** clasifica hechos, declaraciones, versiones, opiniones (con atribución obligatoria) y pendientes; vincula evidencias documentales a fuentes/afirmaciones sin asumir que una URL equivale a verificación.
   - **Verificaciones y Contrastes:** documenta fuentes contrastadas, coincidencias, contradicciones, criterio editorial, elementos pendientes y distingue propuestas automatizadas de revisiones humanas.
   - **Versiones y Correcciones:** guarda nuevas versiones con SHA-256 y motivo obligatorio; registra correcciones vinculando versión anterior → corregida y emisiones/cápsulas afectadas sin modificar evidencias originales, dejando `approval_gate = 'awaiting_approval'` para US-008.
   - **Producción y Auditoría:** muestra la cadena completa noticia → escaleta/secciones → personajes → guiones → cápsulas → entregables → publicaciones derivadas y los eventos de `audit_events`.

---

## 4. Informe de pruebas y revisión técnica

- **Pruebas automatizadas Vitest:**
  - `src/lib/dossier/dossier.test.ts`: reglas de dominio, anti-worker, atribución, inmutabilidad URL/fecha, respaldo humano vs URL, integridad `canPublishDirectly = false`, validación Zod e invariantes de migración `0013`.
  - `src/lib/dossier/dossier-workflow.test.ts`: flujo funcional completo vía API y Server Actions, rechazo de duplicados, fuentes/evidencias huérfanas, contradicciones, correcciones sin alteración histórica, trazabilidad audiovisual, pruebas de seguridad (`401` anónimo, `403` inactivo/no-admin/worker/IA) y frontera estática sin `service_role`.
  - `src/lib/security/rls-audit.test.ts`: actualizado para validar las 35 tablas (30 base US-005/US-006 + 5 US-007) con RLS activo y cierre total de `anon`/`PUBLIC`.
- **Suite SQL dedicada:** `supabase/tests/us007_editorial_dossier_audit.sql` (`DOS-01` a `DOS-09`).
- **Limitación conocida (entorno local):** la ejecución real de `supabase db reset` y `us007_editorial_dossier_audit.sql` sobre PostgreSQL 17 queda cubierta en el workflow CI `Supabase Migration Validation` al abrir el PR y debe verificarse antes de fusionar. No se aplicaron migraciones contra Supabase remoto.
