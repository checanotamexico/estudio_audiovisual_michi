# PEND-20-03 — Preparación de la Auditoría de Consumidores Externos previa a Migración `0020`

| Campo | Valor |
| --- | --- |
| **Ticket** | `TICKET-PEND2003-PREP-01` |
| **Dependencia** | Etapa 0 cerrada; Etapa 1 cerrada documentalmente (`US-020-SQL-CHANGE-PROPOSAL.md` v7.0 / AG-020-07); `PEND-20-03` aprobada |
| **Fecha** | 2026-12-15 |
| **Rama aislada** | `feature/prd-reconciliation-and-external-consumers-audit-prep` |
| **SHA base verificado (`origin/main`)** | `be34c59e44ea69317723413f867e4ccb512ccd57` |
| **Entorno remoto de referencia (NO modificado)** | Supabase `wfohhnghckeddzcmshbe` · Vercel equipo `michis2` / proyecto `estudio_audiovisual_michi` |
| **Rol del documento** | Insumo preparatorio de inventario y checklist. **No ejecuta la auditoría remota, no aplica cambios y no emite dictámenes de auditoría, severidades ni cierres** (los dictámenes corresponden exclusivamente a DeepSeek + Hector Manuel). |

---

## 1. Propósito y alcance

Antes de autorizar y aplicar la futura migración `0020` de US-020 sobre el proyecto remoto de Supabase (`wfohhnghckeddzcmshbe`), `PEND-20-03` requiere inventariar qué código dentro del repositorio y qué consumidores potenciales fuera del repositorio dependen de las RPCs, tablas, columnas y reglas que `0020` creará o endurecerá:

- **Revocación de DML directo (`INSERT`, `UPDATE`, `DELETE`) sobre `public.rundown_segments`** para `PUBLIC`, `anon`, `authenticated` y `service_role`, sustituyéndolo por las 4 RPCs exclusivas para `authenticated`.
- **Creación de 6 nuevas RPCs** (`create_edition_rundown_segment`, `update_edition_rundown_segment`, `delete_edition_rundown_segment`, `reorder_edition_rundown_segments`, `get_edition_handoff_consistent_snapshot`, `create_next_script_version`).
- **Endurecimiento de RPCs compartidas de US-008** (`record_editorial_decision`, `revoke_editorial_approval`) para incorporar serialización Top-Down, ramas `edition_rundown` y `edition_proposal`, y corrección de `script_versions.lifecycle_status`.
- **Columna aditiva nullable** `public.rundown_segments.coverage_section_key` y ampliación de triggers/helpers (`validate_edition_rundown_roster`, `guard_rundown_segments_rules`, `guard_rundown_segments_lock`, `guard_governable_approval_columns` sobre `editions.target_duration_sec`, `edition_type` y `approved_character_codes`).

Este documento aporta únicamente los **insumos verificables en el repositorio** (en `origin/main` @ `be34c59e44ea69317723413f867e4ccb512ccd57`), la **identificación de consumidores potenciales externos** y el **checklist operativo** para ejecutar la auditoría previa a remoto.

---

## 2. Inventario de referencias en el repositorio (`be34c59`)

Escaneo de solo lectura sobre los **225 archivos** del árbol de trabajo en `origin/main` (excluyendo `node_modules/`, `.git/`, `.next/`), usando `Select-String -LiteralPath` (sin omisión de rutas dinámicas `[id]`/`[code]`).

### 2.1 Tabla resumen de coincidencias

| Término / Objeto tocado por `0020` | Total | `src/` | `supabase/migrations/` | `supabase/tests/` | `docs/` | Otros |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `create_edition_rundown_segment` | 0 | 0 | 0 | 0 | 0 | 0 |
| `update_edition_rundown_segment` | 0 | 0 | 0 | 0 | 0 | 0 |
| `delete_edition_rundown_segment` | 0 | 0 | 0 | 0 | 0 | 0 |
| `reorder_edition_rundown_segments` | 0 | 0 | 0 | 0 | 0 | 0 |
| `get_edition_handoff_consistent_snapshot` | 0 | 0 | 0 | 0 | 0 | 0 |
| `create_next_script_version` | 0 | 0 | 0 | 0 | 0 | 0 |
| `record_editorial_decision` | 98 | 10 | 12 | 55 | 21 | 0 |
| `revoke_editorial_approval` | 67 | 8 | 16 | 23 | 20 | 0 |
| `rundown_segments` | 88 | 13 | 41 | 16 | 18 | 0 |
| `coverage_section_key` | 0 | 0 | 0 | 0 | 0 | 0 |
| `target_duration_sec` | 18 | 0 | 3 | 14 | 1 | 0 |
| `script_versions` | 73 | 7 | 43 | 3 | 20 | 0 |
| `lifecycle_status` *(nota 1)* | 137 | 90 | 25 | 14 | 8 | 0 |
| `edition_rundown` | 30 | 2 | 22 | 3 | 3 | 0 |
| `edition_proposal` | 16 | 2 | 13 | 1 | 0 | 0 |
| `validate_edition_rundown_roster` *(contexto trigger)* | 9 | 0 | 6 | 0 | 3 | 0 |
| `guard_rundown_segments_rules` *(contexto trigger)* | 2 | 0 | 2 | 0 | 0 | 0 |
| `guard_rundown_segments_lock` *(contexto trigger)* | 2 | 0 | 2 | 0 | 0 | 0 |
| `guard_governable_approval_columns` *(contexto trigger)* | 14 | 0 | 10 | 0 | 4 | 0 |

> **Nota 1 (`lifecycle_status`):** El nombre de columna `lifecycle_status` existe en tres tablas distintas (`news_items`, `script_versions` y `studio_scenery_items`). En la sección 2.2 se aíslan específicamente las referencias correspondientes a `script_versions.lifecycle_status`.

### 2.2 Detalle por objeto en código (`src/`), migraciones (`supabase/migrations/`) y pruebas SQL (`supabase/tests/`)

#### A. 6 nuevas RPCs propuestas para `0020` y columna `rundown_segments.coverage_section_key`

- `create_edition_rundown_segment`: **0 coincidencias** en `be34c59`.
- `update_edition_rundown_segment`: **0 coincidencias** en `be34c59`.
- `delete_edition_rundown_segment`: **0 coincidencias** en `be34c59`.
- `reorder_edition_rundown_segments`: **0 coincidencias** en `be34c59`.
- `get_edition_handoff_consistent_snapshot`: **0 coincidencias** en `be34c59`.
- `create_next_script_version`: **0 coincidencias** en `be34c59`.
- `rundown_segments.coverage_section_key`: **0 coincidencias** en `be34c59`.

#### B. `record_editorial_decision`

- **Código de producción (`src/`):**
  - `src/lib/editorial/server.ts:828` — `client.rpc("record_editorial_decision", ...)` dentro de `executeEditorialDecision()` (cliente SSR `authenticated`). Comentario documental en `L713`.
  - `src/lib/scenery/server.ts:1452` — `client.rpc("record_editorial_decision", ...)` con `p_approval_scope: "scenery_version"` dentro de `executeSceneryApprovalDecision()` (cliente SSR `authenticated`). Comentario documental en `L1368`.
  - `src/app/api/admin/approvals/decisions/route.ts:13` — comentario de cabecera del endpoint que delega en `executeEditorialDecision()` (`L42`).
- **Pruebas TypeScript (`src/`):**
  - `src/lib/editorial/editorial-workflow.test.ts:179,509,544`
  - `src/lib/scenery/scenery.test.ts:369`
  - `src/lib/security/rls-audit.test.ts:154`
- **Migraciones (`supabase/migrations/`):**
  - `0008_approvals_packages_and_publications.sql:1101` (creación inicial)
  - `0009_security_privileges_rls_ring1_and_views.sql:114` (`REVOKE`/`GRANT EXECUTE`)
  - `0010_intelligent_operations_ring2.sql:349,769,774` (soporte `reply_draft` + ACL)
  - `0018_studio_environments_and_props.sql:602,1121,1126` (soporte `scenery_version` + locks + ACL; comentarios `L7,316,411,1105`)
- **Pruebas SQL (`supabase/tests/`):**
  - `phase3_b1_studio_audit.sql:290,304`
  - `phase_a_ring1.sql:134,138,462,487,534,545,572,627,635,641,646,694,728,817,921`
  - `phase_b_ring2.sql:78,198,348`
  - `us006_rls_security_audit.sql:200,367,505,689,796,805`
  - `us018_scenery_audit.sql:143,148,150,338,351,367,495,501,510,519,560`
  - `us018_scenery_concurrency_test.mjs:154,239,312,321,368,377`

#### C. `revoke_editorial_approval`

- **Código de producción (`src/`):**
  - `src/lib/editorial/server.ts:884` — `client.rpc("revoke_editorial_approval", ...)` dentro de `executeApprovalRevocation()` (cliente SSR `authenticated`). Comentario en `L855`.
  - `src/lib/scenery/server.ts:1544` — `client.rpc("revoke_editorial_approval", ...)` dentro de `executeSceneryApprovalRevocation()` (cliente SSR `authenticated`). Comentario en `L1469`.
  - `src/app/api/admin/approvals/revoke/route.ts:13` — comentario de cabecera del endpoint que delega en `executeApprovalRevocation()` (`L42`).
- **Pruebas TypeScript (`src/`):**
  - `src/lib/editorial/editorial-workflow.test.ts:249`
  - `src/lib/scenery/scenery.test.ts:436`
  - `src/lib/security/rls-audit.test.ts:155`
- **Migraciones (`supabase/migrations/`):**
  - `0008_approvals_packages_and_publications.sql:1128,1282`
  - `0009_security_privileges_rls_ring1_and_views.sql:115`
  - `0010_intelligent_operations_ring2.sql:376,537,770,775`
  - `0018_studio_environments_and_props.sql:632,850,1122,1127` (comentarios `L7,318,411,1105`)
- **Pruebas SQL (`supabase/tests/`):**
  - `phase_a_ring1.sql:135,801,809,838`
  - `phase_b_ring2.sql:79,354`
  - `us006_rls_security_audit.sql:201,697,829,833`
  - `us018_scenery_audit.sql:144,149,151,410,549`
  - `us018_scenery_concurrency_test.mjs:204,254,276`

#### D. `rundown_segments`

- **Código de producción (`src/`) — ÚNICAMENTE LECTURAS (`SELECT`), 0 escrituras (`INSERT`/`UPDATE`/`DELETE`):**
  - `src/lib/dossier/server.ts:498-500` — `.from("rundown_segments").select("id, edition_id, news_item_id").limit(500)` dentro de `listEditorialDossiers()`.
  - `src/lib/dossier/server.ts:826-831` — `.from("rundown_segments").select("id, edition_id, position, slot_role, section_key, news_item_id, character_version_id").eq("news_item_id", ...)` dentro de `getEditorialDossierDetail()`. Comentario de trazabilidad audiovisual en `L1094`.
  - `src/lib/dossier/updates-server.ts:423-425` — `.from("rundown_segments").select("id, edition_id, position, slot_role, section_key, news_item_id, character_version_id").eq("news_item_id", newsItemId)` dentro del detector de publicaciones afectadas por actualizaciones (`US-014`).
- **Pruebas TypeScript (`src/`):**
  - `src/lib/dossier/dossier-workflow.test.ts:115,139,714` (mock en memoria)
  - `src/lib/dossier/updates-workflow.test.ts:91,203` (mock en memoria)
  - `src/lib/dossier/verification-workflow.test.ts:85,198` (mock en memoria)
  - `src/lib/security/rls-audit.test.ts:20,185` (verifica lista de tablas RLS y política `rundown_segments_admin_delete` en `0012` — `0012` no se modifica en `0020`).
- **Migraciones (`supabase/migrations/`):**
  - `0006_editions_rundown_jobs_and_scripts.sql:59,80,84,88,91,232,238,250,298,353,358,382` (tabla, índices, `validate_edition_rundown_roster`, `guard_rundown_segments_rules`, `guard_rundown_segments_lock`)
  - `0007_capsules_deliverables_and_qa.sql:7` (FK `capsules.rundown_segment_id ON DELETE RESTRICT`)
  - `0008_approvals_packages_and_publications.sql:1435,1553,1559,1570` (joins en validadores de entregables/publicaciones)
  - `0009_security_privileges_rls_ring1_and_views.sql:65-66,137,198` (grants actuales `SELECT, INSERT, UPDATE, DELETE` a `authenticated` y `SELECT, INSERT` a `service_role` — objetivo de endurecimiento `REVOKE` en `0020`)
  - `0010_intelligent_operations_ring2.sql:693`
  - `0012_rls_security_hardening.sql:193-208` (políticas explícitas `select`/`insert`/`update`/`delete`)
  - `0018_studio_environments_and_props.sql:1051`
- **Pruebas SQL (`supabase/tests/`) — ÚNICOS DML DIRECTOS EN EL REPO:**
  - `phase_a_ring1.sql:495,504,513,522,529,541,550,559,567` (8 `INSERT` y 1 `DELETE` directos)
  - `phase_b_ring2.sql:178,182,187` (3 `INSERT` directos)
  - `us006_rls_security_audit.sql:338,342,348` (3 `INSERT` directos en fixtures)

#### E. `editions.target_duration_sec`

- **Código de producción (`src/`):** **0 referencias** a `target_duration_sec`.
  - Consultas existentes sobre la tabla `editions` en `src/` (todas `SELECT` sin incluir `target_duration_sec`):
    - `src/lib/dossier/server.ts:1213-1215` — `.from("editions").select("id, code, title, broadcast_date, status")`
    - `src/lib/dossier/updates-server.ts:449-451` — `.from("editions").select("id, code, title, broadcast_date, status")`
    - `src/lib/editorial/server.ts:367-371` — `.from("editions").select("id, code, title, edition_type, broadcast_date, status, proposal_gate, approved_final_version_id")`
    - `src/lib/editorial/server.ts:1047-1052` — `.from("editions").select("id, code, title, edition_type, broadcast_date, status, proposal_gate, approved_final_version_id")`
- **Migraciones (`supabase/migrations/`):**
  - `0006_editions_rundown_jobs_and_scripts.sql:13` (`editions.target_duration_sec int NOT NULL DEFAULT 900 CHECK (target_duration_sec > 0)`)
  - `0006_editions_rundown_jobs_and_scripts.sql:71` (`rundown_segments.target_duration_sec`)
  - `0009_security_privileges_rls_ring1_and_views.sql:61` (`GRANT UPDATE (..., target_duration_sec, ...) ON public.editions`)
- **Pruebas SQL (`supabase/tests/`):**
  - `phase_a_ring1.sql:495,504,513,522,529,541,559,567` (columna homónima en `rundown_segments`)
  - `phase_b_ring2.sql:178,182,187` (columna homónima en `rundown_segments`)
  - `us006_rls_security_audit.sql:338,342,348` (columna homónima en `rundown_segments`)

#### F. `script_versions` y `script_versions.lifecycle_status`

- **Código de producción (`src/`) — ÚNICAMENTE LECTURAS (`SELECT`), 0 escrituras:**
  - `src/lib/dossier/server.ts:1221-1224` — `.from("script_versions").select("id, edition_id, version_number, lifecycle_status, approval_gate")` (mapeado a `lifecycleStatus` en `L1309`).
  - `src/lib/dossier/updates-server.ts:453-455` — `.from("script_versions").select("id, edition_id, version_number, lifecycle_status, approval_gate")`.
- **Pruebas TypeScript (`src/`):**
  - `src/lib/dossier/dossier-workflow.test.ts:119,151,156` (`lifecycle_status: "awaiting_approval"`)
  - `src/lib/dossier/updates-workflow.test.ts:95,225,230` (`lifecycle_status: "approved"`)
  - `src/lib/security/rls-audit.test.ts:21`
- **Migraciones (`supabase/migrations/`) específicas de `script_versions.lifecycle_status`:**
  - `0006_editions_rundown_jobs_and_scripts.sql:149-150` (`CHECK (lifecycle_status IN ('draft', 'awaiting_approval', 'approved', 'correction_requested', 'superseded'))`)
  - `0008_approvals_packages_and_publications.sql:1191-1194,1387` (`record_editorial_decision` actualiza a `'approved'`/`'correction_requested'`; `revoke_editorial_approval` omite actualizar `lifecycle_status`)
  - `0009_security_privileges_rls_ring1_and_views.sql:68-69` (`GRANT UPDATE (lifecycle_status) ON public.script_versions TO authenticated, service_role`)
  - `0010_intelligent_operations_ring2.sql:440-443,643`
  - `0018_studio_environments_and_props.sql:754-757,991`
- **Pruebas SQL (`supabase/tests/`):**
  - `phase_a_ring1.sql:576`, `phase_b_ring2.sql:190`, `us006_rls_security_audit.sql:359` (`INSERT` de fixture en `script_versions`).

#### G. Scopes `edition_rundown` y `edition_proposal`

- **Código de producción (`src/`):**
  - `src/lib/editorial/types.ts:13` — `"edition_proposal"` en `EDITORIAL_APPROVAL_SCOPES`.
  - `src/lib/editorial/types.ts:14` — `"edition_rundown"` en `EDITORIAL_APPROVAL_SCOPES`.
  - Ambos scopes son aceptados por `recordEditorialDecisionSchema` (`src/lib/editorial/validation.ts`) y despachados vía `POST /api/admin/approvals/decisions` → `executeEditorialDecision()` → `client.rpc("record_editorial_decision", ...)`.
- **Pruebas TypeScript (`src/`):**
  - `src/lib/editorial/editorial-workflow.test.ts:200` (simulación de `edition_id` en mock de `record_editorial_decision`).
- **Migraciones (`supabase/migrations/`):**
  - `0008_approvals_packages_and_publications.sql:178,595,689-690,779,788,1151,1174,1180`
  - `0010_intelligent_operations_ring2.sql:114,160,252-253,400,423,429`
  - `0018_studio_environments_and_props.sql:153,437,568-569,708,732,738`
- **Pruebas SQL (`supabase/tests/`):**
  - `phase_a_ring1.sql:487` (`edition_proposal`) y `534,545,572` (`edition_rundown`).

---

## 3. Endpoints/APIs y Server Actions del repositorio que consumen esas RPCs o tablas

El repositorio contiene **43 archivos de ruta HTTP** bajo `src/app/api/**` (`41` en `/api/admin/**`, `1` en `/api/auth/**`, `1` en `/api/cron/**`) y **7 archivos de Server Actions** bajo `src/app/**`.

### 3.1 Endpoints HTTP (`/api/**`) con consumo directo o indirecto de objetos tocados por `0020`

| Endpoint HTTP | Archivo y línea (handler) | Servicio invocado (`src/lib/**`) | RPC / Tabla tocada por `0020` (archivo:línea) | Operación | Cliente Supabase |
| --- | --- | --- | --- | --- | --- |
| `GET /api/admin/approvals` | `src/app/api/admin/approvals/route.ts:11,17` | `getApprovalDashboardSnapshot` (`src/lib/editorial/server.ts`) | `editions` (`L367`), `editorial_approvals` (`L373`) | `SELECT` | SSR `authenticated` |
| `POST /api/admin/approvals/decisions` | `src/app/api/admin/approvals/decisions/route.ts:15,42` | `executeEditorialDecision` (`src/lib/editorial/server.ts`) | RPC `record_editorial_decision` (`L828`); scopes `edition_proposal`, `edition_rundown`, `script_version`, etc. | `RPC` (`EXECUTE`) | SSR `authenticated` |
| `POST /api/admin/approvals/revoke` | `src/app/api/admin/approvals/revoke/route.ts:15,42` | `executeApprovalRevocation` (`src/lib/editorial/server.ts`) | RPC `revoke_editorial_approval` (`L884`) | `RPC` (`EXECUTE`) | SSR `authenticated` |
| `POST /api/admin/publications/authorize` | `src/app/api/admin/publications/authorize/route.ts:17,46` | `executeGuardedPublicationAuthorization` (`src/lib/editorial/server.ts`) | `editions` (`L1047`), `editorial_approvals` (`L1060,1067,1178,1182`) | `SELECT` (+ `INSERT publications`) | SSR `authenticated` |
| `POST /api/admin/scenery/[code]/approvals` | `src/app/api/admin/scenery/[code]/approvals/route.ts:14,58` | `executeSceneryApprovalDecision` (`src/lib/scenery/server.ts`) | RPC `record_editorial_decision` (`L1452`, scope `'scenery_version'`) | `RPC` (`EXECUTE`) | SSR `authenticated` |
| `POST /api/admin/scenery/[code]/approvals/revoke` | `src/app/api/admin/scenery/[code]/approvals/revoke/route.ts:14,54` | `executeSceneryApprovalRevocation` (`src/lib/scenery/server.ts`) | `editorial_approvals` (`L1500`), RPC `revoke_editorial_approval` (`L1544`) | `SELECT` + `RPC` (`EXECUTE`) | SSR `authenticated` |
| `GET /api/admin/dossiers` | `src/app/api/admin/dossiers/route.ts:13,17` | `listEditorialDossiers` (`src/lib/dossier/server.ts`) | `rundown_segments` (`L498`) | `SELECT` | SSR `authenticated` |
| `GET /api/admin/dossiers/[id]` | `src/app/api/admin/dossiers/[id]/route.ts:8,16` | `getEditorialDossierDetail` (`src/lib/dossier/server.ts`) | `rundown_segments` (`L826`), `editions` (`L1213`), `script_versions` (`L1221`, incluye `lifecycle_status`) | `SELECT` | SSR `authenticated` |
| `POST /api/admin/dossiers/[id]/updates` | `src/app/api/admin/dossiers/[id]/updates/route.ts:14,45` | `monitorDossierForUpdates` (`src/lib/dossier/updates-server.ts`) | `rundown_segments` (`L423`), `editions` (`L449`), `script_versions` (`L453`, incluye `lifecycle_status`) | `SELECT` | SSR `authenticated` |

### 3.2 Server Actions (`src/app/admin/**/actions.ts`) con consumo indirecto de objetos tocados por `0020`

| Server Action | Archivo y línea | Servicio invocado | RPC / Tabla tocada por `0020` | Operación |
| --- | --- | --- | --- | --- |
| `recordEditorialDecisionAction` | `src/app/admin/aprobaciones/actions.ts:75,93` | `executeEditorialDecision` (`src/lib/editorial/server.ts:828`) | RPC `record_editorial_decision` | `RPC` (`EXECUTE`) |
| `revokeEditorialApprovalAction` | `src/app/admin/aprobaciones/actions.ts:126,144` | `executeApprovalRevocation` (`src/lib/editorial/server.ts:884`) | RPC `revoke_editorial_approval` | `RPC` (`EXECUTE`) |
| `recordSceneryDecisionAction` | `src/app/admin/escenarios/actions.ts:331,341` | `executeSceneryApprovalDecision` (`src/lib/scenery/server.ts:1452`) | RPC `record_editorial_decision` (`'scenery_version'`) | `RPC` (`EXECUTE`) |
| `revokeSceneryApprovalAction` | `src/app/admin/escenarios/actions.ts:364,374` | `executeSceneryApprovalRevocation` (`src/lib/scenery/server.ts:1544`) | RPC `revoke_editorial_approval` | `RPC` (`EXECUTE`) |
| `monitorDossierUpdateAction` | `src/app/admin/expedientes/actions.ts:542,572` | `monitorDossierForUpdates` (`src/lib/dossier/updates-server.ts:423,449,453`) | `rundown_segments`, `editions`, `script_versions` | `SELECT` |

### 3.3 Endpoints HTTP del repositorio verificados SIN consumo de objetos de `0020`

- `/api/auth/logout` (`src/app/api/auth/logout/route.ts:5`) — solo `signOutCurrentSession()`.
- `/api/admin/session` (`src/app/api/admin/session/route.ts:13`) — solo `admin_profiles` vía `getAdminAuthContext()`.
- `/api/cron/news-research` (`src/app/api/cron/news-research/route.ts:24,67`) → `executeScheduledNewsResearchRun()` (`src/lib/news/worker.ts:15-22`, único punto en producción que instancia `createSupabaseAdminClient()` con `service_role`) → `executeNewsResearchRun()` (`src/lib/news/server.ts`): accede únicamente a `editorial_sources`, `news_items`, `provider_configs`, `production_jobs`, `news_source_fetch_logs`, `cost_ledger` y `audit_events`. **No consulta ni escribe en `rundown_segments`, `editions`, `script_versions` ni invoca `record_editorial_decision`/`revoke_editorial_approval`.**
- `/api/admin/news/**` (`route.ts`, `evaluate`, `evaluation-weights`, `runs`, `sources`, `sources/[id]`) — operan sobre `news_items`, `editorial_sources`, `news_editorial_evaluations`, `editorial_evaluation_weight_configs`, `news_source_fetch_logs`, `production_jobs`, `cost_ledger`, `audit_events`.
- `/api/admin/rundown/coverage` y `/api/admin/rundown/policy` — operan sobre `editorial_section_coverage_policies`, `rundown_coverage_proposals`, `news_items`, `news_editorial_evaluations`, `editorial_dossiers`, `provider_configs`, `cost_ledger`, `audit_events` (US-013; **no consultan ni escriben en `rundown_segments` ni `editions`**).
- `/api/admin/dossiers/[id]/(claims|corrections|evidences|sources|verifications|verify|versions|updates/[proposalId]/decide)` y `/api/admin/dossiers/(update-policy|verification-policy)` — operan sobre tablas de expediente, verificaciones y propuestas de actualización (sin DML ni consulta sobre `rundown_segments`, `editions` ni `script_versions`).
- `/api/admin/characters/**` y `/api/admin/media-assets/**` — operan sobre `characters`, `character_versions`, `character_initial_approvals`, `media_assets`, `provider_configs`, `audit_events` y RPCs `record_character_initial_approval`/`revoke_character_initial_approval`.
- `/api/admin/scenery`, `/api/admin/scenery/[code]`, `activate`, `links`, `versions` — operan sobre `studio_scenery_items`, `studio_scenery_versions`, `studio_scenery_links`, `media_assets`, `characters`, `editorial_approvals` (`SELECT`), `audit_events`.

### 3.4 Hallazgo factual del inventario interno del repositorio

- **Escrituras directas sobre `rundown_segments` en `src/`:** **0** (todas las consultas en `src/` sobre `rundown_segments`, `editions` y `script_versions` son exclusivamente `SELECT`).
- **Escrituras directas sobre `rundown_segments` en el repositorio:** existen únicamente en **3 archivos de pruebas SQL** (`supabase/tests/phase_a_ring1.sql`, `supabase/tests/phase_b_ring2.sql` y `supabase/tests/us006_rls_security_audit.sql`).
- **Uso de `createSupabaseAdminClient()` (`service_role`) en `src/`:** restringido a un único módulo de producción (`src/lib/news/worker.ts:18`, invocado solo por `POST /api/cron/news-research`), el cual no interactúa con ninguno de los objetos modificados por `0020`.

---

## 4. Consumidores potenciales fuera del repositorio a auditar antes de aplicar `0020` en `wfohhnghckeddzcmshbe`

Los siguientes consumidores potenciales **no se pueden descartar únicamente leyendo el código fuente de este repositorio** y deben verificarse directamente contra la infraestructura y cuentas del proyecto antes de aplicar `0020` en `wfohhnghckeddzcmshbe`:

| ID | Categoría de consumidor potencial externo | Evidencia en el repositorio (`be34c59`) | Riesgo potencial frente a `0020` | Estado de verificación |
| --- | --- | --- | --- | --- |
| **EXT-01** | **Supabase Edge Functions desplegadas en `wfohhnghckeddzcmshbe`** | No existe directorio `supabase/functions/` en el repo (`0` archivos). | Si existiera una Edge Function desplegada fuera de este repo que haga `INSERT`/`UPDATE`/`DELETE` directo en `rundown_segments` (con `service_role` o `authenticated`) o `UPDATE editions.target_duration_sec`, fallaría con `42501`. | **No evidenciado en repo; requiere verificación externa** (confirmar listado de Edge Functions activas en `wfohhnghckeddzcmshbe` justo antes de migrar). |
| **EXT-02** | **Cron jobs externos / `pg_cron` / Vercel Cron / GitHub Actions agendados** | Existe `POST /api/cron/news-research` (`CRON_SECRET`), pero **no existe `vercel.json`**, ni workflows con `schedule:`, ni jobs `pg_cron` en `supabase/migrations/`. | Cualquier cron externo o `pg_cron` en remoto que invoque RPCs editoriales o modifique `rundown_segments`/`editions`/`script_versions` podría quedar bloqueado por ACL/triggers de `0020`. | **No evidenciado en repo; requiere verificación externa** (revisar `cron.job` en Postgres remoto, Vercel Crons, schedulers externos y GitHub Actions). |
| **EXT-03** | **Workers externos de producción / render / scripts locales o de servidor usando `SUPABASE_SERVICE_ROLE_KEY` o conexión directa Postgres** | `src/lib/news/worker.ts` es el único worker en el repo y no toca tablas de `0020`. No hay scripts en `scripts/` ni `Dockerfile` en el repo. | Cualquier worker externo o script ad-hoc con `service_role` que inserte/actualice `rundown_segments` directamente dejará de tener permiso (`REVOKE INSERT, UPDATE, DELETE ... FROM service_role` → `42501`). | **No evidenciado en repo; requiere verificación externa** (auditar quién posee `SUPABASE_SERVICE_ROLE_KEY` y revisar actividad reciente en `pg_stat_statements` / logs de PostgREST). |
| **EXT-04** | **Otros proyectos Vercel o despliegues paralelos apuntando al mismo Supabase (`wfohhnghckeddzcmshbe`)** | En el repo no hay `.vercel/project.json` ni referencias a otros proyectos. *(Nota contextual: en consulta de solo lectura previa del equipo Vercel `michis2` figuraba un segundo proyecto `estudio_michinoticiero` además de `estudio_audiovisual_michi`.)* | Si otro proyecto/entorno (preview antiguo o proyecto hermano `estudio_michinoticiero`) apunta a `wfohhnghckeddzcmshbe` y ejecuta código incompatible o DML directo en `rundown_segments`, podría fallar o generar conflictos. | **No evidenciado en repo; requiere verificación externa** (verificar variables `NEXT_PUBLIC_SUPABASE_URL` de todos los proyectos/entornos en Vercel `michis2`). |
| **EXT-05** | **Dashboards externos, herramientas BI, clientes SQL, automatizaciones no-code (n8n, Make, Zapier) o webhooks de Supabase** | No hay configuración de webhooks, Zapier, n8n, Retool ni BI en el repo. | Webhooks de BD (`supabase_functions.http_request` / `pg_net`), flujos n8n/Zapier o paneles externos que escriban en `rundown_segments` o `editions` o consuman `editorial_approvals` / `script_versions.lifecycle_status`. | **No evidenciado en repo; requiere verificación externa** (revisar Database Webhooks en Supabase Dashboard, triggers personalizados en `public` y herramientas externas del equipo). |
| **EXT-06** | **Integraciones externas de proveedores IA / redes / mensajería** | `.env.example` solo declara variables de Supabase; `src/lib/providers/voice.ts` es dry-run sin llamadas de red; no hay conectores activos de Gmail, WhatsApp ni redes sociales en `src/`. *(En Vercel existen nombres de secretos `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `GEMINI_API_KEY`, pero no se leen en `src/`.)* | Ninguna integración en `src/` consume objetos de `0020`; falta confirmar que no haya un servicio externo consumiendo directamente la BD o las APIs de Supabase con esas credenciales. | **No evidenciado en repo; requiere verificación externa**. |
| **EXT-07** | **Scripts de operación manual, respaldos, réplicas lógicas o procesos DBA** | No hay directorio `scripts/` en el repo; `supabase/config.toml` solo configura entorno local. | Scripts de respaldo/restauración, semillas manuales o consultas operativas que dependan de `GRANT INSERT/UPDATE/DELETE` sobre `rundown_segments` o del esquema exacto de columnas sin `coverage_section_key` (p. ej., `INSERT INTO rundown_segments VALUES (...)` sin lista explícita de columnas). | **No evidenciado en repo; requiere verificación externa**. |
| **EXT-08** | **Consumidores directos de PostgREST / API REST de Supabase (`/rest/v1/rundown_segments`, `/rest/v1/rpc/...`)** | Solo el panel Next.js de este repo está evidenciado en código. | Cualquier cliente HTTP externo (Postman, script Python/Node, bot, app móvil) que llame a `POST/PATCH/DELETE /rest/v1/rundown_segments` pasará a recibir `42501` tras `0020` y deberá migrar a las 4 RPCs. | **No evidenciado en repo; requiere verificación externa** (revisar logs de API/PostgREST en Supabase `wfohhnghckeddzcmshbe`). |

---

## 5. Checklist de auditoría previa a aplicación de `0020` en remoto (`wfohhnghckeddzcmshbe`)

> **Importante:** Todas las comprobaciones de este checklist son de **solo lectura**. No deben ejecutarse cambios ni aplicar `0020` hasta que todos los puntos hayan sido ejecutados, evidenciados y revisados por **DeepSeek + Hector Manuel**.

| ID | Qué verificar | Entorno objetivo | Permisos mínimos requeridos | Consulta / procedimiento sugerido (solo lectura) | Evidencia a conservar |
| --- | --- | --- | --- | --- | --- |
| **CHK-2003-01** | Confirmar versión exacta de migraciones aplicadas en remoto (`0001`–`0019`) y ausencia de drift manual en esquema `public`. | Supabase remoto `wfohhnghckeddzcmshbe` | Solo lectura (`supabase migration list --linked` / `db query --remote --read-only`) | `npx --no-install supabase migration list --linked` y consulta read-only sobre `supabase_migrations.schema_migrations` y conteo de tablas (`47`). | Salida literal de tabla de migraciones y conteo de tablas/políticas RLS con timestamp UTC. |
| **CHK-2003-02** | Inventariar filas existentes en tablas tocadas por `0020` (`editions`, `rundown_segments`, `script_versions`, `editorial_approvals`) para detectar datos que violarían nuevas reglas (`daily_regular <> 900s`, `rundown_segments` huérfanos/no contiguos, `script_versions` con `lifecycle_status` desfasado tras revocación). | Supabase remoto `wfohhnghckeddzcmshbe` | Solo lectura (`--read-only`) | `SELECT count(*) ...` y consultas agregadas de integridad sobre `editions`, `rundown_segments`, `script_versions`, `editorial_approvals` (sin exponer datos sensibles). | Reporte agregado de conteos y verificación de 0 filas conflictivas (o plan de saneamiento previo aprobado). |
| **CHK-2003-03** | Auditar privilegios efectivos actuales (`relacl` / `proacl` / `pg_auth_members`) de `rundown_segments`, `editions`, `script_versions`, `record_editorial_decision` y `revoke_editorial_approval` en remoto. | Supabase remoto `wfohhnghckeddzcmshbe` | Solo lectura (`--read-only`) | Consulta sobre `pg_class`, `pg_proc`, `aclexplode(...)`, `information_schema.role_table_grants` y `pg_auth_members`. | Snapshot JSON/texto de ACLs previas ("antes") para diff contra estado posterior a `0020`. |
| **CHK-2003-04** | Revisar actividad reciente en `pg_stat_statements` y logs de PostgREST/API para detectar llamadas reales a `rundown_segments`, `editions`, `script_versions`, `record_editorial_decision` y `revoke_editorial_approval`. | Supabase remoto `wfohhnghckeddzcmshbe` (Dashboard Logs + Postgres read-only) | Lectura de logs / observabilidad en Supabase | Filtrar logs de PostgREST por `/rest/v1/rundown_segments`, `/rest/v1/editions`, `/rest/v1/script_versions`, `/rest/v1/rpc/record_editorial_decision`, `/rest/v1/rpc/revoke_editorial_approval` (últimos 7–30 días) y consultar `pg_stat_statements` (si está habilitada). | Exportación de consultas/rutas observadas, user-agents/roles emisores y confirmación de ausencia de clientes desconocidos. |
| **CHK-2003-05** | Confirmar listado de Supabase Edge Functions, Database Webhooks (`supabase_functions` / triggers personalizados) y tareas `pg_cron` (`cron.job`) en remoto. | Supabase remoto `wfohhnghckeddzcmshbe` | Lectura en Dashboard / CLI `functions list` / SQL `--read-only` | `npx --no-install supabase functions list` + consulta read-only de `pg_trigger` (triggers no esperados en `public`) y `cron.job` (si `pg_cron` existe). | Salida literal del listado de funciones, webhooks y jobs programados (esperado: 0 consumidores incompatibles). |
| **CHK-2003-06** | Verificar roles de base de datos, sesiones activas (`pg_stat_activity`) y usuarios/clientes conectados con `service_role` o `postgres`. | Supabase remoto `wfohhnghckeddzcmshbe` | Solo lectura (`--read-only`) | Consulta read-only de `pg_roles` (no del sistema) y `pg_stat_activity` (`usename`, `application_name`, `state`, `client_addr` redactado si aplica). | Listado de `application_name` y roles activos observados. |
| **CHK-2003-07** | Verificar todos los proyectos de Vercel en el equipo `michis2` (`estudio_audiovisual_michi` y `estudio_michinoticiero`) y comprobar qué proyecto/entorno apunta a `wfohhnghckeddzcmshbe` y si existen Cron Jobs o integraciones configuradas. | Vercel equipo `michis2` | Lectura (`get_project`, `list_deployments`, `filter_project_envs` con `decrypt=false` / Dashboard) | Revisar configuración de proyectos, despliegues activos, Cron Jobs y nombres de variables de entorno (sin descifrar secretos) en `estudio_audiovisual_michi` y `estudio_michinoticiero`. | Registro del mapeo proyecto Vercel → URL Supabase (confirmando si `estudio_michinoticiero` comparte o no `wfohhnghckeddzcmshbe`) y lista de Crons. |
| **CHK-2003-08** | Verificar existencia de schedulers externos invocando `POST /api/cron/news-research` o cualquier otro endpoint del panel. | Vercel Logs + configuración externa del propietario (cron/GitHub/servicio externo) | Lectura de runtime logs y confirmación del propietario | Revisar runtime logs de Vercel para `/api/cron/*` y confirmar con Hector Manuel si existe algún cron externo activo. | Captura/resumen de invocaciones observadas y declaración del propietario sobre schedulers externos. |
| **CHK-2003-09** | Inventariar tenedores de `SUPABASE_SERVICE_ROLE_KEY` y cadenas de conexión directas Postgres (equipos locales, CI/CD, servicios terceros, n8n/Zapier). | Operación / GitHub Secrets / Vercel / cuentas del propietario | Consulta de inventario (sin leer ni exponer valores de secretos) | Confirmar lista de sistemas donde está cargada `SUPABASE_SERVICE_ROLE_KEY` (nombres de servicios/secretos únicamente). | Tabla firmada de tenedores de `service_role` y confirmación de que ninguno escribe en `rundown_segments`. |
| **CHK-2003-10** | Verificar que ningún flujo de GitHub Actions (`.github/workflows/**`) ni entornos/deployments externos ejecuten migraciones o scripts contra remoto sin autorización. | GitHub `checanotamexico/estudio_audiovisual_michi` | Lectura de repo y Actions | Inspeccionar `.github/workflows/*.yml`, GitHub Environments y webhooks del repositorio. | Confirmación literal de workflows activos (`ci.yml` y `supabase-migrations.yml`, ambos sin conexión a remoto). |
| **CHK-2003-11** | Comprobar compatibilidad hacia atrás de despliegues en producción durante la ventana de migración (orden despliegue BD `0020` vs despliegue app US-020). | Plan de liberación (Supabase remoto + Vercel `estudio_audiovisual_michi`) | Solo planificación / revisión | Verificar que el código actualmente en producción (`be34c59`) solo hace `SELECT` en `rundown_segments`/`editions`/`script_versions` y llama `record_editorial_decision`/`revoke_editorial_approval` con firmas compatibles. | Nota de compatibilidad verificada en §2–§3 de este documento, sujeta a revisión de DeepSeek + Hector Manuel. |
| **CHK-2003-12** | Verificar respaldo previo / punto de recuperación antes de autorizar la aplicación de `0020` en remoto. | Supabase remoto `wfohhnghckeddzcmshbe` | Lectura de backups en Supabase Dashboard | Confirmar disponibilidad de respaldo reciente (automático o manual) y plan de reversión/mitigación de `0020` antes de la ventana de cambio. | ID/timestamp del último respaldo confirmado y referencia al plan de rollback revisado. |

---

## 6. Declaración de límites y estado

- Este documento fue elaborado inicialmente sobre `be34c59e44ea69317723413f867e4ccb512ccd57` como insumo preparatorio previo a la migración `0020`.
- **Actualización operativa (2026-12-15):**
  - Con autorización expresa del propietario del proyecto, la migración `0020_scripts_and_rundown_editorial.sql` (integrada en PR #36, `9e972d5`) fue aplicada sobre Supabase remoto (`wfohhnghckeddzcmshbe`), quedando las migraciones `0001`–`0020` 100% alineadas entre `main` y remoto.
  - **Resolución de `EXT-04` / `CHK-2003-07`:** el propietario confirmó el 2026-12-15 que el proyecto hermano en Vercel **`estudio_michinoticiero` fue eliminado**, despejando el riesgo de escrituras paralelas desde otro proyecto Vercel contra `wfohhnghckeddzcmshbe`.
  - Los controles operativos periódicos restantes (`EXT-01..03`, `EXT-05..08`: revisión de logs de PostgREST, Edge Functions, tenedores de `SUPABASE_SERVICE_ROLE_KEY` y backups/restauración) quedan integrados al cierre operativo de Etapa 8 (`DR-09`).
