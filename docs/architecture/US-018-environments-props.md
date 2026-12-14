# US-018 — Arquitectura de Entornos, Escenarios y Utilería Audiovisual

**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Rama:** `feature/us-018-environments-props`  
**Base de integración:** `origin/main` (`9060466`, incluyendo US-007, US-008, US-010 y Fase 3 Bloque 1 `US-015`/`US-016`/`US-017`)  
**Migración incorporada:** `supabase/migrations/0015_studio_environments_and_props.sql` (3 tablas → 39 tablas totales)

---

## 1. Diagnóstico de Fase 1 — Qué se reutiliza y justificación de la migración `0015`

### 1.1 Componentes reutilizados sin duplicación
- **Autenticación y sesión SSR (`US-003`):** `requireAdminSession`, `getAdminAuthContext`, `createSupabaseServerClient`, prefijos `/admin` y `/api/admin`.
- **Seguridad y RLS (`US-006` / `0012`):** modelo de 4 capas (`GRANT/REVOKE` por columna, RLS explícito por comando sin `FOR ALL`, triggers con `SET search_path = pg_catalog, public` y `REVOKE ALL ON FUNCTION`, y bloqueo anti-`service_role`).
- **Aprobaciones humanas (`US-005` / `US-008`):** se reutiliza el libro mayor único `public.editorial_approvals` y las RPCs `public.record_editorial_decision(...)` y `public.revoke_editorial_approval(...)` — **no se crea ningún mecanismo de aprobación paralelo**.
- **Almacenamiento desacoplado (`US-016` Opción B):** `MediaStorageAdapter`, `LocalDeterministicStorageAdapter` (`isProductive = false`, 8 MB máximo, `existsInLocalMemory`), `StorageStatusBanner` y la tabla `public.media_assets`.
- **Catálogo oficial de personajes (`US-015`):** `public.characters` (`CAT-01`–`CAT-08`) y `public.audit_events`.

### 1.2 Justificación técnica indispensable de `0015_studio_environments_and_props.sql`
En `0001`–`0014` no existía ninguna entidad para escenarios/entornos ni mobiliario/utilería: `media_assets` almacena archivos binarios individuales (`storage_key`, `sha256`, `mime_type`), pero carece de identidad de catálogo, clasificación (`interior_scene`, `exterior_scene`, `tv_set`, `urban_regional_ambient`, `furniture`, `prop_object`, `decorative_element`, `ambient_element`), versionado inmutable con `spec_sha256`, ciclo de vida (`draft`/`active`/`archived`), activación condicionada a aprobación humana y asociaciones tipadas entre escenarios, utilería, personajes y secciones.

Siguiendo exactamente el patrón evolutivo de `0010_intelligent_operations_ring2.sql` (que agregó `reply_draft_id` a `editorial_approvals`), `0015` incorpora 3 tablas y extiende `editorial_approvals` con `scenery_version_id` y ámbito `'scenery_version'` sin modificar migraciones históricas ni alterar US-007 ni US-008.

---

## 2. Modelo de datos y gobierno (`0015_studio_environments_and_props.sql`)

| Tabla | Propósito | Invariantes clave |
|---|---|---|
| `public.studio_scenery_items` | Catálogo de escenarios (`environment`) y utilería (`prop`) | `code` único; CHECK de correspondencia `item_kind` ↔ `category`; `item_kind` inmutable; prohibido `DELETE` (se archiva); `active_version_id` exige versión propia con aprobación vigente en `editorial_approvals`; `lifecycle_status = 'active'` exige `active_version_id IS NOT NULL`. |
| `public.studio_scenery_versions` | Versiones históricas inmutables (`spec_sha256`) | Toda nueva versión inicia en `awaiting_approval` con `approval_id = NULL` (cero herencia); `DELETE` y mutación de contenido/referencias bloqueados; `visual_ref_asset_id` (y opcional `model_3d_asset_id`) referencian `public.media_assets(id)`. |
| `public.studio_scenery_links` | Asociaciones gobernadas (`environment_prop`, `character_scenery`, `section_scenery`) | Trigger `trg_studio_scenery_links_integrity` garantiza que `environment_prop` solo vincule `environment → prop` (rechaza `env → env`, `prop → prop`, auto-enlaces); índices únicos parciales evitan duplicados. |

### Flujo de aprobación y revocación
1. La creación de `v1` (o `v2`, `v3`...) nace siempre en `awaiting_approval` sin heredar aprobaciones previas.
2. El administrador humano activo aprueba o rechaza vía `public.record_editorial_decision('scenery_version', version_id, decision, version_number, spec_sha256, rationale)`.
3. Solo una versión con `approval_gate = 'approved'` y aprobación activa no revocada puede activarse como `active_version_id` (`lifecycle_status = 'active'`).
4. Al revocar vía `public.revoke_editorial_approval(approval_id, rationale)`, PostgreSQL revierte la versión a `awaiting_approval` y, si era la versión activa del elemento, limpia atómicamente `active_version_id = NULL` y regresa `lifecycle_status = 'draft'`.

---

## 3. Rutas administrativas, APIs y almacenamiento (Opción B)

- **Páginas SSR (`force-dynamic` + `requireAdminSession`):**
  - `/admin/escenarios` — Catálogo con KPIs, filtros (tipo, estado `Aprobado`/`Pendiente`/`Rechazado`/`Archivado`, sección, personaje) y registro.
  - `/admin/escenarios/[code]` — Ficha integral: historial de versiones inmutables, aprobación/rechazo/revocación/activación, carga de referencias en `media_assets`, asociaciones con personajes/secciones/utilería y edición/archivado de metadatos.
- **APIs protegidas (`requireEditorialAdminApiContext`, `Cache-Control: private, no-store`):**
  - `GET / POST /api/admin/scenery`
  - `GET / PATCH /api/admin/scenery/[code]`
  - `POST /api/admin/scenery/[code]/versions`
  - `POST /api/admin/scenery/[code]/approvals`
  - `POST /api/admin/scenery/[code]/approvals/revoke` (valida pertenencia de `approvalId` respecto a `[code]`)
  - `POST /api/admin/scenery/[code]/activate`
  - `POST / DELETE /api/admin/scenery/[code]/links`
- **Almacenamiento (Fase 5 — Opción B):**
  - Reutiliza `MediaStorageAdapter` y `LocalDeterministicStorageAdapter` (`isProductive = false`, límite 8 MB en adaptador local, `existsInLocalMemory` y rollback local ante fallos SQL).
  - Ningún proveedor productivo ni servicio externo de pago se selecciona ni se invoca; el ADR de Object Storage permanece pendiente.
