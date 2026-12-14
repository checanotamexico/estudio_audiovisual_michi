# US-005 · Especificación Congelada — Modelo de Datos Inicial (v5.1)

- **Estado:** **CONGELADO — Aprobado formalmente como especificación de referencia** (2026-12-13)
- **Proyecto:** checanotamexico/estudio_audiovisual_michi
- **Versión congelada:** 5.1
- **Rama base de referencia:** main (63b8c76 — US-001 y US-002 integradas)
- **Referencia funcional:** PRD_Estudio_El_Michinoticiero_v0.6 + decisiones confirmadas del propietario del producto
---

## 0. Matriz de cambios v5 → v5.1 y dictamen de hallazgos

| Hallazgo | Corrección aplicada en v5.1 | Ubicación en v5.1 | Dictamen documental |
| --- | --- | --- | --- |
| **H-01 · Concurrencia DOC-06** | Serialización transaccional obligatoria en `record_character_initial_approval()` (`SELECT ... FROM characters FOR UPDATE` → `character_versions FOR UPDATE` en orden determinista) + `pg_advisory_xact_lock(hashtextextended(character_version_id \|\| ':' \|\| review_area, 0))` en el trigger `BEFORE INSERT ON character_initial_approvals`, impidiendo dos aprobaciones vigentes concurrentes bajo `READ COMMITTED` (`23505`). Se agrega prueba de concurrencia **`T-03c`**. | §6.2, §8.1 (`T-03c`) | **Resuelto en diseño** *(validación real pendiente en Supabase local)* |
| **H-02 · Carrera entre revocación y `fetch()`** | Se elimina la premisa de que una lectura local previa a `fetch()` elimine la carrera distribuida y **se prohíbe** que el worker declare `cancelled` por sí solo tras el `COMMIT` de `dispatching_http` ante una revocación. Se define el **`COMMIT` de `dispatch_claimed → dispatching_http`** como **punto de compromiso del despacho**: desde ese instante, cualquier revocación en ventana incierta, timeout o caída exige obligatoriamente **`reconciliation_required`** y prohíbe reintentos ciegos. Se actualizan **`T-20a`**, **`T-20b`** y **`T-20c`**. | §5.1, §5.2, §8.1 (`T-20a`, `T-20b`, `T-20c`) | **Resuelto en diseño** *(validación real pendiente en implementación)* |
| **H-03 · Revocación DOC-06** | Se formalizan: (1) fórmula de vigencia (`decision = 'approved'` sin fila `'revoked'` que la apunte), (2) índice único parcial `UNIQUE (revokes_initial_approval_id) WHERE NOT NULL` + locks deterministas anti-duplicado/concurrencia, (3) recálculo inmediato de `characters.initial_governance_complete` a `false` si se pierde un área obligatoria, (4) limpieza de `characters.active_version_id` a `NULL` (sin degradación silenciosa), y (5) pausa/bloqueo de `production_jobs`/`capsules` no publicadas y bloqueo de aprobación final y `publications` dependientes de esa versión. Se agrega prueba **`T-03d`**. | §6.3, §8.1 (`T-03c`, `T-03d`) | **Resuelto en diseño** *(validación real pendiente en Supabase local)* |
| **H-04 · Trazabilidad integral de FKs** | Se auditó y listó la totalidad de las **111 FKs** (**99 en Anillo 1 + 12 en Anillo 2**), comparando Catálogo ↔ Diagrama ER Mermaid ↔ Migraciones (`0002`–`0010`), identificando y corrigiendo todas las columnas FK y flechas de retorno faltantes en el diagrama ER de v5. | §2 (diagrama ER completo), §3.3 (Matriz integral de 111 FKs) | **Resuelto en diseño** *(100% de las 111 FKs alineadas entre secciones)* |
| **H-05 · Seguridad de `service_role` y privilegios por defecto** | Se corrige **`T-24b`** para evaluar RLS exclusivamente sobre roles sin `BYPASSRLS` (`anon` y `authenticated`, sin atribuir a RLS restricciones sobre `service_role`); se agrega **`T-24c`** para validar triggers de Capa D frente a `service_role` en Anillo 2; se añade **`ALTER DEFAULT PRIVILEGES`** (deny-by-default en tablas, secuencias y funciones) en `0001` y su verificación explícita en `T-09a`. | §4.1, §4.2, §4.4, §7.1 (`0001`, `0009`, `0010`), §8.1 (`T-09a`, `T-09b`, `T-11a`), §8.2 (`T-24a`, `T-24b`, `T-24c`) | **Resuelto en diseño** *(validación real pendiente en Supabase local)* |

---

## 1. Inventario definitivo de tablas por anillo (sin cambios — 30 tablas MVP)

| Anillo | Etapa PRD (§13) | Conteo | Tablas en esquema `public` |
| --- | --- | --- | --- |
| **Anillo 1 — MVP Núcleo Editorial y Audiovisual** | Etapas 1, 2 y 3 | **24 tablas** | **Identidad y config (2):** `admin_profiles`, `provider_configs`<br>**Auditoría y biblioteca (2):** `audit_events`, `media_assets`<br>**Personajes y DOC-06 (3):** `characters`, `character_versions`, `character_initial_approvals`<br>**Mesa editorial y correcciones (4):** `editorial_sources`, `news_items`, `news_verifications`, `editorial_corrections`<br>**Ediciones, guiones y producción (6):** `editions`, `rundown_segments`, `script_versions`, `production_jobs`, `capsules`, `capsule_versions`<br>**Entregables y QA (2):** `deliverable_versions`, `qa_checks`<br>**Gobierno y publicación (5):** `approval_packages`, `approval_package_items`, `editorial_approvals`, `publication_targets`, `publications` |
| **Anillo 2 — MVP Operación Inteligente** | Etapa 4 | **6 tablas** | `cost_ledger`, `publication_metrics_snapshots`, `audience_interactions`, `reply_drafts`, `notifications`, `backup_records` |
| **Total MVP** | Etapas 1–4 | **30 tablas** | 24 (Anillo 1) + 6 (Anillo 2) en `public` (+ `auth.users` administrada por Supabase Auth) |
| **Anillo 3 — Futuro / Fuera del MVP** | Etapa 5 y §4.3 | **0 tablas** | Google Drive (diferido, solo lectura futura), Multi-programa (`FR-35`), Monetización (`FR-36`), Colaboradores multiusuario (§3/§4.2) |

---

## 2. Diagrama entidad-relación completo y verificado (30 tablas MVP + `auth.users` + 111 FKs)

Todas las columnas `FK` de las 30 tablas (incluyendo las 10 columnas FK exclusivas de `editorial_approvals`, las FKs de auditoría `created_by`/`updated_by`, todas las FKs de activos y todas las flechas de retorno de aprobación vigente) aparecen representadas de forma explícita y 1:1 con la matriz de §3.3.

```mermaid
erDiagram
    AUTH_USERS ||--o| ADMIN_PROFILES : "auth_user_id"
    ADMIN_PROFILES ||--o{ PROVIDER_CONFIGS : "updated_by"
    ADMIN_PROFILES ||--o{ AUDIT_EVENTS : "actor_id"
    ADMIN_PROFILES ||--o{ MEDIA_ASSETS : "created_by"
    ADMIN_PROFILES ||--o{ CHARACTERS : "created_by"
    ADMIN_PROFILES ||--o{ CHARACTER_VERSIONS : "created_by"
    ADMIN_PROFILES ||--o{ CHARACTER_INITIAL_APPROVALS : "decided_by"
    ADMIN_PROFILES ||--o{ EDITORIAL_SOURCES : "created_by"
    ADMIN_PROFILES ||--o{ NEWS_VERIFICATIONS : "verified_by_admin_id"
    ADMIN_PROFILES ||--o{ EDITIONS : "created_by"
    ADMIN_PROFILES ||--o{ SCRIPT_VERSIONS : "created_by"
    ADMIN_PROFILES ||--o{ EDITORIAL_APPROVALS : "decided_by"
    ADMIN_PROFILES ||--o{ PUBLICATION_TARGETS : "updated_by"
    ADMIN_PROFILES ||--o{ PUBLICATIONS : "created_by"
    ADMIN_PROFILES ||--o{ BACKUP_RECORDS : "verified_by"

    CHARACTERS ||--o{ CHARACTER_VERSIONS : "character_id"
    CHARACTERS }o--o| CHARACTER_VERSIONS : "active_version_id"
    CHARACTERS ||--o{ CHARACTER_INITIAL_APPROVALS : "character_id"
    CHARACTER_VERSIONS ||--o{ CHARACTER_INITIAL_APPROVALS : "character_version_id"
    CHARACTER_INITIAL_APPROVALS ||--o| CHARACTER_INITIAL_APPROVALS : "revokes_initial_approval_id"
    CHARACTER_VERSIONS ||--o{ CHARACTER_VERSIONS : "parent_version_id"
    CHARACTERS ||--o{ MEDIA_ASSETS : "character_id"

    EDITORIAL_SOURCES ||--o{ NEWS_ITEMS : "source_id"
    EDITORIAL_SOURCES ||--o{ NEWS_VERIFICATIONS : "source_id"
    NEWS_ITEMS ||--o{ NEWS_VERIFICATIONS : "news_item_id"
    NEWS_ITEMS ||--o{ MEDIA_ASSETS : "news_item_id"
    NEWS_ITEMS ||--o{ RUNDOWN_SEGMENTS : "news_item_id"
    NEWS_ITEMS ||--o{ EDITORIAL_CORRECTIONS : "news_item_id"

    EDITIONS ||--o{ RUNDOWN_SEGMENTS : "edition_id"
    EDITIONS ||--o{ SCRIPT_VERSIONS : "edition_id"
    EDITIONS ||--o{ PRODUCTION_JOBS : "edition_id"
    EDITIONS ||--o{ CAPSULES : "edition_id"
    EDITIONS ||--o{ DELIVERABLE_VERSIONS : "edition_id"
    EDITIONS }o--o| DELIVERABLE_VERSIONS : "approved_final_version_id"
    EDITIONS ||--o{ APPROVAL_PACKAGES : "edition_id"
    EDITIONS ||--o{ MEDIA_ASSETS : "edition_id"

    CHARACTER_VERSIONS ||--o{ RUNDOWN_SEGMENTS : "character_version_id y cameo"
    RUNDOWN_SEGMENTS ||--o| CAPSULES : "rundown_segment_id"
    CAPSULES ||--o{ CAPSULE_VERSIONS : "capsule_id"
    CAPSULES }o--o| CAPSULE_VERSIONS : "active_version_id"
    CAPSULE_VERSIONS ||--o{ CAPSULE_VERSIONS : "parent_version_id"
    SCRIPT_VERSIONS ||--o{ SCRIPT_VERSIONS : "parent_version_id"
    SCRIPT_VERSIONS ||--o{ CAPSULE_VERSIONS : "script_version_id"
    SCRIPT_VERSIONS ||--o{ DELIVERABLE_VERSIONS : "script_version_id"
    CHARACTER_VERSIONS ||--o{ CAPSULE_VERSIONS : "character_version_id"

    PROVIDER_CONFIGS ||--o{ PRODUCTION_JOBS : "provider_config_id"
    CAPSULES ||--o{ PRODUCTION_JOBS : "capsule_id"
    PRODUCTION_JOBS ||--o{ MEDIA_ASSETS : "produced_by_job_id"
    PRODUCTION_JOBS ||--o{ NEWS_VERIFICATIONS : "verified_by_job_id"
    PRODUCTION_JOBS ||--o{ SCRIPT_VERSIONS : "produced_by_job_id"
    PRODUCTION_JOBS ||--o{ CAPSULE_VERSIONS : "produced_by_job_id"
    PRODUCTION_JOBS ||--o{ DELIVERABLE_VERSIONS : "produced_by_job_id"
    PRODUCTION_JOBS ||--o{ QA_CHECKS : "production_job_id"
    PRODUCTION_JOBS ||--o{ PUBLICATIONS : "dispatch_job_id"

    MEDIA_ASSETS ||--o{ MEDIA_ASSETS : "parent_asset_id"
    MEDIA_ASSETS ||--o{ CHARACTER_VERSIONS : "visual voice model_3d"
    MEDIA_ASSETS ||--o{ CAPSULE_VERSIONS : "scene voice video"
    MEDIA_ASSETS ||--o{ DELIVERABLE_VERSIONS : "master thumbnail subtitle"
    MEDIA_ASSETS ||--o{ QA_CHECKS : "evidence_asset_id"
    MEDIA_ASSETS ||--o{ PUBLICATIONS : "evidence y manual_takedown"

    DELIVERABLE_VERSIONS ||--o{ DELIVERABLE_VERSIONS : "parent y source_newscast"
    CAPSULE_VERSIONS ||--o{ QA_CHECKS : "capsule_version_id"
    DELIVERABLE_VERSIONS ||--o{ QA_CHECKS : "deliverable_version_id"

    APPROVAL_PACKAGES ||--o{ APPROVAL_PACKAGE_ITEMS : "package_id"
    CAPSULE_VERSIONS ||--o{ APPROVAL_PACKAGE_ITEMS : "capsule_version_id"
    DELIVERABLE_VERSIONS ||--o{ APPROVAL_PACKAGE_ITEMS : "deliverable_version_id"

    NEWS_ITEMS ||--o{ EDITORIAL_APPROVALS : "news_item_id"
    NEWS_ITEMS }o--o| EDITORIAL_APPROVALS : "selection_approval_id"
    EDITIONS ||--o{ EDITORIAL_APPROVALS : "edition_id"
    EDITIONS }o--o| EDITORIAL_APPROVALS : "proposal y rundown_approval_id"
    CHARACTER_VERSIONS ||--o{ EDITORIAL_APPROVALS : "character_version_id"
    CHARACTER_VERSIONS }o--o| EDITORIAL_APPROVALS : "approval_id"
    SCRIPT_VERSIONS ||--o{ EDITORIAL_APPROVALS : "script_version_id"
    SCRIPT_VERSIONS }o--o| EDITORIAL_APPROVALS : "approval_id"
    CAPSULE_VERSIONS ||--o{ EDITORIAL_APPROVALS : "capsule_version_id"
    CAPSULE_VERSIONS }o--o| EDITORIAL_APPROVALS : "approval_id"
    DELIVERABLE_VERSIONS ||--o{ EDITORIAL_APPROVALS : "deliverable_version_id"
    DELIVERABLE_VERSIONS }o--o| EDITORIAL_APPROVALS : "final_approval_id"
    APPROVAL_PACKAGES ||--o{ EDITORIAL_APPROVALS : "approval_package_id"
    APPROVAL_PACKAGES }o--o| EDITORIAL_APPROVALS : "approval_id"
    QA_CHECKS ||--o{ EDITORIAL_APPROVALS : "qa_check_id"
    QA_CHECKS }o--o| EDITORIAL_APPROVALS : "exception_approval_id"
    EDITORIAL_CORRECTIONS ||--o{ EDITORIAL_APPROVALS : "editorial_correction_id"
    EDITORIAL_CORRECTIONS }o--o| EDITORIAL_APPROVALS : "approval_id"
    EDITORIAL_APPROVALS ||--o| EDITORIAL_APPROVALS : "revokes_approval_id"

    PUBLICATION_TARGETS ||--o{ PUBLICATIONS : "target_id"
    DELIVERABLE_VERSIONS ||--o{ PUBLICATIONS : "deliverable_version_id"
    EDITORIAL_APPROVALS ||--o{ PUBLICATIONS : "final y revocation_approval_id"
    PUBLICATIONS ||--o{ EDITORIAL_CORRECTIONS : "affected_publication_id"

    PROVIDER_CONFIGS ||--o{ COST_LEDGER : "provider_config_id"
    EDITIONS ||--o{ COST_LEDGER : "edition_id"
    CAPSULE_VERSIONS ||--o{ COST_LEDGER : "capsule_version_id"
    PRODUCTION_JOBS ||--o{ COST_LEDGER : "production_job_id"
    PUBLICATIONS ||--o{ PUBLICATION_METRICS_SNAPSHOTS : "publication_id"
    PUBLICATIONS ||--o{ AUDIENCE_INTERACTIONS : "publication_id"
    AUDIENCE_INTERACTIONS ||--o{ REPLY_DRAFTS : "interaction_id"
    CHARACTER_VERSIONS ||--o{ REPLY_DRAFTS : "character_version_id"
    REPLY_DRAFTS ||--o{ EDITORIAL_APPROVALS : "reply_draft_id Anillo 2"
    REPLY_DRAFTS }o--o| EDITORIAL_APPROVALS : "approval_id Anillo 2"
    EDITIONS ||--o{ NOTIFICATIONS : "edition_id"

    ADMIN_PROFILES {
        uuid id PK
        uuid auth_user_id UK
        text role
        text display_name
        boolean is_active
    }
    PROVIDER_CONFIGS {
        uuid id PK
        text capability
        text provider_code
        text integration_stage
        int priority_order
        uuid updated_by FK
    }
    AUDIT_EVENTS {
        bigint id PK
        timestamptz occurred_at
        text actor_type
        uuid actor_id FK
        text action
        text entity_type
        uuid entity_id
    }
    MEDIA_ASSETS {
        uuid id PK
        text asset_class
        boolean is_original
        uuid parent_asset_id FK
        uuid produced_by_job_id FK
        uuid edition_id FK
        uuid character_id FK
        uuid news_item_id FK
        uuid created_by FK
        text storage_provider
        text storage_key
        text sha256
        text retention_class
    }
    CHARACTERS {
        uuid id PK
        text code UK
        text name
        boolean is_opener_closer
        boolean can_present_tragic_news
        boolean initial_governance_complete
        uuid active_version_id FK
        uuid created_by FK
    }
    CHARACTER_VERSIONS {
        uuid id PK
        uuid character_id FK
        int version_number
        uuid parent_version_id FK
        uuid visual_ref_asset_id FK
        uuid voice_ref_asset_id FK
        uuid model_3d_asset_id FK
        text spec_sha256
        text approval_gate
        uuid approval_id FK
        uuid created_by FK
    }
    CHARACTER_INITIAL_APPROVALS {
        uuid id PK
        uuid character_id FK
        uuid character_version_id FK
        text review_area
        text decision
        uuid revokes_initial_approval_id FK
        uuid decided_by FK
        timestamptz decided_at
    }
    EDITORIAL_SOURCES {
        uuid id PK
        text slug UK
        text region_scope
        text reliability_tier
        uuid created_by FK
    }
    NEWS_ITEMS {
        uuid id PK
        uuid source_id FK
        boolean is_tragic
        text lifecycle_status
        text selection_gate
        uuid selection_approval_id FK
        text content_sha256
    }
    NEWS_VERIFICATIONS {
        uuid id PK
        uuid news_item_id FK
        uuid source_id FK
        text source_url
        timestamptz consulted_at
        text claim_type
        uuid verified_by_job_id FK
        uuid verified_by_admin_id FK
    }
    EDITORIAL_CORRECTIONS {
        uuid id PK
        uuid news_item_id FK
        uuid affected_publication_id FK
        text status
        text approval_gate
        uuid approval_id FK
    }
    EDITIONS {
        uuid id PK
        text code UK
        text edition_type
        date broadcast_date
        text proposal_gate
        uuid proposal_approval_id FK
        text rundown_gate
        uuid rundown_approval_id FK
        text status
        uuid approved_final_version_id FK
        uuid created_by FK
    }
    RUNDOWN_SEGMENTS {
        uuid id PK
        uuid edition_id FK
        int position
        text slot_role
        uuid news_item_id FK
        uuid character_version_id FK
        uuid cameo_character_version_id FK
        int target_duration_sec
    }
    SCRIPT_VERSIONS {
        uuid id PK
        uuid edition_id FK
        int version_number
        uuid parent_version_id FK
        text content_sha256
        text approval_gate
        uuid approval_id FK
        uuid produced_by_job_id FK
        uuid created_by FK
    }
    PRODUCTION_JOBS {
        uuid id PK
        uuid edition_id FK
        uuid capsule_id FK
        uuid provider_config_id FK
        text job_type
        text idempotency_key UK
        text status
        int attempt_count
    }
    CAPSULES {
        uuid id PK
        uuid edition_id FK
        uuid rundown_segment_id UK
        text status
        uuid active_version_id FK
    }
    CAPSULE_VERSIONS {
        uuid id PK
        uuid capsule_id FK
        int version_number
        uuid parent_version_id FK
        uuid script_version_id FK
        uuid character_version_id FK
        uuid scene_asset_id FK
        uuid voice_asset_id FK
        uuid video_asset_id FK
        uuid produced_by_job_id FK
        text content_sha256
        text approval_gate
        uuid approval_id FK
    }
    DELIVERABLE_VERSIONS {
        uuid id PK
        uuid edition_id FK
        text deliverable_kind
        text platform_channel
        int version_number
        uuid parent_version_id FK
        uuid source_newscast_version_id FK
        uuid script_version_id FK
        uuid master_asset_id FK
        uuid thumbnail_asset_id FK
        uuid subtitle_asset_id FK
        uuid produced_by_job_id FK
        text content_sha256
        text qa_status
        text approval_gate
        uuid final_approval_id FK
    }
    QA_CHECKS {
        uuid id PK
        uuid capsule_version_id FK
        uuid deliverable_version_id FK
        uuid production_job_id FK
        uuid evidence_asset_id FK
        text check_code
        text severity
        text result
        uuid exception_approval_id FK
    }
    APPROVAL_PACKAGES {
        uuid id PK
        uuid edition_id FK
        text package_sha256
        timestamptz sealed_at
        text approval_gate
        uuid approval_id FK
    }
    APPROVAL_PACKAGE_ITEMS {
        uuid id PK
        uuid package_id FK
        uuid capsule_version_id FK
        uuid deliverable_version_id FK
        int item_version_number
        text item_sha256
    }
    EDITORIAL_APPROVALS {
        uuid id PK
        text approval_scope
        uuid news_item_id FK
        uuid edition_id FK
        uuid character_version_id FK
        uuid script_version_id FK
        uuid capsule_version_id FK
        uuid deliverable_version_id FK
        uuid approval_package_id FK
        uuid qa_check_id FK
        uuid editorial_correction_id FK
        uuid reply_draft_id FK
        uuid revokes_approval_id FK
        text decision
        int target_version_number
        text target_sha256
        uuid decided_by FK
        timestamptz decided_at
    }
    PUBLICATION_TARGETS {
        uuid id PK
        text channel_code UK
        text platform
        int priority_order UK
        text integration_stage
        uuid updated_by FK
    }
    PUBLICATIONS {
        uuid id PK
        uuid deliverable_version_id FK
        uuid target_id FK
        uuid final_approval_id FK
        uuid revocation_approval_id FK
        uuid dispatch_job_id FK
        uuid evidence_asset_id FK
        uuid manual_takedown_evidence_asset_id FK
        uuid created_by FK
        text idempotency_key UK
        text status
    }
    COST_LEDGER {
        uuid id PK
        uuid provider_config_id FK
        uuid edition_id FK
        uuid capsule_version_id FK
        uuid production_job_id FK
        text process_type
        numeric cost_usd
    }
    PUBLICATION_METRICS_SNAPSHOTS {
        uuid id PK
        uuid publication_id FK
        timestamptz captured_at
        bigint views_count
    }
    AUDIENCE_INTERACTIONS {
        uuid id PK
        uuid publication_id FK
        text platform
        text external_comment_id
    }
    REPLY_DRAFTS {
        uuid id PK
        uuid interaction_id FK
        uuid character_version_id FK
        text reply_identity
        text approval_gate
        uuid approval_id FK
        boolean auto_send_prohibited
    }
    NOTIFICATIONS {
        uuid id PK
        uuid edition_id FK
        text channel
        text severity
        text status
    }
    BACKUP_RECORDS {
        uuid id PK
        text backup_scope
        text checksum_sha256
        text status
        uuid verified_by FK
        timestamptz restore_tested_at
    }
```

---

## 3. Catálogo de tablas y Matriz Integral de Trazabilidad de FKs (H-04)

### 3.1 Preservación del diccionario de v5
El catálogo de las **30 tablas MVP** (24 Anillo 1 + 6 Anillo 2), sus tipos de datos, `CHECK`s, índices y las definiciones de `character_initial_approvals`, `approval_packages` y `publications` se conservan íntegros respecto a v5, añadiendo las reglas de concurrencia/revocación DOC-06 (§6.2–§6.3), el protocolo revisado de `dispatching_http` (§5) y `ALTER DEFAULT PRIVILEGES` (§4.1).

### 3.2 Brechas detectadas en el diagrama ER de v5 y corregidas en v5.1
La auditoría 1:1 contra el catálogo detectó y corrigió en el diagrama ER de §2:
1. **8 flechas de retorno (`*_approval_id` → `editorial_approvals`)** que en v5 estaban solo en texto/atributo y no como relación explícita en el diagrama (`character_versions.approval_id`, `news_items.selection_approval_id`, `editions.(proposal_approval_id, rundown_approval_id)`, `script_versions.approval_id`, `capsule_versions.approval_id`, `deliverable_versions.final_approval_id`, `qa_checks.exception_approval_id`, `editorial_corrections.approval_id`, `reply_drafts.approval_id`).
2. **Columnas FK omitidas en bloques de atributos Mermaid de v5:** las 10 FKs exclusivas dentro de `EDITORIAL_APPROVALS`; `updated_by` en `PROVIDER_CONFIGS` y `PUBLICATION_TARGETS`; `created_by` en `MEDIA_ASSETS`, `CHARACTERS`, `CHARACTER_VERSIONS`, `EDITORIAL_SOURCES`, `EDITIONS`, `SCRIPT_VERSIONS` y `PUBLICATIONS`; `parent_version_id` en `CHARACTER_VERSIONS`, `SCRIPT_VERSIONS`, `CAPSULE_VERSIONS` y `DELIVERABLE_VERSIONS`; `source_newscast_version_id`, `script_version_id`, `master/thumbnail/subtitle_asset_id` y `produced_by_job_id` en `DELIVERABLE_VERSIONS`; `scene_asset_id`, `voice_asset_id`, `script_version_id`, `character_version_id`, `produced_by_job_id` en `CAPSULE_VERSIONS`; `voice_ref_asset_id` y `model_3d_asset_id` en `CHARACTER_VERSIONS`; `source_id`, `verified_by_job_id`, `verified_by_admin_id` en `NEWS_VERIFICATIONS`; `news_item_id`, `cameo_character_version_id` en `RUNDOWN_SEGMENTS`; `provider_config_id` en `PRODUCTION_JOBS`; `production_job_id`, `evidence_asset_id` en `QA_CHECKS`; `dispatch_job_id`, `evidence_asset_id` en `PUBLICATIONS`; `capsule_version_id`, `production_job_id` en `COST_LEDGER`.

### 3.3 Matriz Integral de Trazabilidad de las 111 FKs (Catálogo ↔ Diagrama ER ↔ Migraciones)

*(Conteo exacto: **99 FKs en Anillo 1** + **12 FKs en Anillo 2** = **111 FKs totales**; todas `ON DELETE RESTRICT`.)*

| # Tabla | Anillo | Tabla origen | Columna(s) FK → Tabla destino | N.º FKs | En ER (§2) | Migración y forma de creación |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | `admin_profiles` | `auth_user_id` → `auth.users(id)` | 1 | Sí | `0002` (`CREATE TABLE`) |
| 2 | 1 | `provider_configs` | `updated_by` → `admin_profiles(id)` | 1 | Sí | `0002` (`CREATE TABLE`) |
| 3 | 1 | `audit_events` | `actor_id` → `admin_profiles(id)` | 1 | Sí | `0003` (`CREATE TABLE`) |
| 4 | 1 | `media_assets` | `parent_asset_id` → `media_assets`, `created_by` → `admin_profiles`; `character_id` → `characters`, `news_item_id` → `news_items`, `edition_id` → `editions`, `produced_by_job_id` → `production_jobs` | 6 | Sí (6/6) | `0003` (2 en `CREATE`), `0004` (`character_id`), `0005` (`news_item_id`), `0006` (`edition_id`, `produced_by_job_id`) |
| 5 | 1 | `characters` | `created_by` → `admin_profiles`; `active_version_id` → `character_versions` | 2 | Sí (2/2) | `0004` (`created_by` en `CREATE`; `active_version_id` `ALTER DEFERRABLE`) |
| 6 | 1 | `character_versions` | `character_id` → `characters`, `parent_version_id` → `character_versions`, `visual_ref_asset_id` / `voice_ref_asset_id` / `model_3d_asset_id` → `media_assets`, `created_by` → `admin_profiles`; `approval_id` → `editorial_approvals` | 7 | Sí (7/7) | `0004` (6 en `CREATE`), `0008` (`approval_id` `ALTER DEFERRABLE`) |
| 7 | 1 | `character_initial_approvals` | `character_id` → `characters`, `character_version_id` → `character_versions`, `revokes_initial_approval_id` → `character_initial_approvals`, `decided_by` → `admin_profiles` | 4 | Sí (4/4) | `0004` (`CREATE TABLE`) |
| 8 | 1 | `editorial_sources` | `created_by` → `admin_profiles` | 1 | Sí | `0005` (`CREATE TABLE`) |
| 9 | 1 | `news_items` | `source_id` → `editorial_sources`; `selection_approval_id` → `editorial_approvals` | 2 | Sí (2/2) | `0005` (`source_id`), `0008` (`selection_approval_id` `ALTER DEFERRABLE`) |
| 10 | 1 | `news_verifications` | `news_item_id` → `news_items`, `source_id` → `editorial_sources`, `verified_by_admin_id` → `admin_profiles`; `verified_by_job_id` → `production_jobs` | 4 | Sí (4/4) | `0005` (3 en `CREATE`), `0006` (`verified_by_job_id` `ALTER`) |
| 11 | 1 | `editions` | `created_by` → `admin_profiles`; `approved_final_version_id` → `deliverable_versions`; `proposal_approval_id` y `rundown_approval_id` → `editorial_approvals` | 4 | Sí (4/4) | `0006` (`created_by`), `0007` (`approved_final_version_id` `ALTER DEFERRABLE`), `0008` (2 `ALTER DEFERRABLE`) |
| 12 | 1 | `rundown_segments` | `edition_id` → `editions`, `news_item_id` → `news_items`, `character_version_id` y `cameo_character_version_id` → `character_versions` | 4 | Sí (4/4) | `0006` (`CREATE TABLE`) |
| 13 | 1 | `script_versions` | `edition_id` → `editions`, `parent_version_id` → `script_versions`, `produced_by_job_id` → `production_jobs`, `created_by` → `admin_profiles`; `approval_id` → `editorial_approvals` | 5 | Sí (5/5) | `0006` (4 en `CREATE`), `0008` (`approval_id` `ALTER DEFERRABLE`) |
| 14 | 1 | `production_jobs` | `edition_id` → `editions`, `provider_config_id` → `provider_configs`; `capsule_id` → `capsules` | 3 | Sí (3/3) | `0006` (2 en `CREATE`), `0007` (`capsule_id` `ALTER`) |
| 15 | 1 | `capsules` | `edition_id` → `editions`, `rundown_segment_id` → `rundown_segments`; `active_version_id` → `capsule_versions` | 3 | Sí (3/3) | `0007` (2 en `CREATE`, `active_version_id` `ALTER DEFERRABLE`) |
| 16 | 1 | `capsule_versions` | `capsule_id` → `capsules`, `parent_version_id` → `capsule_versions`, `script_version_id` → `script_versions`, `character_version_id` → `character_versions`, `scene_asset_id` / `voice_asset_id` / `video_asset_id` → `media_assets`, `produced_by_job_id` → `production_jobs`; `approval_id` → `editorial_approvals` | 9 | Sí (9/9) | `0007` (8 en `CREATE`), `0008` (`approval_id` `ALTER DEFERRABLE`) |
| 17 | 1 | `deliverable_versions` | `edition_id` → `editions`, `parent_version_id` y `source_newscast_version_id` → `deliverable_versions`, `script_version_id` → `script_versions`, `master_asset_id` / `thumbnail_asset_id` / `subtitle_asset_id` → `media_assets`, `produced_by_job_id` → `production_jobs`; `final_approval_id` → `editorial_approvals` | 9 | Sí (9/9) | `0007` (8 en `CREATE`), `0008` (`final_approval_id` `ALTER DEFERRABLE`) |
| 18 | 1 | `qa_checks` | `capsule_version_id` → `capsule_versions`, `deliverable_version_id` → `deliverable_versions`, `production_job_id` → `production_jobs`, `evidence_asset_id` → `media_assets`; `exception_approval_id` → `editorial_approvals` | 5 | Sí (5/5) | `0007` (4 en `CREATE`), `0008` (`exception_approval_id` `ALTER DEFERRABLE`) |
| 19 | 1 | `approval_packages` | `edition_id` → `editions`; `approval_id` → `editorial_approvals` | 2 | Sí (2/2) | `0008` (`edition_id` en `CREATE`, `approval_id` `ALTER DEFERRABLE`) |
| 20 | 1 | `approval_package_items` | `package_id` → `approval_packages`, `capsule_version_id` → `capsule_versions`, `deliverable_version_id` → `deliverable_versions` | 3 | Sí (3/3) | `0008` (`CREATE TABLE`) |
| 21 | 1 | `editorial_approvals` | `decided_by` → `admin_profiles`, `revokes_approval_id` → `editorial_approvals`, 9 FKs exclusivas Anillo 1 (`news_item_id`, `edition_id`, `character_version_id`, `script_version_id`, `capsule_version_id`, `deliverable_version_id`, `approval_package_id`, `qa_check_id`, `editorial_correction_id`) *(+ `reply_draft_id` en Anillo 2 `0010`)* | 11 *(+1 en Anillo 2)* | Sí (12/12) | `0008` (11 en `CREATE`), `0010` (`reply_draft_id` `ALTER`) |
| 22 | 1 | `publication_targets` | `updated_by` → `admin_profiles` | 1 | Sí | `0008` (`CREATE TABLE`) |
| 23 | 1 | `publications` | `deliverable_version_id` → `deliverable_versions`, `target_id` → `publication_targets`, `dispatch_job_id` → `production_jobs`, `evidence_asset_id` y `manual_takedown_evidence_asset_id` → `media_assets`, `created_by` → `admin_profiles`; `final_approval_id` y `revocation_approval_id` → `editorial_approvals` | 8 | Sí (8/8) | `0008` (6 en `CREATE`, 2 `ALTER DEFERRABLE`) |
| 24 | 1 | `editorial_corrections` | `news_item_id` → `news_items`, `affected_publication_id` → `publications`; `approval_id` → `editorial_approvals` | 3 | Sí (3/3) | `0008` (2 en `CREATE`, `approval_id` `ALTER DEFERRABLE`) |
| 25 | 2 | `cost_ledger` | `provider_config_id` → `provider_configs`, `edition_id` → `editions`, `capsule_version_id` → `capsule_versions`, `production_job_id` → `production_jobs` | 4 | Sí (4/4) | `0010` (`CREATE TABLE`) |
| 26 | 2 | `publication_metrics_snapshots` | `publication_id` → `publications` | 1 | Sí | `0010` (`CREATE TABLE`) |
| 27 | 2 | `audience_interactions` | `publication_id` → `publications` | 1 | Sí | `0010` (`CREATE TABLE`) |
| 28 | 2 | `reply_drafts` | `interaction_id` → `audience_interactions`, `character_version_id` → `character_versions`; `approval_id` → `editorial_approvals` | 3 | Sí (3/3) | `0010` (2 en `CREATE`, `approval_id` `ALTER DEFERRABLE`) |
| 29 | 2 | `notifications` | `edition_id` → `editions` | 1 | Sí | `0010` (`CREATE TABLE`) |
| 30 | 2 | `backup_records` | `verified_by` → `admin_profiles` | 1 | Sí | `0010` (`CREATE TABLE`) |
| **Total** | — | **30 tablas** | **99 FKs en Anillo 1 (`0002`–`0008`) + 12 FKs en Anillo 2 (`0010`)** | **111** | **111/111** | **0 referencias adelantadas** |

---

## 4. Seguridad en 4 capas, privilegios por defecto y rol `service_role` (H-05)

### 4.1 Capa A — Privilegios SQL (`GRANT`/`REVOKE`) y `ALTER DEFAULT PRIVILEGES`
- **Aplica a:** `PUBLIC`, `anon`, `authenticated` y **`service_role`** (los privilegios SQL sí aplican a `service_role`, aunque tenga `BYPASSRLS`).
- **Prevención de permisos heredados en futuras tablas y funciones (migración `0001`):**
  - En Supabase, las plantillas por defecto pueden otorgar automáticamente `ALL` sobre nuevos objetos en `public`. Por ello `0001` debe ejecutar, para el rol dueño de las migraciones en `public`:
    - `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;`
    - `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;`
    - `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;`
  - Con ello, toda tabla, secuencia o función futura (de `0002`–`0010` y post-MVP) nace **denegada por defecto** hasta recibir sus `GRANT` mínimos explícitos.
- **Privilegios revocados explícitamente:**
  - `INSERT`/`UPDATE`/`DELETE` directo en `editorial_approvals`, `character_initial_approvals`, `approval_packages`, `approval_package_items` revocados a `PUBLIC`, `anon`, `authenticated` y `service_role`.
  - `UPDATE` en columnas de autorización (`*_gate`, `*_approval_id`, `approved_final_version_id`, `initial_governance_complete`) revocado a `authenticated` y `service_role`.
  - `EXECUTE` en `record_editorial_decision()`, `revoke_editorial_approval()`, `record_character_initial_approval()` y `revoke_character_initial_approval()` revocado a `PUBLIC`, `anon` y **`service_role`** (otorgado únicamente a `authenticated`).

### 4.2 Capa B — Políticas RLS en tablas (`ENABLE ROW LEVEL SECURITY`)
- **Aplica EXCLUSIVAMENTE a roles sin `BYPASSRLS` (`anon` y `authenticated`).**
- **Regla explícita sobre `service_role`:** `service_role` tiene `BYPASSRLS` en Supabase; por lo tanto **RLS NO restringe a `service_role`** ni debe atribuirse a RLS ninguna limitación sobre workers. Toda restricción sobre `service_role` pertenece exclusivamente a la **Capa A (`REVOKE`/`GRANT`)** y a la **Capa D (Triggers)**.
- `ENABLE ROW LEVEL SECURITY` obligatorio en las 24 tablas del Anillo 1 (`0009`) y 6 tablas del Anillo 2 (`0010`). `anon`: 0 políticas permisivas; `authenticated`: condicionado a `public.is_active_admin()`.

### 4.3 Capa C — Vistas `WITH (security_invoker = true)`
- `v_editorial_dossier` (y toda vista futura en `public`) declara `WITH (security_invoker = true)`, heredando privilegios SQL (Capa A) y políticas RLS (Capa B) de las tablas subyacentes bajo la identidad del invocador. `REVOKE ALL FROM PUBLIC, anon; GRANT SELECT TO authenticated, service_role;`.

### 4.4 Capa D — Triggers de integridad y autorización (activos incluso contra `service_role` / `BYPASSRLS`)
- Se ejecutan **siempre**, sin confiar en variables de sesión `app.*`:
  - `guard_editorial_approval_insert()` y `guard_character_initial_approval_insert()`: exigen `auth.role() = 'authenticated'`, `auth.uid() IS NOT NULL`, coincidencia exacta con `admin_profiles` activo, versión/hash exactos y reglas de dominio (`ERRCODE '42501'` contra `service_role`).
  - `guard_governable_approval_columns()`: exige `auth.role() = 'authenticated'`, `is_active_admin()`, transición permitida y existencia previa en `editorial_approvals`.
  - `enforce_append_only()`: bloquea `UPDATE`/`DELETE` en `editorial_approvals`, `character_initial_approvals`, `approval_package_items`, `audit_events` y `news_verifications`.
  - En Anillo 2 (`0010`), `reply_drafts` queda protegida por `guard_governable_approval_columns()`, `auto_send_prohibited GENERATED ALWAYS AS (true) STORED` y la prohibición en `guard_editorial_approval_insert()` de que `service_role` apruebe borradores.

---

## 5. Punto de compromiso del despacho HTTP y coordinación ante revocación (H-02)

### 5.1 Punto de compromiso y límites reales de las garantías
> [!CAUTION]
> **Límite distribuido insuperable (declarado sin ambigüedad):**
> 1. El **punto de compromiso del despacho** es el `COMMIT` de la transición `dispatch_claimed → dispatching_http` en PostgreSQL.
> 2. **Antes de ese `COMMIT`**, PostgreSQL garantiza atómicamente la cancelación (`cancelled`) sin emisión HTTP.
> 3. **Una vez confirmado `dispatching_http`:** confirmar el estado **no demuestra que el socket HTTP ya se abrió**, pero marca el instante a partir del cual el estado externo es **potencialmente incierto**. Comprobar la base de datos inmediatamente antes de `fetch()` **NO elimina la carrera** entre esa lectura y la llamada HTTP (una revocación puede confirmarse entre ambas instrucciones).
> 4. **Regla estricta de v5.1:** tras confirmar `dispatching_http`, **NO se permite declarar `cancelled` basándose únicamente en una comprobación local previa a `fetch()`**. Si ocurre una revocación después del `COMMIT` de `dispatching_http` y no existe confirmación verificable de la plataforma externa de que el post no se creó, el estado obligatorio es **`reconciliation_required`** y quedan **prohibidos los reintentos ciegos**.

### 5.2 Protocolo verificable de coordinación Worker ↔ Revocación

| Fase | Estado de `publications` | Garantía real de PostgreSQL | Regla ante revocación concurrente |
| --- | --- | --- | --- |
| **Pre-compromiso** | `prepared`, `authorized`, `retrying`, `error`, `dispatch_claimed` | **Fuerte (atómica en DB):** lock `FOR UPDATE` en `publications` serializa `revoke_editorial_approval()` frente a la transición `dispatch_claimed → dispatching_http`. Si la revocación gana el lock primero, la transición a `dispatching_http` falla y el worker aborta sin abrir socket. | Transición directa y segura a **`cancelled`** + cancelación de `production_jobs` pendientes. |
| **Compromiso de despacho** | `dispatching_http` *(con `dispatch_started_at` y `dispatch_fencing_token` único registrado al `COMMIT`)* | **Solo compromiso y trazabilidad** (DB ya no controla la red externa; el lock de DB se libera antes de cualquier I/O HTTP). | `revoke_editorial_approval()` registra `'revoked'` en `editorial_approvals`, fija `revocation_approval_id` y `revocation_requested_at = now()`, emite alerta `critical` y `audit_events`, y **no cambia `status` a `cancelled`**. |
| **Resolución post-compromiso** | Salida desde `dispatching_http` | Solo se permite salir a:<br>1) **`published` / `published_after_revocation`** si la API remota confirma creación (`external_post_id`).<br>2) **`cancelled`** **únicamente** si la API remota responde un rechazo determinista sin efecto secundario (p. ej. 400/401/403 documentado por contrato del canal) y existía revocación.<br>3) **`reconciliation_required`** en **cualquier otro caso** (revocación detectada tras `COMMIT` de `dispatching_http`, timeout, caída del worker, 5xx o error de red incierto). | **Prohibido reintentar ciegamente** y **prohibido auto-declarar `cancelled` por chequeo local**. Solo la reconciliación verificada contra la plataforma externa (o verificación manual documentada por el administrador) puede resolver `reconciliation_required`. |
| **Post-publicación** | `published` / `published_after_revocation` | Preserva `external_post_id`, `external_url`, `evidence_asset_id`, `post_publish_revocation = true`, cancela canales pendientes restantes y abre `editorial_corrections`. | Activa procedimiento de retiro manual con registro en `manual_takedown_evidence_asset_id` y `manual_takedown_recorded_at`. |

---

## 6. Paquetes sellados, concurrencia DOC-06 y revocación DOC-06 (H-01 y H-03)

### 6.1 Creación y sellado atómico de paquetes (conservado de v5)
`create_and_seal_approval_package(p_edition_id, p_items)` ejecuta en una única transacción (sin GUCs): `INSERT approval_packages (sealed_at = NULL)` → `INSERT approval_package_items` (validando versión/hash y `edition_id`) → `UPDATE approval_packages SET package_sha256, sealed_at = now()` (transición única `NULL → NOT NULL`) → verificación al `COMMIT` por `CONSTRAINT TRIGGER enforce_package_sealed_at_commit DEFERRABLE INITIALLY DEFERRED`.

### 6.2 Concurrencia DOC-06 (`character_initial_approvals`) (H-01)
Para impedir dos aprobaciones vigentes concurrentes bajo `READ COMMITTED` en la misma combinación `(character_version_id, review_area)` conservando el historial `append-only`:
1. **Orden determinista de bloqueo en `record_character_initial_approval()` y `revoke_character_initial_approval()`:**
   - Paso 1: `SELECT id FROM public.characters WHERE id = p_character_id FOR UPDATE;`
   - Paso 2: `SELECT id FROM public.character_versions WHERE id = p_character_version_id AND character_id = p_character_id FOR UPDATE;`
2. **Bloqueo transaccional a nivel de trigger (`BEFORE INSERT ON character_initial_approvals`):**
   - `PERFORM pg_advisory_xact_lock(hashtextextended(NEW.character_version_id::text || ':' || NEW.review_area, 0));`
   - Inmediatamente después, verifica en snapshot actualizado si ya existe una aprobación vigente (ver §6.3) para `(NEW.character_version_id, NEW.review_area)`. Si existe y `NEW.decision = 'approved'`, aborta determinísticamente con **`ERRCODE '23505'`**.
   - Dos sesiones concurrentes sobre el mismo `(character_version_id, review_area)` quedan estrictamente serializadas: solo una inserta y la segunda falla limpiamente.

### 6.3 Ciclo completo de revocación DOC-06 y bloqueo de producción (H-03)
1. **Cálculo exacto de vigencia:** una fila `a` de `character_initial_approvals` está **vigente** si y solo si `a.decision = 'approved'` y **no existe** fila `r` con `r.revokes_initial_approval_id = a.id AND r.decision = 'revoked'`. Una `character_version_id` tiene gobernanza DOC-06 completa si y solo si cuenta con **4 aprobaciones vigentes simultáneas** cubriendo las 4 áreas (`produccion_visual`, `direccion_editorial`, `etica_diversidad`, `legal`) sobre esa misma versión.
2. **Prevención de revocaciones duplicadas o concurrentes:**
   - Índice único parcial atómico a nivel B-Tree: `UNIQUE (revokes_initial_approval_id) WHERE revokes_initial_approval_id IS NOT NULL`.
   - Bloqueo determinista `characters FOR UPDATE` → `character_versions FOR UPDATE` dentro de `revoke_character_initial_approval(p_initial_approval_id, p_notes)` (`notes` obligatorio, solo `authenticated` admin).
3. **Recálculo determinista de `characters.initial_governance_complete`:**
   - Dentro de la misma transacción de revocación (bajo lock `FOR UPDATE`), se recalcula si la versión gobernada conserva las 4 áreas vigentes. Al perder cualquiera de las 4 áreas, **`characters.initial_governance_complete` cambia inmediatamente a `false`**.
4. **Efecto sobre `characters.active_version_id`:**
   - Si la versión revocada coincide con `characters.active_version_id`, **`characters.active_version_id` se limpia inmediatamente a `NULL`** (no se realiza degradación automática silenciosa a versiones previas; reactivar otra versión gobernada o aprobar una nueva requiere decisión humana explícita auditada). Se registra `character.doc06_revoked` en `audit_events` conservando el `active_version_id` previo en `before_state`.
5. **Bloqueo de producción dependiente de la versión revocada:**
   - **Nuevas operaciones:** triggers en `rundown_segments`, `capsule_versions`, `production_jobs` y `deliverable_versions` rechazan cualquier uso de un personaje con `initial_governance_complete = false` o de una `character_version_id` sin 4 áreas DOC-06 vigentes.
   - **Producción en curso no publicada:** en la misma transacción de `revoke_character_initial_approval()`:
     - Todo `production_jobs` en estado `'queued'` o `'paused'` vinculado a cápsulas/ediciones no publicadas que usen esa `character_version_id` pasa a **`'paused'`** con `error_code = 'CHARACTER_DOC06_REVOKED'`.
     - Toda `capsules` no ensamblada que use esa versión pasa a `status = 'blocked'`.
     - Los triggers de `editorial_approvals` (`deliverable_final` / `approval_package`) y de `publications` **bloquean** la aprobación final y el despacho de cualquier `deliverable_version` cuyas cápsulas dependan de esa `character_version_id` revocada.
     - Se emite alerta `critical` en `notifications` (Anillo 2) y evento en `audit_events`. *(Las emisiones ya publicadas históricamente preservan intacto su expediente editorial).*

---

## 7. Secuencia propuesta de migraciones (diseño conceptual — NO ejecutada)

> [!WARNING]
> **Validación conceptual únicamente:** no se han creado archivos `.sql` ni se ha ejecutado ninguna migración ni prueba.

### 7.1 Grafo conceptual `0001`–`0010` (actualizado con `ALTER DEFAULT PRIVILEGES` y `revoke_character_initial_approval`)
- **`0001_extensions_and_core_functions.sql`:** `pgcrypto`, `set_updated_at()`, `enforce_append_only()`, `is_valid_sha256()` y **`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES, SEQUENCES, FUNCTIONS FROM PUBLIC, anon, authenticated, service_role`** (deny-by-default para futuros objetos).
- **`0002_admin_profiles_and_providers.sql`:** `admin_profiles`, `is_active_admin()`, `current_admin_profile_id()`, `provider_configs`.
- **`0003_audit_events_and_media_assets_base.sql`:** `audit_events`, `media_assets`.
- **`0004_characters_and_doc06_governance.sql`:** `characters` (+ semilla `CAT-01`..`CAT-08` bloqueada), `character_versions`, `character_initial_approvals` (`append-only` + `pg_advisory_xact_lock` + `UNIQUE revokes_initial_approval_id`), `record_character_initial_approval()`, `revoke_character_initial_approval()` + `ALTER TABLE` (`characters.active_version_id`, `media_assets.character_id`).
- **`0005_editorial_desk_and_verifications.sql`:** `editorial_sources`, `news_items`, `news_verifications` + `ALTER TABLE` (`media_assets.news_item_id`).
- **`0006_editions_rundown_jobs_and_scripts.sql`:** `editions`, `rundown_segments`, `production_jobs`, `script_versions` + `ALTER TABLE` (`media_assets.edition_id`, `media_assets.produced_by_job_id`, `news_verifications.verified_by_job_id`).
- **`0007_capsules_deliverables_and_qa.sql`:** `capsules`, `capsule_versions`, `deliverable_versions`, `qa_checks` + `ALTER TABLE` (`capsules.active_version_id`, `editions.approved_final_version_id`, `production_jobs.capsule_id`).
- **`0008_approvals_packages_and_publications.sql`:** `approval_packages`, `approval_package_items`, `publication_targets` (+ semilla `1..5` desactivada), `publications`, `editorial_corrections`, `editorial_approvals` (11 FKs en Anillo 1), `create_and_seal_approval_package()`, `record_editorial_decision()`, `revoke_editorial_approval()` + **12 FKs de retorno `DEFERRABLE INITIALLY DEFERRED`**.
- **`0009_security_privileges_rls_ring1_and_views.sql`:** Capa A (`GRANT`/`REVOKE` mínimos en 24 tablas, columnas y funciones), Capa B (`ENABLE ROW LEVEL SECURITY` + políticas en 24 tablas para `anon`/`authenticated`), Capa C (`v_editorial_dossier` con `security_invoker = true`).
- **`0010_intelligent_operations_ring2.sql` *(Etapa 4)*:** 6 tablas de Anillo 2 + `editorial_approvals.reply_draft_id` + `reply_drafts.approval_id` + Capa A, Capa B (RLS para `anon`/`authenticated`) y Capa D (triggers en `reply_drafts` bloqueando `service_role`).

*(El procedimiento futuro de validación real en Supabase local desde base vacía se conserva íntegro desde v5 §7.2, incluyendo verificación de `pg_default_acl`.)*

---

## 8. Matriz de pruebas separada por anillo y por capa (propuestas — NO ejecutadas)

### 8.1 Fase A — Suite del Anillo 1 (antes de `0010`, 24 tablas)

| ID | Capa / Categoría | Escenario propuesto | Resultado esperado |
| --- | --- | --- | --- |
| **T-01** | Migración limpia Anillo 1 | Ejecutar `0001`–`0009` en base Supabase local vacía (sin `0010`). | 24 tablas, 99 FKs, 8 semillas `CAT-01`..`CAT-08` bloqueadas, 5 canales desactivados, sin `reply_drafts`. |
| **T-02** | Ciclos diferibles | Transacciones válidas e inválidas sobre FKs diferibles. | Éxito en referencias consistentes; rechazo si apunta a otro padre lógico. |
| **T-03a** | DOC-06 rechazo y no-herencia | 3 aprobaciones + 1 rechazo (`legal`) en `v1`; crear `v2` e intentar habilitar `CAT-02` aprobando solo `legal` en `v2`. | Rechazo de `v1` preservado (`append-only`); aprobaciones de `v1` **no** habilitan `v2` (activación rechazada). |
| **T-03b** | DOC-06 completo e inmutabilidad | Aprobar las 4 áreas sobre `v2` e intentar `UPDATE`/`DELETE` sobre filas de `character_initial_approvals`. | `initial_governance_complete = true` en `v2`, historial de `v1` intacto y mutaciones rechazadas. |
| **T-03c** | **H-01 · Concurrencia DOC-06** | (a) Dos sesiones concurrentes ejecutan `record_character_initial_approval()` simultáneamente para el mismo `(character_version_id, 'legal', 'approved')`; (b) dos sesiones concurrentes ejecutan `revoke_character_initial_approval()` sobre el mismo `initial_approval_id`. | En ambos casos, exactamente **1 transacción tiene éxito** y la segunda falla determinísticamente (`23505`); nunca coexisten 2 aprobaciones vigentes ni 2 revocaciones para la misma aprobación. |
| **T-03d** | **H-03 · Revocación DOC-06 post-aprobación completa** | Con `CAT-02 v2` habilitada (`initial_governance_complete = true`, `active_version_id = v2`), una edición en preparación, una cápsula y un `production_job` `'queued'` usando `v2`, ejecutar `revoke_character_initial_approval()` sobre `'legal'`. | `initial_governance_complete` vuelve a `false`; `active_version_id` se limpia a `NULL`; el job `'queued'` queda `'paused'` (`CHARACTER_DOC06_REVOKED`); la cápsula queda `'blocked'`; nuevas asignaciones, aprobación final y publicación usando `v2` son rechazadas; historial DOC-06 preservado. |
| **T-04** | Regla `CAT-01` | `CAT-03` en `opening`/`closing` o `is_tragic = true` en `CAT-04`. | Rechazado en los 3 tipos de edición. |
| **T-05** | Elenco por tipo de edición | `daily_regular` con 7 personajes vs. especial con subconjunto aprobado vs. personaje fuera del subconjunto. | `daily_regular` con 7 rechazado; especial con subconjunto aprobado aceptado; fuera del subconjunto rechazado. |
| **T-06** | Propuesta especial | Producir en `festive_special`/`extraordinary_special` sin `proposal_gate = 'approved'`. | Rechazado hasta aprobación humana de propuesta. |
| **T-07** | Intermedias bajo demanda | Producir/ensamblar con `script_versions` en `awaiting_approval` y aprobar cápsula puntual. | Producción no se bloquea; publicación bloqueada sin aprobación final. |
| **T-08** | Retención y originales | `expires_at` en `final_indefinite` o `DELETE`/`UPDATE storage_key` en `is_original = true`. | Rechazado por `CHECK` y trigger. |
| **T-09a** | **Capa A — Privilegios SQL + Default Privileges (Anillo 1)** | Verificar `pg_default_acl` (`ALTER DEFAULT PRIVILEGES`), `has_table_privilege`, `has_column_privilege`, `has_function_privilege` e intentos directos para `anon`, `authenticated` y **`service_role`** en las 24 tablas y RPCs. | Default deny activo; `anon` sin privilegios; `authenticated` y `service_role` sin escrituras directas en tablas de aprobación/paquetes ni columnas de autorización; `service_role` sin `EXECUTE` en RPCs de aprobación/revocación (`42501`). |
| **T-09b** | **Capa B — Políticas RLS (Anillo 1 — solo roles sin `BYPASSRLS`)** | Verificar `relrowsecurity = true` en las 24 tablas y probar filtrado RLS para `anon`, `authenticated` no-admin, `authenticated` admin inactivo y `authenticated` admin activo *(excluyendo `service_role` por tener `BYPASSRLS`)*. | `anon`, no-admin e inactivo bloqueados (0 filas / rechazo RLS) en las 24 tablas; admin activo autorizado. |
| **T-09c** | **Capa C — Vista `security_invoker = true`** | Verificar `security_invoker=true` en `v_editorial_dossier` y consultarla como `anon`, `authenticated` no-admin, admin inactivo y admin activo. | `anon` bloqueado por Capa A; no-admin e inactivo reciben 0 filas por herencia de Capa B; admin activo obtiene el expediente. |
| **T-11a** | **Capa D — Triggers contra `service_role` (`BYPASSRLS`)** | Worker `service_role` intenta `INSERT` en `editorial_approvals`/`character_initial_approvals` o `UPDATE approval_gate = 'approved'` (incluso simulando `GRANT` temporal). | Rechazado por triggers (`42501`), demostrando que la protección contra `service_role` no depende de RLS. |
| **T-11b** | Capa D — Manipulación de GUCs y SQL directo | `SET LOCAL app.in_editorial_decision_tx = 'true'` + `UPDATE` directo de columnas de aprobación o `INSERT` directo en `editorial_approvals`. | Rechazado determinísticamente; ningún GUC otorga autorización. |
| **T-11c** | Capa A/D — RPC con rol/identidad inválidos | Invocar RPCs de aprobación/revocación como `anon`, `service_role` o `authenticated` no-admin. | Rechazado por `REVOKE EXECUTE` y validación `auth.role()` / `auth.uid()`. |
| **T-12** | Capa D — `append-only` | `UPDATE`/`DELETE` en `editorial_approvals`, `character_initial_approvals`, `approval_package_items`, `audit_events`, `news_verifications`. | Rechazado por `REVOKE` y `enforce_append_only()`. |
| **T-13** | `SECURITY DEFINER` | Verificar `proconfig` en `pg_proc`. | Todas fijan `search_path=pg_catalog, public`. |
| **T-14** | Versión y hash exactos | `record_editorial_decision()` con `target_sha256` o `target_version_number` distinto al registro real. | Rechazado por trigger de integridad criptográfica. |
| **T-15** | Cero herencia de aprobación | Insertar `v2` ya aprobada o publicar `v2` con aprobación de `v1`. | Rechazado por `BEFORE INSERT` y trigger en `publications`. |
| **T-16a** | Paquetes sellados: escrituras directas | `INSERT`/`UPDATE`/`DELETE` directo sobre `approval_packages`/`approval_package_items` o mutación post-sellado. | Rechazado por Capa A (`REVOKE`), `enforce_append_only()`, trigger de sellado único y `CONSTRAINT TRIGGER` al `COMMIT`. |
| **T-16b** | Paquetes sellados: creación atómica | Crear vía `create_and_seal_approval_package()`, aprobar y generar `v2` de una cápsula. | Paquete sellado atómicamente con hash exacto; `v2` nace en `awaiting_approval`. |
| **T-17** | Consistencia aprobación ↔ revocación | Revocar sin `revokes_approval_id`, con objetivo distinto, revocar dos veces o asignar revocación ajena en `publications`. | Todos rechazados por `CHECK`, índice único y triggers. |
| **T-18** | Ausencia 08:00 y QA bloqueante | Vencimiento sin aprobación; QA `blocking/failed` sin excepción o sin `rationale`. | Publicación bloqueada en ausencia; QA exige `qa_exception` con `rationale`. |
| **T-19** | Revocación pre-compromiso | Revocar aprobación en `authorized` o `dispatch_claimed` antes del `COMMIT` de `dispatching_http`. | Transición garantizada a `cancelled`, jobs cancelados, cero llamadas HTTP. |
| **T-20a** | **H-02 · Carrera entre `COMMIT` de `dispatching_http` y llamada API (worker detecta revocación local)** | Simular revocación confirmada justo después del `COMMIT` de `dispatching_http` y antes de la llamada efectiva a la API externa; el worker intenta marcar `cancelled` basándose solo en su comprobación local. | **Prohibido marcar `cancelled` por comprobación local:** la transición a `cancelled` sin confirmación externa determinista es rechazada/bloqueada y el registro pasa obligatoriamente a **`reconciliation_required`** sin reintento ciego. |
| **T-20b** | **H-02 · Revocación tras `dispatching_http` con caída/timeout** | Simular revocación tras `COMMIT` de `dispatching_http` seguida de caída del worker o timeout sin respuesta remota. | Estado obligatorio **`reconciliation_required`**, prohibición de reintento ciego y resolución únicamente tras reconciliación externa o verificación manual. |
| **T-20c** | **H-02 · Confirmación remota tras revocación** | Simular recepción de `external_post_id` (en respuesta o reconciliación) tras revocación registrada en `dispatching_http`. | Estado **`published_after_revocation`**, `post_publish_revocation = true`, alerta `critical` y apertura de `editorial_corrections` para retiro manual. |
| **T-21** | Idempotencia | Repetir `idempotency_key` en `publications`/`production_jobs` o duplicar `(deliverable_version_id, target_id)` activa. | Rechazado por `UNIQUE`; reintentos controlados sin doble publicación. |
| **T-22** | Reanudación de worker | Pausar `production_jobs` con `checkpoint_payload` y reanudar con proveedor fallback. | Conserva estado válido y no duplica `media_assets`. |

### 8.2 Fase B — Suite del Anillo 2 (después de `0010`, 6 tablas nuevas + regresión)

| ID | Capa / Categoría | Escenario propuesto | Resultado esperado |
| --- | --- | --- | --- |
| **T-23** | Migración evolutiva `0010` | Aplicar `0010` sobre base poblada con datos y aprobaciones de Anillo 1. | 6 tablas nuevas (30 totales, 111 FKs), `editorial_approvals.reply_draft_id` agregada sin alterar filas históricas. |
| **T-24a** | **Capa A — Privilegios SQL (6 tablas Anillo 2)** | Verificar `GRANT`/`REVOKE` (y efecto de `ALTER DEFAULT PRIVILEGES`) para `anon`, `authenticated` y **`service_role`** en las 6 tablas del Anillo 2 (incluyendo revocación de `UPDATE` en `reply_drafts.(approval_gate, approval_id)`). | `anon` sin privilegios; `authenticated` y `service_role` limitados a sus privilegios mínimos (`42501` en escrituras prohibidas). |
| **T-24b** | **H-05 · Capa B — Políticas RLS (6 tablas Anillo 2 — solo roles sin `BYPASSRLS`)** | Verificar `relrowsecurity = true` y filtrado RLS por fila sobre las 6 tablas del Anillo 2 para **`anon`, `authenticated` no-admin, `authenticated` admin inactivo y `authenticated` admin activo** *(sin atribuir restricciones RLS a `service_role`)*. | `anon`, no-admin e inactivo bloqueados (0 filas / rechazo RLS) en las 6 tablas; admin activo autorizado según políticas. |
| **T-24c** | **H-05 · Capa D — Triggers contra `service_role` en Anillo 2** | Worker con `service_role` (`BYPASSRLS`) intenta insertar `'reply_draft'` en `editorial_approvals` o actualizar `reply_drafts.approval_gate = 'approved'` (incluso simulando `GRANT` temporal). | Rechazado por triggers (`guard_editorial_approval_insert` / `guard_governable_approval_columns`, `42501`), demostrando protección independiente de RLS. |
| **T-25** | Sin auto-respuesta (`reply_drafts`) | Intentar `auto_send_prohibited = false` o `reply_identity = 'character'` sin `character_version_id`. | Rechazado; aprobación únicamente vía `record_editorial_decision('reply_draft', ...)` como admin autenticado. |
| **T-26** | Costos sin corte automático (`cost_ledger`) | Registrar costos altos acumulados y encolar nuevos `production_jobs`. | `cost_ledger` registra sin detener ni pausar procesos. |
| **T-27** | Notificaciones y métricas | Alerta crítica, informe diario 20:00 `America/Mexico_City` y duplicado `(publication_id, captured_at)`. | Registrados correctamente; duplicado rechazado por `UNIQUE`. |
| **T-28** | Respaldos y regresión completa | Registrar respaldo + prueba de restauración en `backup_records` y re-ejecutar íntegramente **Fase A (`T-02`–`T-22`)** tras `0010`. | Trazabilidad completa y 100% de Fase A sin regresiones. |

---

## 9. Decisiones preservadas y pendientes externos

- **Decisiones de producto preservadas sin cambios:** 24 tablas Anillo 1 + 6 tablas Anillo 2 (30 MVP); Google Drive, monetización y multi-programa fuera del MVP; 8 personajes `CAT-01`–`CAT-08` sembrados con gobernanza incompleta y producción bloqueada hasta 4 aprobaciones DOC-06; 8 personajes en `daily_regular`; subconjunto aprobado en especiales; Gatalina Ríos en apertura, cierre y noticias trágicas; aprobación humana final obligatoria; ausencia nunca aprueba; sin auto-respuestas; sin publicación sin aprobación final; retención indefinida de finales y 90 días de intermedios; costos solo como monitoreo sin corte automático.
- **Pendientes externos al diseño documental:** validación real futura de `0001`–`0010` y pruebas Fase A/B en Supabase local cuando se autorice implementación; ADR de Object Storage; umbrales cuantitativos de QA y severidades de alertas (PRD §15); cierre de DOC-06 v1.2; capacidades de reconciliación por plataforma social.
