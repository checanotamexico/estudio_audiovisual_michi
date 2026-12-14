# Informe de Auditoría y Pruebas de Seguridad RLS — US-006

- **Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)
- **Historia:** US-006 — Seguridad y políticas RLS (Prioridad P0 · EP-00 / EP-01)
- **Rama:** `feature/us-006-rls-security` → `main` (`93cda8d`)
- **Fecha:** 2026-12-13
- **Entorno de validación SQL:** Supabase PostgreSQL 17 **local** (`127.0.0.1:54422`). **No se aplicaron migraciones ni se modificaron políticas en Supabase remoto ni en producción.**

---

## 1. Resumen ejecutivo

Se auditó el esquema completo de las **30 tablas MVP**, la vista `v_editorial_dossier`, las secuencias, los privilegios por defecto (`pg_default_acl`) y todas las funciones del esquema `public` sobre el catálogo real de PostgreSQL 17 local.

Durante la auditoría se detectaron **5 oportunidades reales de endurecimiento (3 de severidad Alta y 2 de severidad Media)** que se resolvieron mediante la migración aditiva `supabase/migrations/0012_rls_security_hardening.sql` (complementando `0011_restrict_internal_function_execute.sql` ya integrada en `main`):

| ID | Severidad | Hallazgo detectado en el catálogo local | Corrección aplicada en `0012_rls_security_hardening.sql` |
| --- | --- | --- | --- |
| **SEC-01** | **Alta** | `service_role` (con `BYPASSRLS` y `GRANT INSERT` en `audit_events`) podía insertar registros falsificados en `public.audit_events` con `actor_type = 'admin'` y `actor_id` de un administrador, ya que no existía trigger `BEFORE INSERT` para `audit_events`. | Creada función `guard_audit_events_insert()` (`search_path = pg_catalog, public`, sin `EXECUTE` para roles de aplicación) y trigger `trg_audit_events_actor_integrity` que bloquea `actor_type = 'admin'` o `actor_id IS NOT NULL` cuando `current_user = 'service_role'`, y reafirma identidad propia para `authenticated`. |
| **SEC-02** | **Alta** | 17 tablas del Anillo 1 tenían políticas genéricas `FOR ALL` (`*_admin_all`) en Capa B (RLS), más permisivas que los comandos permitidos en Capa A (`GRANT`/`REVOKE`), especialmente en tablas inmutables/sin `DELETE`. | Reemplazadas las 17 políticas `FOR ALL` por políticas explícitas por comando (`SELECT`/`INSERT`, `SELECT`/`INSERT`/`UPDATE`, y `DELETE` únicamente en `rundown_segments`), logrando **0 políticas `FOR ALL`** en todo el esquema `public`. |
| **SEC-03** | **Media** | `anon` y `PUBLIC` conservaban el privilegio `USAGE` sobre el esquema `public` por la inicialización base de Supabase. | Ejecutado `REVOKE ALL ON SCHEMA public FROM PUBLIC, anon;` y mantenido `GRANT USAGE ON SCHEMA public TO authenticated, service_role;`. |
| **SEC-04** | **Media** | `capsules` y `production_jobs` tenían `GRANT UPDATE` a nivel tabla completa, permitiendo a `authenticated` modificar telemetría de workers (`worker_id`, `attempt_count`, `output_payload`) o columnas inmutables (`capsules.edition_id`), y a `service_role` modificar `production_jobs.priority`. | Restringido `UPDATE` por columna: `capsules(status, active_version_id)`, `production_jobs(status, priority, provider_config_id, next_retry_at)` para `authenticated`, y columnas exclusivas de telemetría/ejecución para `service_role`. |
| **SEC-05** | **Alta** | `is_active_admin()` y `current_admin_profile_id()` verificaban únicamente `current_jwt_role() = 'authenticated'` (GUC `request.jwt.claim.role`), sin rechazar explícitamente sesiones donde el rol real de PostgreSQL es `service_role`. Si un worker comprometido inyectaba GUCs de JWT en una sesión `service_role`, los guardas basados en `is_active_admin()` (como `editions.status = 'approved'`) podían ser engañados. | Endurecidas `is_active_admin()` y `current_admin_profile_id()` exigiendo `session_user <> 'service_role'` y `coalesce(current_setting('role', true), '') <> 'service_role'`, probado activamente en `RLS-06`. |

---

## 2. Dictamen técnico

### **APROBADO CON OBSERVACIONES**

- **Justificación:** tras aplicar `0012_rls_security_hardening.sql` desde base vacía (`supabase db reset` `0001`–`0012`), las 3 suites SQL (`us006_rls_security_audit.sql`, `phase_b_ring2.sql` y regresión `phase_a_ring1.sql`), las pruebas Vitest (incluyendo `src/lib/security/rls-audit.test.ts`), `npm run check` y `npm run build` pasan íntegramente.
- **Observación obligatoria (no bloqueante para revisión del PR):** toda validación SQL se ejecutó exclusivamente en **Supabase Postgres 17 local**. La aplicación controlada de las migraciones `0001`–`0012` en Supabase remoto (`wfohhnghckeddzcmshbe`) queda pendiente de autorización expresa del responsable del proyecto.

---

## 3. Evidencia de pruebas ejecutadas (entorno local)

### 3.1 Suite dedicada US-006 (`supabase/tests/us006_rls_security_audit.sql`)

| Bloque | Cobertura verificada en PostgreSQL 17 local | Resultado real |
| --- | --- | --- |
| **RLS-01** | 30/30 tablas con `relrowsecurity = true`, 0 políticas `FOR ALL`, 100% políticas acotadas a `authenticated`, vista `v_editorial_dossier` con `security_invoker = true`. | **PASS** |
| **RLS-02** | `anon` y `PUBLIC` sin `USAGE` en esquema `public`, 0 privilegios sobre tablas/vista/funciones; prueba activa `SET LOCAL ROLE anon` ejecutando `SELECT` en las 30 tablas + vista → **31/31 denegados con `42501`**. | **PASS** |
| **RLS-03** | Usuario `authenticated` sin perfil en `admin_profiles` → `is_active_admin() = false`, **0 filas** en las 30 tablas + vista, bloqueado en `INSERT`, `UPDATE` y RPCs humanas (`42501`). | **PASS** |
| **RLS-04** | Usuario `authenticated` con perfil inactivo (`is_active = false`) → `is_active_admin() = false`, **0 filas** en las 30 tablas + vista (incluido `admin_profiles`), bloqueado en auto-activación y RPCs. | **PASS** |
| **RLS-05** | Administrador activo (`authenticated`): positivas permitidas (`SELECT`, `UPDATE(timezone)` propio, `v_editorial_dossier`, `audit_events` propio, `production_jobs.priority`, `capsules.status`) y negativas bloqueadas (RPC-only `editorial_approvals`, `admin_profiles.is_active`, `cost_ledger`, `production_jobs.worker_id`, `capsules.edition_id`, `DELETE editions`, `reply_drafts.approval_gate`, `audit_events` con `actor_type='worker'`). | **PASS** |
| **RLS-06** | `service_role` (con `BYPASSRLS` e incluso inyectando `request.jwt.claim.role='authenticated'` y `sub` del admin activo): `is_active_admin() = false` (`SEC-05`), `current_admin_profile_id() IS NULL`, bloqueado en `editorial_approvals`, `record_editorial_decision`, `revoke_editorial_approval`, `deliverable_versions.approval_gate`, `editions.status='approved'`, `reply_drafts.approval_gate`, suplantación en `audit_events` (`SEC-01`) y separación de columnas (`SEC-04`). | **PASS** |
| **RLS-07** | 14 funciones `SECURITY DEFINER` + 28 funciones trigger + 2 utilidades verificadas: 100% con `search_path = pg_catalog, public`, 0 funciones trigger con `EXECUTE` a roles de aplicación, 4 RPCs humanas restringidas únicamente a `authenticated`, `pg_default_acl` global activo. | **PASS** |
| **RLS-08** | Restricciones de `editorial_approvals`: no-herencia en `v2`, rechazo de `sha256` y `version_number` incorrectos (`23514`), inmutabilidad `append-only` (`UPDATE`/`DELETE` bloqueados), revocación única (segunda revocación rechazada). | **PASS** |

### 3.2 Regresión completa de migraciones y aplicación

| Validación | Resultado real observado |
| --- | --- |
| `npx --no-install supabase db reset` (`0001`–`0012` desde base vacía) | **PASS (`exit 0`)** |
| `supabase/tests/us006_rls_security_audit.sql` | **PASS (`US006_SUITE_EXIT=0`)** |
| `supabase/tests/phase_b_ring2.sql` | **PASS (`PHASE_B_EXIT=0`)** |
| `supabase/tests/phase_a_ring1.sql` (`post_ring2_regression`) | **PASS (`PHASE_A_REGRESSION_EXIT=0`)** |
| `npm run check` (`eslint .`, `tsc --noEmit`, `vitest run` incluyendo `rls-audit.test.ts`) | **PASS (5 archivos / 49 pruebas en verde)** |
| `npm run build` (Next.js 16.5.1 Turbopack) | **PASS (`exit 0`)** |

---

## 4. Criterios de aceptación

- [x] Las 30 tablas tienen RLS habilitado (`30/30` verificadas en catálogo y pruebas).
- [x] `anon` no puede leer ni modificar datos (esquema, 30 tablas, vista, secuencias y funciones bloqueadas; 31/31 `SELECT` denegados con `42501`).
- [x] Un usuario autenticado sin perfil activo (sin perfil o `is_active = false`) no puede acceder (`0` filas y escrituras/RPCs bloqueadas).
- [x] Un administrador activo solo puede ejecutar operaciones permitidas por la matriz (positivas y negativas verificadas en `RLS-05`).
- [x] `service_role` no puede registrar aprobaciones humanas ni falsificar auditoría administrativa, incluso con `BYPASSRLS` y spoofing de claims JWT (`RLS-06`).
- [x] Las funciones privilegiadas tienen `search_path = pg_catalog, public` y permisos mínimos (`RLS-07`).
- [x] Se prueban las restricciones de `editorial_approvals` (`RLS-08`).
- [x] Se documentan las pruebas, matriz de permisos y resultados (`docs/security/US-006-rls-security-matrix.md` y este informe).
- [x] `npm run check` y `npm run build` pasan.

---

## 5. Recomendación final

Recomiendo al responsable del proyecto revisar el Pull Request de `feature/us-006-rls-security` hacia `main` y, tras confirmar `Quality & Build` y `Local PostgreSQL migration validation` en verde, autorizar su integración. La aplicación de migraciones (`0001`–`0012`) en Supabase remoto debe permanecer como paso operativo independiente y autorizado por separado.
