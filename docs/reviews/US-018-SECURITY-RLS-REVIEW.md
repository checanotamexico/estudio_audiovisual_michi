# Informe de Seguridad y RLS — US-018 (Entornos, Escenarios y Utilería)

**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Rama:** `feature/us-018-environments-props`  
**Base:** `origin/main` (`9060466`)  
**Migración auditada:** `supabase/migrations/0015_studio_environments_and_props.sql`  
**Fecha:** 2026-12-14  

---

## 1. Matriz de seguridad de 4 capas (US-006 / US-018)

| Tabla | Capa A: `GRANT`/`REVOKE` | Capa B: RLS (`0 FOR ALL`) | Capa C/D: Triggers y RPCs |
|---|---|---|---|
| `public.studio_scenery_items` | `authenticated`: `SELECT`, `INSERT`, `UPDATE` limitado a `(category, name, description, lifecycle_status, region_tags, section_keys, manual_tags, active_version_id)`. `service_role`: solo `SELECT`. `anon`/`PUBLIC`: ninguno. | RLS activo; 3 políticas explícitas (`SELECT`, `INSERT`, `UPDATE` para `authenticated` con `public.is_active_admin()`). | `trg_studio_scenery_items_governance` (`SECURITY DEFINER`, `SET search_path = pg_catalog, public`) bloquea `DELETE` (`42501`), mutación de `item_kind` (`42501`), verifica `is_active_admin()` (`42501`) y toma `FOR SHARE` sobre `studio_scenery_versions` bajo protocolo Top-Down (`AUD-01`) antes de validar aprobación vigente (`23514`). |
| `public.studio_scenery_versions` | `authenticated`: `SELECT`, `INSERT` (sin `UPDATE` ni `DELETE`). `service_role`: solo `SELECT`. `anon`/`PUBLIC`: ninguno. | RLS activo; 2 políticas explícitas (`SELECT`, `INSERT` para `authenticated` con `public.is_active_admin()`). | `trg_studio_scenery_versions_insert` (cero herencia: exige `awaiting_approval` y `approval_id IS NULL`), `trg_studio_scenery_versions_immutability` (prohíbe `DELETE` y mutación de contenido/hash), `trg_studio_scenery_versions_approval_guard` (exige registro vigente en `editorial_approvals`). |
| `public.studio_scenery_links` | `authenticated`: `SELECT`, `INSERT`, `DELETE`. `service_role`: solo `SELECT`. `anon`/`PUBLIC`: ninguno. | RLS activo; 3 políticas explícitas (`SELECT`, `INSERT`, `DELETE` para `authenticated` con `public.is_active_admin()`). | `trg_studio_scenery_links_integrity` exige `environment → prop` para `environment_prop` (`23514`); índices únicos parciales evitan duplicados. |

### Funciones y RPCs
- Todas las funciones trigger creadas/reemplazadas en `0015` tienen `SET search_path = pg_catalog, public` y `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role`.
- `public.record_editorial_decision(...)` y `public.revoke_editorial_approval(...)` mantienen `EXECUTE` exclusivo para `authenticated` (bloqueado para `anon`, `PUBLIC` y `service_role`) y validan `public.current_admin_profile_id()` (endurecido contra spoofing JWT de `service_role` por `0012`).

---

## 2. Fronteras de aplicación, almacenamiento y cero secretos

1. **Sin `service_role` ni `localStorage`:** verificado automáticamente en `src/lib/scenery/scenery.test.ts` y `src/lib/supabase/clients.test.ts`.
2. **Aislamiento cliente/servidor:** `src/lib/scenery/server.ts` declara `import "server-only"`, llama `assertServerEnvironment(...)` y está bloqueado en `src/components/**` por `eslint.config.mjs` (verificado programáticamente con `ESLint`).
3. **Bloqueo anti-worker / IA:** todas las APIs bajo `/api/admin/scenery/**` usan `requireEditorialAdminApiContext(request)` y las Server Actions bajo `src/app/admin/escenarios/actions.ts` validan `detectForbiddenAutomationActor(await headers())` + `getAdminAuthContext()`.
4. **Revocación acotada por recurso:** `POST /api/admin/scenery/[code]/approvals/revoke` verifica que `approvalId` pertenezca al elemento `[code]` antes de invocar `revoke_editorial_approval` (`422 APPROVAL_ITEM_MISMATCH`).
5. **Almacenamiento Opción B no productivo:** reutiliza `MediaStorageAdapter` / `LocalDeterministicStorageAdapter` (`isProductive = false`, límite 8 MB validado antes de `arrayBuffer()`, `existsInLocalMemory`, `deleteUncommittedObject()`). `StorageStatusBanner` y la UI de carga advierten explícitamente que los binarios locales son efímeros (solo desarrollo/pruebas) y no almacenamiento durable.
6. **Cero alteración a US-007 y US-008:** ningún archivo de `src/lib/dossier`, `src/app/admin/expedientes`, `src/app/api/admin/dossiers`, `src/lib/editorial`, `src/app/admin/aprobaciones` ni `src/app/api/admin/approvals` fue modificado.

---

## 3. Evidencia real de pruebas ejecutadas (PostgreSQL 17 local)

Ejecutadas tras `npx supabase db reset` (`0001`–`0015`, 39 tablas, sin tocar Supabase remoto):

- **Prueba negativa sin migración `0015` (`AUD-04`):** ejecutar `us018_scenery_audit.sql` sobre una base sin las 3 tablas US-018 finalizó con código de salida `3` y `FAIL [SCEN-RLS-01]: Esperadas exactamente 3 tablas US-018 en public, encontradas 0.` (cero falsos positivos).
- **`supabase/tests/us018_scenery_audit.sql` (`BEGIN ... ROLLBACK`):**
  - `SCEN-RLS-01/02 + SCEN-PRIV-01/02`: 3/3 tablas US-018 presentes con RLS activo, >= 8 políticas explícitas (0 `FOR ALL`, solo `authenticated`) y GRANTs mínimos verificados.
  - `SCEN-AUD-NEG-01`..`04` (`SAVEPOINT`): demostrado que la auditoría falla ante tabla ausente, política eliminada, RLS deshabilitado o `GRANT INSERT` indebido a `service_role`.
  - `SCEN-SEC-01`..`08` (negativos): `anon` bloqueado (`42501`), `authenticated` sin perfil y admin inactivo con 0 filas y `42501` en RPC, `service_role` con spoofing JWT bloqueado (`42501`) en `record_editorial_decision`, `revoke_editorial_approval`, `INSERT` y `UPDATE` directos sobre las tablas US-018.
  - `SCEN-INT-01`..`11`: bloqueo de activación sin aprobación (`23514`), bloqueo de `DELETE` (`42501`), inmutabilidad (`42501`), cero herencia (`42501`/`23514`), rechazo de enlaces inválidos (`23514`), aprobación vía `editorial_approvals`, bloqueo de doble aprobación (`23505`), bloqueo de rechazo sobre versión aprobada (`23514`), bloqueo de `exception_approved` (`22023`), bloqueo de `v2` sin aprobación propia (`23514`), desactivación automática al revocar y re-aprobación posterior a revocación.
- **`supabase/tests/us018_scenery_concurrency_test.mjs` (dos sesiones concurrentes reales en PostgreSQL 17 bajo `READ COMMITTED`):**
  - `CONC-01` (`AUD-01` Caso A): activación bloquea `studio_scenery_items`; revocación concurrente espera el lock y al hacer `COMMIT` la activación, la revocación desactiva la fila (`NULL|draft|awaiting_approval|NULL`).
  - `CONC-02` (`AUD-01` Caso B): revocación bloquea `studio_scenery_items`; activación concurrente espera el lock y al hacer `COMMIT` la revocación, la activación falla con `23514`.
  - `CONC-03` (`AUD-06`): doble aprobación concurrente serializada en `studio_scenery_versions`; la segunda falla con `23505` (exactamente 1 aprobación vigente).
  - `CONC-04` (`AUD-06`): aprobación y rechazo concurrentes serializados; el rechazo falla con `23514` (`approved|1`).
- **`supabase/tests/us006_rls_security_audit.sql`:** **PASS** — `RLS-01` (39/39 tablas con RLS, 0 `FOR ALL`), `RLS-02` (40/40 denegados a `anon`), `RLS-07` (15 `SECURITY DEFINER` + 41 triggers con `search_path` seguro), `RLS-03`..`08`.
- **`supabase/tests/phase3_b1_studio_audit.sql`:** **PASS** (regresión US-015/016/017).
- **`supabase/tests/us007_editorial_dossier_audit.sql`:** **PASS** (regresión US-007).
