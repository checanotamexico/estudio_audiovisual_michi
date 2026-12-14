# Informe de Resolución de Hallazgos de Auditoría — US-018 / PR #31 (`AUD-01` a `AUD-06`)

**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Pull Request:** #31 (`feature/us-018-environments-props` → `main`)  
**HEAD auditado inicialmente:** `c447e5ea685d16f3d0078c72be24e90694ef0b6e`  
**Worktree:** `C:\estudio_audiovisual_michi_wt_us018`  
**Fecha:** 2026-12-14  

---

## 1. Resumen de resolución por hallazgo

| ID | Severidad | Estado final | Resumen de corrección | Evidencia verificada |
|---|---|---|---|---|
| **AUD-01** | Alta (Bloqueante) | **RESUELTO Y VERIFICADO** | Protocolo determinista de adquisición de locks Top-Down en `0015_studio_environments_and_props.sql`: Nivel 1 `studio_scenery_items` (`FOR UPDATE`) → Nivel 2 `studio_scenery_versions` (`FOR SHARE` en `guard_studio_scenery_items_governance` [`SECURITY DEFINER`, `SET search_path = pg_catalog, public`]; `FOR UPDATE` en `revoke_editorial_approval`) → Nivel 3 `editorial_approvals` (`FOR UPDATE`). | `CONC-01` y `CONC-02` en PostgreSQL 17 real con dos sesiones concurrentes bajo `READ COMMITTED` (`supabase/tests/us018_scenery_concurrency_test.mjs`). |
| **AUD-02** | Alta (Bloqueante) | **RESUELTO Y VERIFICADO** | `updateSceneryItemMetadataSchema` cambió `regionTags`, `sectionKeys` y `manualTags` a `.optional()` (sin `.default([])`) y validó `sectionKeys` contra `SCENERY_CANONICAL_SECTIONS`. `updateSceneryItemMetadata` solo escribe columnas presentes. `updateSceneryItemMetadataAction` nunca interpreta campos ausentes como `[]`. `SceneryCatalogWorkspace` y `SceneryDetailWorkspace` incorporan checkboxes explícitos (`name="sectionKeys"` + `sectionKeysSubmitted=1`) y etiqueta corregida en `manualTags`. | Prueba unitaria/integración `AUD-02` en `src/lib/scenery/scenery.test.ts` (preservación en Server Action parcial, preservación en `PATCH` parcial, rechazo `422` de sección no canónica y actualización explícita). |
| **AUD-03** | Alta (Bloqueante) | **RESUELTO Y VERIFICADO** | `SceneryDetailWorkspace.tsx` incorpora comparador rápido de versiones y expediente completo de revisión por versión antes de aprobar/activar: identificación (`id`, `vN`, linaje, `spec_sha256`, `changeReason`), referencia visual maestra, modelo 3D, referencias adicionales, `visual_style_spec`, `spatial_and_props_spec`, `technical_metadata`, relaciones con personajes/secciones/utilería y semáforo honesto `evaluateSceneryVersionReviewReadiness()` que bloquea aprobación si faltan registros en `media_assets` y advierte modo efímero Opción B (`isProductive = false`). `getSceneryStudioSnapshot` garantiza resolución de activos referenciados fuera del límite de 200 recientes. | Pruebas de `evaluateSceneryVersionReviewReadiness` en `src/lib/scenery/scenery.test.ts` (binario local vivo vs reinicio de memoria vs activo faltante) + `npm run check` y `npm run build`. |
| **AUD-04** | Media (Bloqueante) | **RESUELTO Y VERIFICADO** | `supabase/tests/us018_scenery_audit.sql` exige existencia exacta de 3/3 tablas (`relkind = 'r'`), 3/3 con RLS habilitado, mínimo de políticas por tabla (>= 8 totales, `0 FOR ALL`, solo `authenticated`), privilegios SQL mínimos (`anon`/`PUBLIC` = 0, `service_role` = solo `SELECT`, `authenticated` sin `DELETE` en items ni `UPDATE`/`DELETE` en versiones) y `EXECUTE` exclusivo en RPCs humanas. Incluye 4 pruebas negativas con `SAVEPOINT` (`SCEN-AUD-NEG-01`..`04`). | Ejecución negativa sin migración `0015` → `EXIT_CODE=3` (`FAIL [SCEN-RLS-01]: Esperadas exactamente 3 tablas US-018 en public, encontradas 0.`); ejecución positiva con `0015` → `PASS` en `SCEN-AUD-NEG-01..04`, `SCEN-SEC-01..08` y `SCEN-INT-01..11`. |
| **AUD-05** | Media (Observación) | **RESUELTO Y VERIFICADO** | `validateSceneryMediaReference()` extendido con `role: "additional"` y nueva validación `validateSceneryAssetOwnership()` en `createSceneryVersion()` verificando existencia, `asset_class`, `mime_type`, ausencia de `character_id`, propiedad `scenery_item_id` cuando `is_reusable = false` y pertenencia real de `parentVersionId`. UI ampliada con campos `palette`, `atmosphere`, `dimensionsOrScale`, `materials`, selector de `additionalRefAssetIds` y aviso explícito de limitaciones actuales de vistas múltiples/texturas/escala. | Pruebas positivas y negativas `AUD-05` en `src/lib/scenery/scenery.test.ts` (audio rechazado, activo de personaje rechazado, activo privado de otro escenario rechazado, `parentVersionId` forjado rechazado, referencia adicional válida aceptada). |
| **AUD-06** | Media (Observación) | **RESUELTO Y VERIFICADO** | `record_editorial_decision('scenery_version', ...)` adquiere `FOR SHARE` en `studio_scenery_items` y `FOR UPDATE` en `studio_scenery_versions` antes de insertar en `editorial_approvals`, bloqueando doble aprobación vigente (`23505`), rechazo sobre versión aprobada sin revocación previa (`23514`) y `exception_approved` (`22023`), con refuerzo adicional en `guard_editorial_approval_insert()`. | `CONC-03` y `CONC-04` en PostgreSQL 17 real con dos sesiones concurrentes (`READ COMMITTED`), `SCEN-INT-09..11` en `us018_scenery_audit.sql` y prueba unitaria en `scenery.test.ts`. |

---

## 2. Protocolo de adquisición de locks (`AUD-01` y `AUD-06`)

Para eliminar deadlocks y write-skew bajo `READ COMMITTED`, todas las operaciones sobre `scenery_version` siguen estrictamente el mismo orden Top-Down:

1. **Nivel 1 — `public.studio_scenery_items` (`id = scenery_item_id`):**
   - Activación (`UPDATE studio_scenery_items`): `FOR UPDATE` (implícito).
   - Revocación (`revoke_editorial_approval`): `FOR UPDATE` explícito antes de bloquear `studio_scenery_versions` o `editorial_approvals`.
   - Decisión (`record_editorial_decision`): `FOR SHARE` explícito (compatible entre decisiones simultáneas de distintas versiones del mismo elemento, mutuamente excluyente con activación/revocación del mismo elemento).
2. **Nivel 2 — `public.studio_scenery_versions` (`id = scenery_version_id`):**
   - Activación (`guard_studio_scenery_items_governance` [`SECURITY DEFINER`]): `FOR SHARE`.
   - Decisión (`record_editorial_decision`): `FOR UPDATE` (serializa decisiones concurrentes sobre la misma versión).
   - Revocación (`revoke_editorial_approval`): `FOR UPDATE`.
3. **Nivel 3 — `public.editorial_approvals` (`id = p_approval_id`):**
   - Revocación (`revoke_editorial_approval`): `FOR UPDATE`.

---

## 3. Matriz de criterios de aceptación actualizada (12 criterios)

| # | Criterio | Estado anterior | Estado actualizado | Sustento |
|---|---|---|---|---|
| 1 | Gestión de escenarios y entornos | `CUMPLE` | **`CUMPLE`** | CRUD gobernado, categorías validadas, archivado sin `DELETE`. |
| 2 | Gestión de utilería | `CUMPLE` | **`CUMPLE`** | Mobiliario/utilería/decoración/ambientación con ciclo de vida propio. |
| 3 | Clasificación de recursos | `CUMPLE` | **`CUMPLE`** | `CHECK` en BD + validación Zod y dominio (`item_kind ↔ category`). |
| 4 | Asociaciones con personajes y secciones | `CUMPLE PARCIALMENTE` | **`CUMPLE`** | Enlaces tipados `studio_scenery_links` + `section_keys` preservados y editables con validación canónica (`AUD-02`). |
| 5 | Registro de referencias visuales y modelos 3D | `CUMPLE PARCIALMENTE` | **`CUMPLE`** *(con limitaciones UI documentadas)* | Validación de existencia, propiedad, `asset_class` y `mime_type` en visual, 3D y adicionales (`AUD-05`); expediente visible en UI (`AUD-03`). Limitaciones de vistas múltiples/texturas PBR/visor 3D documentadas explícitamente. |
| 6 | Versionamiento e historial | `CUMPLE PARCIALMENTE` | **`CUMPLE`** | Versiones inmutables con `spec_sha256`, comparador de versiones e inspección completa por versión (`AUD-03`). |
| 7 | Aprobaciones y activación controlada | `CUMPLE PARCIALMENTE` | **`CUMPLE`** | Libro mayor único `editorial_approvals`, locks Top-Down anti-write-skew (`AUD-01`), serialización de decisiones concurrentes (`AUD-06`) y revisión informada (`AUD-03`). |
| 8 | Seguridad y RLS | `CUMPLE PARCIALMENTE` | **`CUMPLE`** | 39/39 tablas con RLS, 0 `FOR ALL`, 15 `SECURITY DEFINER` con `search_path` seguro, pruebas negativas de auditoría `SCEN-AUD-NEG-01..04` y bloqueo `service_role` completo (`AUD-04`). |
| 9 | Integración con el almacenamiento existente | `CUMPLE` *(Opción B)* | **`CUMPLE`** *(acotado a Opción B)* | `LocalDeterministicStorageAdapter` (`isProductive = false`, 8 MB, efímero) claramente advertido. Almacenamiento durable productivo sigue pendiente de ADR Object Storage. |
| 10 | Interfaz administrativa | `NO CUMPLE` | **`CUMPLE`** | Corregida pérdida silenciosa de `section_keys` (`AUD-02`) e implementado expediente completo de inspección previa a aprobación/activación (`AUD-03`). |
| 11 | Pruebas automatizadas y regresión | `CUMPLE PARCIALMENTE` | **`CUMPLE`** | 113/113 pruebas Vitest, 4 suites SQL en PG 17, pruebas negativas `SCEN-AUD-NEG-01..04` y pruebas reales de concurrencia de 2 sesiones `CONC-01..04`. |
| 12 | Documentación técnica | `CUMPLE PARCIALMENTE` | **`CUMPLE`** | Arquitectura, seguridad/RLS, locks Top-Down, `section_keys` y limitaciones de UI actualizados. |

---

## 4. Validaciones ejecutadas y resultados reales

| # | Validación | Resultado | Evidencia |
|---|---|---|---|
| 1 | `npm run check` (`eslint .`, `tsc --noEmit`, `vitest run`) | **PASS** | 0 errores ESLint, 0 errores TS, **13/13 archivos, 113/113 pruebas** aprobadas. |
| 2 | `npm run build` | **PASS** | Next.js 16.5.1 (Turbopack), `/admin/escenarios`, `/admin/escenarios/[code]` y 7 rutas `/api/admin/scenery/**` compilados como `ƒ (Dynamic)`. |
| 3 | Reinicio local PG 17 (`npx supabase db reset`) | **PASS** | Migraciones `0001`–`0015` aplicadas limpiamente desde base vacía. |
| 4 | Prueba negativa SQL sin migración `0015` | **PASS (fallo esperado)** | `EXIT_CODE=3`, `FAIL [SCEN-RLS-01]: Esperadas exactamente 3 tablas US-018 en public, encontradas 0.` |
| 5 | `supabase/tests/us018_scenery_audit.sql` | **PASS** | `SCEN-RLS-01/02`, `SCEN-PRIV-01/02`, `SCEN-AUD-NEG-01..04`, `SCEN-SEC-01..08`, `SCEN-INT-01..11`. |
| 6 | `supabase/tests/us006_rls_security_audit.sql` | **PASS** | 39/39 tablas con RLS, 0 `FOR ALL`, 40/40 denegados a `anon`, 15 `SECURITY DEFINER` + 41 triggers verificados. |
| 7 | `supabase/tests/phase3_b1_studio_audit.sql` | **PASS** | Regresión US-015/016/017 íntegra (`CAT-01`..`CAT-08`, DOC-06, `PG-SEC-01..07`, `PG-INT-01..07`). |
| 8 | `supabase/tests/us007_editorial_dossier_audit.sql` | **PASS** | Regresión US-007 íntegra (`DOS-01`..`DOS-09`). |
| 9 | Concurrencia 2 sesiones `READ COMMITTED` (`us018_scenery_concurrency_test.mjs`) | **PASS** | `CONC-01` (AUD-01 Caso A), `CONC-02` (AUD-01 Caso B → `23514`), `CONC-03` (AUD-06 → `23505`), `CONC-04` (AUD-06 → `23514`). |
| 10 | Revisión respecto a `origin/main` | **ATENCIÓN PREVIA A MERGE** | Ver Sección 5 abajo: PR #32 (`US-011`) fue integrado en `origin/main` (`30c3713`) después de abrir PR #31. |

---

## 5. Revisión de cambios respecto a `origin/main` (alerta de sincronización)

- **Base actual de PR #31:** `9060466` (`Merge pull request #22`, antes de PR #32).
- **HEAD actual de `origin/main`:** `30c3713` (`Merge pull request #32 from checanotamexico/feature/us-011-editorial-evaluation`), integrado mientras PR #31 estaba en auditoría.
- **Solapamientos detectados al comparar `9060466..origin/main` vs `9060466..HEAD`:**
  1. **Colisión de prefijo de migración:** `origin/main` ahora contiene `supabase/migrations/0015_editorial_evaluation.sql` (2 tablas nuevas de US-011), mientras PR #31 contiene `supabase/migrations/0015_studio_environments_and_props.sql`. Antes de integrar PR #31 a `main`, se deberá sincronizar con `origin/main` y renumerar `0015_studio_environments_and_props.sql` → `0016_studio_environments_and_props.sql` para evitar colisión de versión en Supabase CLI.
  2. **Solapamiento de 2 archivos de configuración/pruebas:** `eslint.config.mjs` y `src/lib/security/rls-audit.test.ts` (que deberá contemplar las 41 tablas totales: 39 actuales + 2 de US-011).
- **Cero modificaciones** a migraciones históricas `0001`–`0014`, cero alteraciones a US-007/US-008, cero cambios en `main`, cero migraciones remotas y cero despliegues en Vercel.
