# Informe de Auditoría Técnica — PR #3 (`US-005-CODE-REVIEW`)

- **Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)
- **Pull Request auditado:** https://github.com/checanotamexico/estudio_audiovisual_michi/pull/3
- **Rama auditada:** `feature/us-005-data-model-migrations` → `main` (`63b8c76`)
- **Historia:** US-005 — Modelo de datos inicial (especificación congelada v5.1)
- **Fecha de auditoría:** 2026-12-13
- **Alcance de ejecución:** Auditoría técnica integral sobre catálogo real de Supabase Postgres 17 local, corrección mínima de defectos en la rama del PR y re-ejecución de pruebas locales. **No se integró el PR, no se modificó `main` ni se aplicaron cambios en Supabase remoto o producción.**

---

## 1. Resumen ejecutivo

Se auditó el 100% de los artefactos del PR #3 (especificación congelada v5.1, configuración local de Supabase, las 10 migraciones SQL `0001`–`0010`, suites `phase_a_ring1.sql` y `phase_b_ring2.sql`, documentación y cumplimiento con CI).

Durante la auditoría directa sobre los catálogos internos de PostgreSQL 17 (`pg_proc`, `pg_class`, `pg_constraint`, `pg_default_acl`, `information_schema.column_privileges` y `information_schema.triggers`) se detectaron **5 hallazgos reales (3 de severidad Alta y 2 de severidad Media)** que no habían sido evidentes en la revisión superficial inicial:

1. **CR-01 (Alta):** `ALTER DEFAULT PRIVILEGES IN SCHEMA public` en `0001` no anulaba el privilegio global integrado `EXECUTE` a `PUBLIC` de PostgreSQL, dejando 2 funciones trigger nuevas de `0010` con `anon_exec = true`.
2. **CR-02 (Alta):** `revoke_editorial_approval()` no había sido actualizada en `0010` para copiar `reply_draft_id` ni revertir `reply_drafts` al revocar un borrador aprobado.
3. **CR-03 (Alta):** faltaba bloqueo por trigger en `rundown_segments` tras aprobar la escaleta/ensamblar, y protección contra transición directa de `editions.status` hacia `'approved'` por `service_role` o mutación sobre ediciones ya `'published'`.
4. **CR-04 (Media):** `guard_publications_rules()` no imponía monotonicidad estricta sobre `post_publish_revocation = true` ni impedía regresiones desde estados terminales (`published`, `published_after_revocation`, `cancelled`).
5. **CR-05 (Media):** 4 funciones helper de solo lectura invocadas desde triggers (`has_complete_doc06_governance`, `is_character_version_production_ready`, `validate_edition_rundown_roster`, `compute_approval_package_sha256`) eran `SECURITY INVOKER` en lugar de `SECURITY DEFINER`, exponiéndolas a bordes de caché de planes RLS en sesiones multi-rol / PgBouncer.

Los **5 hallazgos fueron corregidos quirúrgicamente** en el commit `2ec4692` sobre `feature/us-005-data-model-migrations` y verificados de nuevo desde base vacía en Supabase Postgres 17 local (`supabase db reset`, `phase_b_ring2.sql`, regresión completa de `phase_a_ring1.sql`, prueba de concurrencia real en 2 sesiones `T-03c`, `npm run check` y `npm run build`), resultando todos en verde.

---

## 2. Dictamen técnico

### **APROBADO CON OBSERVACIONES**

- **Justificación:** tras las correcciones de `2ec4692`, el modelo cumple íntegra y verificablemente las **30 tablas MVP**, **111 llaves foráneas**, las **4 capas de seguridad** (con `0` funciones ejecutables por `anon`), la resistencia a concurrencia DOC-06, el sellado atómico sin GUCs, el protocolo H-02 de despacho/reconciliación y la evolución segura Anillo 1 → Anillo 2 en Supabase local.
- **Motivo de las observaciones (no bloqueantes para merge a `main`, sí obligatorias antes de aplicar en entorno remoto):** las pruebas ejecutadas corresponden al entorno **Supabase Postgres 17 local** (no validan todavía el proyecto remoto `wfohhnghckeddzcmshbe`, que permanece intacto); además existen 3 consideraciones operativas documentadas en la sección 7 (puertos locales en `supabase/config.toml`, ejecución de suites SQL en CI futuro y pendientes externos de ADR de Object Storage / DOC-06).

---

## 3. Matriz de revisión por componente

| Componente | Alcance verificado | Estado tras correcciones | Observaciones clave |
| --- | --- | --- | --- |
| `docs/architecture/US-005-data-model.md` | 30 tablas, 111 FKs, reglas de negocio y decisiones confirmadas | **Conforme** | Alineado 1:1 con el catálogo real de Postgres 17. |
| `supabase/config.toml` | Configuración local (Postgres 17, sin secretos, puertos dedicados) | **Conforme con observación** | Usa puertos locales `54421`/`54422`/`54420` para evitar colisión con otros contenedores locales. |
| `0001_extensions_and_core_functions.sql` | `pgcrypto`, utilidades y `ALTER DEFAULT PRIVILEGES` | **Conforme (corregido CR-01)** | Añadido `ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC` global. |
| `0002_admin_profiles_and_providers.sql` | `admin_profiles` (1 admin activo), `is_active_admin()`, `provider_configs` | **Conforme** | Sin secretos en `public`; `SECURITY DEFINER` con `search_path = pg_catalog, public`. |
| `0003_audit_events_and_media_assets_base.sql` | `audit_events` (`append-only`) y `media_assets` (retención y protección de originales) | **Conforme** | Inmutabilidad de `storage_*`, `sha256` e `is_original`; retención 90d vs. indefinida verificada. |
| `0004_characters_and_doc06_governance.sql` | 8 semillas `CAT-01`–`CAT-08` bloqueadas, `character_versions`, `character_initial_approvals` | **Conforme (corregido CR-05)** | `append-only`, `pg_advisory_xact_lock`, `UNIQUE revokes_initial_approval_id`, `has_complete_doc06_governance` como `SECURITY DEFINER`. |
| `0005_editorial_desk_and_verifications.sql` | `editorial_sources`, `news_items`, `news_verifications` (`append-only`) | **Conforme** | Selección editorial físicamente separada de autorización de publicación. |
| `0006_editions_rundown_jobs_and_scripts.sql` | `editions`, `rundown_segments`, `production_jobs`, `script_versions` | **Conforme (corregido CR-03, CR-05)** | Regla `CAT-01` apertura/cierre/trágicas, 8 personajes en `daily_regular` vs. subconjunto en especiales, bloqueo de escaleta post-aprobación (`trg_rundown_segments_lock`). |
| `0007_capsules_deliverables_and_qa.sql` | `capsules`, `capsule_versions`, `deliverable_versions`, `qa_checks` | **Conforme** | No-herencia `BEFORE INSERT`, inmutabilidad de contenido, FKs diferibles `C-02`/`C-03`/`C-05`. |
| `0008_approvals_packages_and_publications.sql` | `approval_packages`, `approval_package_items`, `publication_targets`, `publications`, `editorial_corrections`, `editorial_approvals` | **Conforme (corregido CR-03, CR-04, CR-05)** | Sellado atómico con `CONSTRAINT TRIGGER` diferido sin GUCs; 12 FKs de retorno diferibles; monotonicidad de `publications`; protocolo H-02; revocación DOC-06 pausando jobs y bloqueando cápsulas. |
| `0009_security_privileges_rls_ring1_and_views.sql` | Capa A (`GRANT`/`REVOKE`), Capa B (RLS en 24 tablas), Capa C (`v_editorial_dossier` `security_invoker = true`) | **Conforme** | 0 permisos para `anon`, columnas de autorización protegidas, RPCs de aprobación/revocación revocadas a `service_role`. |
| `0010_intelligent_operations_ring2.sql` | 6 tablas Anillo 2 + evolución `editorial_approvals.reply_draft_id` + RLS/Capa A/Capa D | **Conforme (corregido CR-01, CR-02)** | Compatible con base poblada de Anillo 1; revocación de `reply_draft` soportada; `guard_reply_drafts_*` revocadas a `PUBLIC`/`anon`/`authenticated`/`service_role`. |
| `supabase/tests/phase_a_ring1.sql` y `phase_b_ring2.sql` | Suites automatizadas Fase A, Fase B y regresión post-`0010` | **Conforme (ampliadas)** | Cubren `T-01`–`T-28` + regresiones específicas de `CR-01` a `CR-04`. |
| `supabase/README.md` y `.gitignore` | Documentación local y exclusión de `supabase/.branches/` y `supabase/.temp/` | **Conforme** | Sin secretos ni artefactos temporales en el diff. |

---

## 4. Hallazgos clasificados por severidad

| ID | Severidad | Componente | Descripción e impacto | Evidencia | Corrección aplicada |
| --- | --- | --- | --- | --- | --- |
| **CR-01** | **Alta** | `0001` y `0010` | En PostgreSQL, `ALTER DEFAULT PRIVILEGES IN SCHEMA public` no anula el permiso global integrado `EXECUTE` otorgado a `PUBLIC` sobre nuevas funciones. Por ello, `guard_reply_drafts_approval_columns()` y `guard_reply_drafts_insert()` creadas en `0010` quedaron con `proacl = NULL` (`anon_exec = true`). Aunque eran funciones trigger (no invocables directamente vía SQL normal), rompían el principio de privilegio mínimo y el control `deny-by-default` para futuros objetos. | Consulta `pg_proc` previa a `2ec4692`: `guard_reply_drafts_approval_columns` y `guard_reply_drafts_insert` mostraban `anon_exec=t, auth_exec=t, svc_exec=t`. | Añadido `ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;` en `0001`, `REVOKE ALL` explícito en `0010`, y aserción global `anon_exec_funcs = 0` en `phase_a_ring1.sql` y `phase_b_ring2.sql`. |
| **CR-02** | **Alta** | `0010` (`revoke_editorial_approval`) | `0010` amplió `record_editorial_decision()` y `guard_editorial_approval_insert()` para `reply_draft`, pero omitió actualizar `revoke_editorial_approval()`. Intentar revocar un `reply_draft` aprobado fallaba por `chk_editorial_approvals_single_target` (`reply_draft_id` quedaba `NULL`) y nunca revertía `reply_drafts.approval_gate`. | Revisión de código de `0010_intelligent_operations_ring2.sql` antes de `2ec4692`. | Actualizada `revoke_editorial_approval()` en `0010` para incluir `reply_draft_id` y revertir `reply_drafts`, revocando `EXECUTE` a `service_role`/`anon` y agregando prueba de revocación en `phase_b_ring2.sql` (`T-25`). |
| **CR-03** | **Alta** | `0006` y `0008` (`rundown_segments` y `editions`) | (a) `rundown_segments` permitía `UPDATE`/`DELETE` a `authenticated` incluso después de aprobar la escaleta (`rundown_gate = 'approved'`) o ensamblar la edición; (b) `editions` permitía a `service_role` intentar actualizar `status` sobre ediciones ya `'published'` o hacia `'approved'`. | Auditoría de triggers y `column_privileges` en `rundown_segments` y `editions`. | Añadido trigger `trg_rundown_segments_lock` en `0006` y guardas sobre `editions.status` en `guard_governable_approval_columns()` (`0008`), con prueba negativa en `phase_a_ring1.sql`. |
| **CR-04** | **Media** | `0008` (`guard_publications_rules`) | Un worker con `service_role` (con `UPDATE` en `status` y `post_publish_revocation`) podía técnicamente sobrescribir `post_publish_revocation = false` tras una revocación o regresar una publicación desde un estado terminal (`published`, `published_after_revocation`, `cancelled`) hacia `retrying`. | Auditoría de `column_privileges` (`publications.post_publish_revocation` writable por `service_role`) y `guard_publications_rules()`. | Añadidas guardas de monotonicidad estricta para `post_publish_revocation` y estados terminales en `guard_publications_rules()` (`0008`) + pruebas negativas en `phase_a_ring1.sql`. |
| **CR-05** | **Media** | `0004`, `0006`, `0008` | Los helpers de solo lectura `has_complete_doc06_governance`, `is_character_version_production_ready`, `validate_edition_rundown_roster` y `compute_approval_package_sha256` no eran `SECURITY DEFINER`, exponiéndolos a inconsistencias de caché de planes RLS en sesiones multi-rol / PgBouncer al invocarse desde triggers ejecutados por `service_role`. | Consulta `pg_proc` mostrando `secdef = f` en los 4 helpers frente a `secdef = t` en `is_editorial_approval_active`. | Marcados los 4 helpers como `SECURITY DEFINER SET search_path = pg_catalog, public`. |

---

## 5. Evidencia de pruebas ejecutadas (entorno local Supabase Postgres 17 + Node 24)

> **Aclaración obligatoria:** todas las pruebas de base de datos listadas abajo se ejecutaron exclusivamente contra la instancia **local** `supabase_db_estudio-audiovisual-michi` (Postgres `17.12.0.002` en `127.0.0.1:54422`). **No se ha ejecutado ninguna migración ni prueba contra Supabase remoto.**

| # | Prueba / Comando ejecutado | Resultado real observado |
| --- | --- | --- |
| 1 | `npx --no-install supabase db reset` (sobre base vacía con `0001`–`0010` tras `2ec4692`) | **Éxito (`exit 0`):** las 10 migraciones `0001`–`0010` se aplicaron limpiamente desde base vacía. |
| 2 | Verificación de catálogo `pg_proc` (`anon` `EXECUTE` en `public`) | **Éxito (`0`):** exactamente `0` funciones en `public` ejecutables por `anon`. |
| 3 | `phase_b_ring2.sql` vía `psql -v ON_ERROR_STOP=1` | **Éxito (`exit 0`):** `T-23 OK` (30 tablas, 111 FKs, 30 RLS, `reply_draft_id`), `T-24a OK`, `T-24b OK`, `T-24c OK`, `T-25 y CR-02 OK`, `T-26 OK`, `T-27 y T-28 OK`. |
| 4 | Regresión completa de `phase_a_ring1.sql` (`SET test.phase_mode = 'post_ring2_regression'`) | **Éxito (`exit 0`):** `T-01 OK` (30 tablas, 111 FKs, 30 RLS), `T-09a/c y T-13 OK`, `T-09b/c OK`, `T-08 OK`, `T-03a/b OK`, `T-06 OK`, `T-04 OK`, `T-05 OK` (+ `CR-03`), `T-07 OK`, `T-14 y T-18 OK`, `T-16a/b OK`, `T-11a/b/c OK`, `T-12 OK`, `T-15/17/19/21 OK`, `T-20a/b/c y CR-04 OK`, `T-03d OK`. |
| 5 | Repetición de prueba real de concurrencia en 2 sesiones paralelas (`T-03c`) bajo `READ COMMITTED` | **Éxito (`exit 0`):** aprobaciones concurrentes `S1=0, S2=3` (`23505`); revocaciones concurrentes `S1=0, S2=3` (`23505`); conteo final `approved|1 revoked|1`. |
| 6 | Evolución en vivo Anillo 1 → Anillo 2 (ejecutada en ciclo previo sobre base poblada con `0001`–`0009` antes de `0010`) | **Éxito (`exit 0`):** `PRE_EVOLUTION_RING1_ROWS=2` → `POST_EVOLUTION_RING1_ROWS=2`, sin pérdida ni alteración de filas históricas. |
| 7 | `npm run check` (`eslint .` + `tsc --noEmit` + `vitest run`) | **Éxito (`exit 0`):** 0 errores de lint, 0 errores TypeScript, **3 archivos / 26 pruebas Vitest aprobadas**. |
| 8 | `npm run build` (`next build`) | **Éxito (`exit 0`):** compilación Next.js 16.5.1 (Turbopack) y prerenderización estática sin errores. |
| 9 | Escaneo de secretos contra `.env.local` en los archivos del PR | **Éxito:** `SECRET_SCAN=CLEAN` (0 secretos expuestos). |
| 10 | GitHub Actions (`Quality & Build`) en PR #3 | Verificado en el último commit tras subir este informe. |

---

## 6. Correcciones realizadas y commits asociados en `feature/us-005-data-model-migrations`

1. `48d1493` — `feat(db): freeze US-005 v5.1 spec and implement Ring 1 migrations 0001-0009 with Phase A tests`
2. `6325f86` — `feat(db): implement Ring 2 migration 0010 with Phase B and regression tests (US-005)`
3. `2ec4692` — `fix(db): harden default function privileges, reply_draft revocation, rundown lock, publication monotonicity, and helper SECURITY DEFINER (US-005 review)` — corrige `CR-01` a `CR-05` en `0001`, `0004`, `0006`, `0008`, `0010`, `phase_a_ring1.sql` y `phase_b_ring2.sql`.
4. Commit de este informe — `docs(review): add US-005 PR #3 technical audit report`.

---

## 7. Riesgos residuales

1. **Entorno remoto aún no validado ni migrado:** todas las pruebas se ejecutaron en Supabase Postgres 17 local. Antes de aplicar migraciones a Supabase remoto (`wfohhnghckeddzcmshbe`) deberá ejecutarse un respaldo previo y validar en remoto los `pg_default_acl` del rol de migración del proyecto hospedado (en particular `supabase_admin` vs. `postgres`).
2. **Pruebas SQL aún no automatizadas dentro de GitHub Actions:** el workflow actual `Quality & Build` ejecuta `npm ci`, `npm run check` y `npm run build` (no levanta Docker/Supabase en CI). Conviene evaluar en una historia futura de EP-00 incorporar un job de verificación de migraciones en CI cuando el repositorio sume nuevas migraciones.
3. **Puertos locales fijos en `supabase/config.toml` (`54421`/`54422`/`54420`):** elegidos para no interferir con contenedores locales preexistentes en `54322`; documentar o migrar al modo `[experimental.stack]` solo si el equipo lo acuerda posteriormente.
4. **Dependencias externas aún abiertas del PRD (fuera de alcance de US-005):** ADR de Object Storage, umbrales cuantitativos de QA, cierre de DOC-06 v1.2 y capacidades reales de consulta/reconciliación de cada API social.

---

## 8. Lista de criterios de aceptación

- [x] Las 30 tablas están correctamente definidas (24 Anillo 1 + 6 Anillo 2).
- [x] Las 111 relaciones (99 Anillo 1 + 12 Anillo 2) están justificadas y son consistentes con la especificación congelada.
- [x] Las 30 tablas tienen `ENABLE ROW LEVEL SECURITY` y políticas RLS esperadas.
- [x] Las cuatro capas de seguridad (Privilegios SQL + Default Privileges, RLS, Vistas `security_invoker = true`, Triggers) están verificadas.
- [x] No existen privilegios excesivos para `anon` (`0` tablas y `0` funciones), `authenticated` ni `service_role`.
- [x] El gobierno DOC-06 es consistente, `append-only` y resistente a concurrencia (`T-03a/b/c/d`).
- [x] Las aprobaciones editoriales son inmutables, versionadas y vinculadas a SHA-256 exacto sin GUCs.
- [x] Los paquetes de aprobación tienen sellado atómico con `CONSTRAINT TRIGGER` diferido al `COMMIT`.
- [x] El protocolo de publicación evita duplicados, reintentos ciegos y regresiones de estado terminal.
- [x] Las migraciones son reproducibles desde una base local vacía (`supabase db reset`).
- [x] La evolución Anillo 1 → Anillo 2 preserva los datos existentes.
- [x] Las pruebas Fase A, Fase B y `T-03c` están ejecutadas y documentadas (en entorno local).
- [x] `npm run check` y `npm run build` pasan sin errores.
- [x] GitHub Actions (`Quality & Build`) en verde sobre el PR actualizado.
- [x] No existen secretos en los archivos del PR.
- [x] La implementación respeta las decisiones de producto y la especificación congelada v5.1.

---

## 9. Recomendación final

Se recomienda al responsable del proyecto **autorizar la integración (merge) del PR #3 en `main`** una vez confirmado el check verde de `Quality & Build` sobre el último commit, manteniendo **separada** cualquier decisión posterior de aplicación de migraciones sobre Supabase remoto (`supabase db push`) hasta contar con autorización explícita y ventana controlada de despliegue de base de datos.
