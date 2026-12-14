# Auditoría de Integración — Fase 3 · Bloque 1 (PR #20)

**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Pull Request auditado:** https://github.com/checanotamexico/estudio_audiovisual_michi/pull/20  
**Rama:** `feature/phase3-b1-characters-assets-voices`  
**Commits iniciales auditados:** `d446534`, `a428245`, `4420b38`  
**Base de integración sincronizada:** `origin/main` en `710ba2d` (`Merge pull request #21 from checanotamexico/feature/us-007-editorial-dossier`, merge commit `fb8bb4a`)  
**Historias evaluadas:** `US-015`, `US-016`, `US-017`  
**Fecha de auditoría inicial / cierre de correcciones:** 2026-12-13  

---

## 1. Resumen ejecutivo y dictamen

### Dictamen actualizado (post-correcciones): **APROBADO CON OBSERVACIONES** *(listo para revisión humana; no fusionado)*

> **Historial de dictamen:** La auditoría inicial emitió **REQUIERE CORRECCIONES** por 1 hallazgo crítico (`INT-01`, conflictos con US-007 en `origin/main`), 2 altos (`INT-02`, `INT-03`), 4 medios (`INT-04`..`INT-07`) y 2 bajos (`INT-08`, `INT-09`). Tras recibir autorización expresa, **los 9 hallazgos técnicos (`INT-01` a `INT-09`) fueron corregidos y verificados** con pruebas unitarias (10/10 archivos, 98/98 pruebas), `npm run build` en verde y 3 auditorías reales en PostgreSQL 17 local (`0001`–`0013`, 35 tablas, `BEGIN ... ROLLBACK`).
>
> El dictamen pasa a **APROBADO CON OBSERVACIONES** (en lugar de cierre productivo total de US-016 y US-017) únicamente porque permanecen abiertas por decisión de arquitectura dos dependencias productivas pendientes de ADR: (1) selección/implementación del proveedor productivo de Object Storage (Opción B) y (2) selección/implementación del proveedor productivo de voz.

| Indicador | Auditoría inicial (`4420b38`) | Estado tras correcciones (`INT-01`..`INT-09`) |
|---|---|---|
| Base vs `origin/main` (`710ba2d`) | 4 commits detrás (`mergeable = false`, `dirty`) | **Sincronizada vía `git merge` (`fb8bb4a`), 0 conflictos** |
| Conflictos de contenido (`routes.ts`, `layout.tsx`, `page.tsx`) | 3 conflictos activos | **Resueltos preservando 100% de US-007 + US-008 + Bloque 1** |
| Compatibilidad `US-003` (Auth SSR) | Brecha menor en Server Actions (`INT-02`) | **Cumple 100%** (incluye `detectForbiddenAutomationActor` en Server Actions) |
| Compatibilidad `US-006` (RLS 35 tablas) | No probada sobre `0013` | **PASS** (`us006_rls_security_audit.sql`: 35/35 tablas, 0 `FOR ALL`) |
| Compatibilidad `US-007` (Expediente editorial) | Conflictos de merge | **PASS** (`us007_editorial_dossier_audit.sql` + `dossier*.test.ts` en verde) |
| Compatibilidad `US-008` (Aprobaciones) | Separación verificada | **PASS** (`PG-INT-04`..`07` versionados en `phase3_b1_studio_audit.sql`) |
| Integridad de activos/revocación (`INT-02`, `INT-03`) | Sin validación `[code]` en revoke ni pertenencia en voz/3D | **Corregido y cubierto por pruebas negativas** |
| Contratos Storage Opción B y Voz (`INT-04`, `INT-07`) | Límite base64 tardío, sin bandera de memoria local, regex básica | **Corregido** (límite temprano 8 MB, `existsInLocalMemory`, rollback local y regex reforzada) |
| Pruebas reales PostgreSQL vs unitarias (`INT-05`, `INT-06`) | Nombres mock desalineados, sin script SQL versionado | **Corregido** (paridad 1:1 con `0004` + `supabase/tests/phase3_b1_studio_audit.sql`) |

---

## 2. Evaluación de las 10 revisiones obligatorias

### 2.1 Comparación de la rama contra `origin/main` actual
- `git rev-list --left-right --count origin/main...HEAD` arroja `4` commits exclusivamente en `origin/main` (`5334dda`, `7a873c0`, `ac9d34a`, `710ba2d` correspondientes a **US-007 / PR #21**) y `3` commits en PR #20 (`d446534`, `a428245`, `4420b38`).
- `git merge-tree --write-tree --name-only origin/main HEAD` termina con código de salida `1` y confirma **3 conflictos de contenido**:
  1. `src/lib/auth/routes.ts`
  2. `src/app/admin/layout.tsx`
  3. `src/app/admin/page.tsx`
- `eslint.config.mjs` auto-mergea sin conflicto textual, pero requiere verificación explícita tras la sincronización para asegurar que permanezcan bloqueados los módulos server-only de **ambos** bloques (`@/lib/dossier/server`, `@/lib/dossier/http`, `@/lib/studio/server`, `@/lib/storage/local-adapter`).
- Además, `origin/main` incorporó la migración `0013_editorial_dossier_traceability.sql` (5 tablas nuevas → 35 tablas totales) y actualizó `src/lib/security/rls-audit.test.ts` + `supabase/tests/us006_rls_security_audit.sql`. PR #20 aún no ha pasado CI sobre ese estado integrado.

### 2.2 Compatibilidad con US-003, US-006, US-007 y US-008
- **US-003 (Autenticación):**
  - Las 3 páginas nuevas (`/admin/personajes`, `/admin/personajes/[code]`, `/admin/activos`) son `export const dynamic = "force-dynamic"` y ejecutan `await requireAdminSession(...)` en servidor, además de estar cubiertas por el layout `/admin` y el prefijo `/admin` en `PROTECTED_PAGE_PREFIXES`.
  - Las 8 rutas API (`/api/admin/characters/**` y `/api/admin/media-assets/**`) están cubiertas por `PROTECTED_API_PREFIXES = ["/api/admin"]` y reutilizan `requireEditorialAdminApiContext(request)` (que valida sesión humana activa en servidor, rechaza encabezados de automatización/worker y devuelve `Cache-Control: private, no-store`).
  - No se introduce ningún cliente Supabase nuevo, no se usa `localStorage` ni `createSupabaseAdminClient`.
- **US-006 (RLS y privilegios):**
  - PR #20 no modifica ninguna migración ni política RLS.
  - Todas las lecturas y escrituras se ejecutan mediante `createSupabaseServerClient()` (rol `authenticated` sujeto a RLS).
  - La actualización de `media_assets` restringe el `UPDATE` exactamente a las 3 columnas concedidas en `0009` (`section_key`, `manual_tags`, `is_reusable`).
- **US-007 (Expediente editorial):**
  - En `0013_editorial_dossier_traceability.sql`, `editorial_dossier_evidences` referencia `public.media_assets(id) ON DELETE RESTRICT`, completamente compatible con la inmutabilidad y ausencia de `DELETE` en PR #20.
  - No existe colisión de rutas: US-007 usa `/admin/expedientes/**` y `/api/admin/dossiers/**`; PR #20 usa `/admin/personajes/**`, `/admin/activos` y `/api/admin/characters/**`, `/api/admin/media-assets/**`.
  - El único punto de fricción real con US-007 son los 3 conflictos de fusión en navegación y constantes de rutas (`INT-01`).
- **US-008 (Aprobaciones editoriales):**
  - PR #20 reutiliza `assertHumanAdminActor`, `toHumanAdminActor`, `requireEditorialAdminApiContext` y `EDITORIAL_NO_STORE_HEADERS` sin duplicar lógica de autorización ni alterar `/admin/aprobaciones` ni `/api/admin/approvals/**`.

### 2.3 Compatibilidad de RPCs DOC-06 con las funciones de aprobación existentes
- `executeDoc06Decision` invoca exclusivamente `public.record_character_initial_approval(p_character_id, p_character_version_id, p_review_area, p_decision, p_reviewer_name, p_notes)` (definida en `0004`, permisos restringidos a `authenticated` en `0009`).
- `executeDoc06Revocation` invoca exclusivamente `public.revoke_character_initial_approval(p_initial_approval_id, p_notes)` (definida en `0008`, permisos restringidos a `authenticated` en `0009`).
- En PostgreSQL 17 real se verificó que:
  - `record_character_initial_approval` bloquea duplicados concurrentes/vigentes por `(character_version_id, review_area)` con `pg_advisory_xact_lock` y error `23505` (H-01).
  - Al completar las 4 áreas DOC-06, actualiza `characters.initial_governance_complete = true` y `active_version_id = COALESCE(active_version_id, p_character_version_id)`.
  - `revoke_character_initial_approval` recalcula `initial_governance_complete`, limpia `active_version_id` si correspondía a la versión revocada y pausa/bloquea `production_jobs` y `capsules` dependientes (H-03).
  - `isCharacterVersionProductionReady()` en `src/lib/studio/governance.ts` replica 1:1 la lógica de `public.is_character_version_production_ready(uuid)` en PostgreSQL.

### 2.4 Separación estricta entre aprobaciones DOC-06 y aprobaciones editoriales
- Verificado en código y en PostgreSQL 17 real (`PG-INT-04` y `PG-INT-06`):
  - DOC-06 opera exclusivamente sobre `public.character_initial_approvals` (4 áreas obligatorias de habilitación inicial de personaje) y nunca escribe filas en `public.editorial_approvals` (`count = 0`).
  - `record_editorial_decision('character_version', ...)` opera exclusivamente sobre `public.editorial_approvals` + `character_versions.approval_gate/approval_id` (cambios posteriores del personaje o aprobaciones editoriales de entregables) y nunca escribe en `public.character_initial_approvals` (`count = 0`).
  - Ninguna nueva `character_version` hereda DOC-06 ni `approval_id` de versiones anteriores (`guard_character_versions_insert` + `createCharacterVersion`).

### 2.5 Rutas administrativas y APIs (ausencia de conflictos de ruta)
| Módulo | Páginas UI | Rutas API | Conflicto de ruta |
|---|---|---|---|
| US-003 (Auth) | `/login`, `/acceso-denegado`, `/admin`, `/dashboard` | `/api/admin/session`, `/api/auth/logout` | Ninguno |
| US-007 (Expedientes) | `/admin/expedientes`, `/admin/expedientes/[id]` | `/api/admin/dossiers/**` | Ninguno (conflicto solo en archivo de navegación compartido) |
| US-008 (Aprobaciones) | `/admin/aprobaciones` | `/api/admin/approvals/**`, `/api/admin/publications/authorize` | Ninguno |
| **PR #20 (Bloque 1)** | `/admin/personajes`, `/admin/personajes/[code]`, `/admin/activos` | `/api/admin/characters/**`, `/api/admin/media-assets/**` | Ninguno |

*Defecto detectado en endpoint:* `POST /api/admin/characters/[code]/doc06/revoke` ignora el segmento `[code]` de la URL (`INT-02`).

### 2.6 Políticas RLS en `characters`, `character_versions`, `character_initial_approvals` y `media_assets`
Verificadas directamente en el catálogo `pg_policies` y `pg_class` de PostgreSQL 17 local (`0009` + `0012`):
- `characters`: RLS habilitado (`t`), 3 políticas explícitas para `authenticated` (`SELECT`, `INSERT`, `UPDATE`, sin `DELETE`); `GRANT UPDATE` limitado a columnas no privilegiadas (excluye `initial_governance_complete`).
- `character_versions`: RLS habilitado (`t`), 2 políticas explícitas para `authenticated` (`SELECT`, `INSERT`, sin `UPDATE` ni `DELETE`); triggers `trg_character_versions_insert` y `trg_character_versions_immutability`.
- `character_initial_approvals`: RLS habilitado (`t`), 1 política explícita (`SELECT` para `authenticated`); sin `INSERT`/`UPDATE`/`DELETE` directos ni para `authenticated` ni para `service_role`.
- `media_assets`: RLS habilitado (`t`), 3 políticas explícitas para `authenticated` (`SELECT`, `INSERT`, `UPDATE`, sin `DELETE`); `GRANT UPDATE` restringido a `(section_key, manual_tags, is_reusable)` + trigger `trg_media_assets_immutability`.
- `provider_configs`: RLS habilitado (`t`), 3 políticas explícitas (`SELECT`, `INSERT`, `UPDATE`) y cero columnas secretas en esquema (`0002`).

### 2.7 Imposibilidad de aprobación humana por workers, IA o `service_role`
- **Capa BD (verificado en PostgreSQL 17 real):** `service_role` (incluso con `BYPASSRLS` e inyección de GUCs `request.jwt.claim.sub` y `request.jwt.claim.role = 'authenticated'`) falla con `42501` al intentar:
  - ejecutar `record_character_initial_approval` o `revoke_character_initial_approval` (`PG-SEC-04`),
  - insertar directo en `character_initial_approvals` (`PG-SEC-05`),
  - actualizar `characters.initial_governance_complete` (`PG-SEC-06`),
  - registrar eventos en `audit_events` con `actor_type = 'admin'` (`PG-SEC-07`).
  - `public.is_active_admin()` devuelve `false` bajo `service_role` por endurecimiento `SEC-05` (`0012`).
- **Capa API:** `requireEditorialAdminApiContext()` bloquea peticiones con encabezados de worker/IA (`x-worker-id`, `x-automation-actor`, etc.) con HTTP `403 WORKER_APPROVAL_FORBIDDEN`.
- **Brecha detectada en Server Actions:** `resolveStudioActionContext()` en `src/app/admin/personajes/actions.ts` valida sesión admin humana contra `getAdminAuthContext()`, pero no ejecuta `detectForbiddenAutomationActor(await headers())` como defensa en profundidad equivalente a la capa API (`INT-02`).

### 2.8 Análisis de `MediaStorageAdapter` (Opción B), reinicios y múltiples instancias
- **Lo correcto:** interfaz limpia `MediaStorageAdapter`, cálculo real de SHA-256 con `node:crypto`, sanitización de segmentos contra path traversal, `isProductive = false` y `suitableForProductionMasters = false` explícitos, bloqueo fail-closed `STORAGE_PROVIDER_NOT_IMPLEMENTED` al solicitar `supabase_storage`, `s3_compatible` o `cloudflare_r2`, y banner explícito en UI (`StorageStatusBanner`).
- **Comportamiento real ante reinicios y múltiples instancias (riesgo documentado y brechas `INT-04`):**
  1. `singletonLocalAdapter` guarda bytes en un `Map` en RAM del proceso Node.js. En Vercel (múltiples lambdas) o tras reiniciar el servidor local, el `Map` queda vacío mientras `public.media_assets` conserva los registros en PostgreSQL.
  2. Como consecuencia, `headObject()` retorna `null` y `verifyIntegrity()` retorna `{ valid: false, actualSha256: null }`, **pero `createSignedReadUrl()` sigue emitiendo URLs sintéticas firmadas sin advertir que el objeto no existe en el proceso actual**.
  3. Si `storeObject()` tiene éxito en memoria y el `INSERT` en `media_assets` falla después (p. ej. `403`/`503`), el objeto queda huérfano en el `Map` en memoria.
  4. Inconsistencia de límites de tamaño: `governance.ts` declara 25–100 MB, pero `registerMediaAssetSchema` limita `contentBase64` a `12_000_000` chars (~9 MB binarios) y `registerStudioAssetAction` convierte el `File` completo con `arrayBuffer()` + `Buffer.from(...).toString("base64")` antes de comprobar el tamaño.

### 2.9 Contratos de voz y prevención de secretos
- `provider_configs` (`0002`) no posee columnas de credenciales; solo expone `non_secret_config`.
- `voiceProfileSpecSchema` y `safeJsonRecordSchema` aplican `findForbiddenSecretKeys()`, bloqueando llaves con nombres sospechosos (`apiKey`, `secret`, `token`, `password`, `credential`, `privateKey`, `bearer`, `authorization`, `serviceRole`) y valores con prefijos `sk-`, `sb_secret_`, `ghp_`, `gho_`, `AIza` o formato JWT.
- `DeterministicVoiceContractAdapter` no realiza llamadas de red ni genera costos externos (`isExternalPaid = false`, `isSimulated = true`).
- **Observación (`INT-07`):** `findForbiddenSecretKeys()` no detecta algunos formatos reales de credenciales de nube/TTS (como `AKIA[0-9A-Z]{16}`, `Bearer ...` en cadenas de notas o claves hex/base64 de proveedores de voz si vienen bajo una llave de nombre inocuo como `notes` o `providerVoiceRef`).

### 2.10 Pruebas de PostgreSQL vs pruebas unitarias
- En PR #20 **no existe ningún archivo `.sql` en `supabase/tests/`** para Bloque 1 ni una distinción formal en el paquete de pruebas entre pruebas unitarias (con `createMockStudioClient`) y pruebas reales contra PostgreSQL 17.
- Además, `studio.test.ts` usa nombres ficticios en su semilla mock para `CAT-02`–`CAT-08` (`Lic. Bigotes Valdés`, `Minino Cárdenas`, etc.) que **no coinciden** con los 8 personajes oficiales sembrados en `0004_characters_and_doc06_governance.sql` (`INT-05`).
- Durante esta auditoría se ejecutaron 14 verificaciones reales contra PostgreSQL 17 local (`BEGIN ... ROLLBACK`), todas en verde, pero deben quedar versionadas en `supabase/tests/phase3_b1_studio_audit.sql` (`INT-06`).

---

## 3. Hallazgos clasificados por severidad

| ID | Severidad | Componente / Ubicación | Descripción del hallazgo | Impacto | Corrección mínima recomendada |
|---|---|---|---|---|---|
| **INT-01** | **CRÍTICO** | `src/lib/auth/routes.ts`, `src/app/admin/layout.tsx`, `src/app/admin/page.tsx`, `eslint.config.mjs` | PR #20 está 4 commits detrás de `origin/main` (`710ba2d`, post-US-007) y GitHub reporta `mergeable = false` (`dirty`) con 3 conflictos de contenido reales. Además no se ha validado CI sobre el árbol fusionado con `0013` y la auditoría RLS de 35 tablas. | Impide fusionar el PR #20 y podría romper la navegación de `Expedientes editoriales` (US-007) o las reglas ESLint si se resuelve mal. | Sincronizar `feature/phase3-b1-characters-assets-voices` con `origin/main`, preservar navegación y tarjetas de US-007 + Bloque 1 + US-008, verificar reglas ESLint combinadas y re-ejecutar `npm run check`, `npm run build` y GitHub Actions. |
| **INT-02** | **ALTO** | `src/app/api/admin/characters/[code]/doc06/revoke/route.ts`, `src/app/admin/personajes/actions.ts` | (1) `POST /api/admin/characters/[code]/doc06/revoke` ignora `params.code` y no verifica que `initialApprovalId` pertenezca al personaje `[code]`. (2) `resolveStudioActionContext()` en Server Actions no inspecciona `headers()` con `detectForbiddenAutomationActor`. | Permite revocar una aprobación DOC-06 de otro personaje llamando a una URL de personaje equivocada; reduce defensa en profundidad ante encabezados de automatización en Server Actions. | Leer `params.code`, resolver `character.id` y verificar que `character_initial_approvals.character_id === character.id` antes de invocar la RPC (devolviendo `404`/`422` si no coincide). Añadir `detectForbiddenAutomationActor(await headers())` en `resolveStudioActionContext()`. |
| **INT-03** | **ALTO** | `src/lib/studio/server.ts` (`createCharacterVersion`, líneas 1057–1081) | `createCharacterVersion()` valida pertenencia de personaje (`character_id`) y `is_reusable` para `visualRefAssetId`, pero **omite esa misma verificación para `voiceRefAssetId` y `model3dAssetId`**. | Un administrador podría vincular accidentalmente la muestra maestra de voz o el modelo 3D de `CAT-02` a una versión canónica de `CAT-01`, rompiendo la integridad de identidad de los 8 personajes oficiales. | Exigir `voiceAsset.character_id === input.characterId` (las muestras maestras de voz no deben cruzarse entre personajes) y validar pertenencia/reutilización equivalente para `model3dAssetId`, con pruebas negativas en `studio.test.ts`. |
| **INT-04** | **MEDIO** | `src/lib/storage/local-adapter.ts`, `src/app/admin/personajes/actions.ts` | Tras reinicio o en múltiples réplicas serverless, `LocalDeterministicStorageAdapter` pierde el `Map` en RAM pero `createSignedReadUrl()` sigue generando URLs sintéticas sin indicar ausencia en memoria; además `registerStudioAssetAction` lee el archivo completo en `arrayBuffer()` + base64 antes de validar el límite (~9 MB vs 25–100 MB en `governance.ts`). | Falsa sensación de disponibilidad del binario tras reinicio y riesgo de pico de memoria en servidor al subir archivos grandes antes del ADR productivo. | Validar `uploadedFile.size` antes de leer `arrayBuffer()`, documentar/alinear el límite máximo del adaptador local (p. ej. 8 MB explícitos en UI y validación), y añadir en `SignedAccessUrl` o metadata de lectura una bandera/estado de presencia en memoria local (`existsInLocalMemory` o fallback `null` si `headObject` es `null`). |
| **INT-05** | **MEDIO** | `src/lib/studio/studio.test.ts` (líneas 120–187) | El mock de pruebas `OFFICIAL_CHARACTER_SEEDS` utiliza nombres ficticios para `CAT-02`–`CAT-08` (`Lic. Bigotes Valdés`, `Minino Cárdenas`, `Dra. Garra Morales`, etc.) que no coinciden con los 8 personajes oficiales de `0004_characters_and_doc06_governance.sql` (`Michi Reportero`, `Lic. Garras`, `Michelle Michi`, `Don Ronroneo`, `La Checadora`, `Madame Miaurora`, `Mimoso`). | Desalineación entre la suite de pruebas y el catálogo oficial aprobado del PRD v0.6 / migración `0004`. | Alinear `OFFICIAL_CHARACTER_SEEDS` en `studio.test.ts` 1:1 con `0004_characters_and_doc06_governance.sql` y añadir una prueba que contraste los 8 códigos y nombres directamente contra el SQL de `0004`. |
| **INT-06** | **MEDIO** | `supabase/tests/` (ausente para Bloque 1) | Todas las pruebas automatizadas del PR #20 corren sobre un mock en memoria (`createMockStudioClient`). No existe un script SQL versionado en `supabase/tests/` (equivalente a `us007_editorial_dossier_audit.sql`) que ejecute pruebas reales de RLS, privilegios, `media_assets` y RPCs DOC-06 contra PostgreSQL 17. | Dependencia excesiva de dobles de prueba en memoria para garantías de seguridad que residen en triggers y privilegios SQL. | Agregar `supabase/tests/phase3_b1_studio_audit.sql` (ejecutable en transacción `ROLLBACK` sobre Supabase local) y documentar explícitamente qué casos son unitarios (Vitest) y cuáles son de integración real (PostgreSQL 17). |
| **INT-07** | **MEDIO** | `src/lib/providers/voice.ts` (`findForbiddenSecretKeys`) | El detector de valores secretos en JSONB no cubre prefijos adicionales comunes (`AKIA[0-9A-Z]{16}`, `Bearer ` en texto libre, claves `xoxb-`/`xi-`). | Riesgo acotado de registrar accidentalmente una credencial en un campo de notas/referencia si la llave tiene nombre inocuo. | Ampliar la expresión regular de detección de valores secretos en `findForbiddenSecretKeys` y añadir pruebas unitarias para `AKIA...` y `Bearer ...`. |
| **INT-08** | **BAJO** | `src/app/api/admin/characters/[code]/{versions,doc06,activate}/route.ts` | Los endpoints `POST` llaman a `getCharacterDetailByCode()`, disparando 7 consultas completas y firma de URLs de todo el catálogo únicamente para resolver `character.id` desde `code`. | Sobrecarga innecesaria de consultas en cada mutación administrativa. | Extraer helper ligero `resolveCharacterIdByCode(client, code)` (1 sola consulta `.from("characters").select("id, code").eq("code", normalized).maybeSingle()`). |
| **INT-09** | **BAJO** | `src/components/studio/MediaAssetLibrary.tsx`, `src/app/admin/personajes/actions.ts` | El filtro de clase en `/admin/activos` omite `voice_stem` aunque el backend lo acepta; manejo asimétrico de booleanos en `FormData` entre `registerStudioAssetAction` (`!== "false"`) y `updateMediaAssetMetadataAction` (`=== "true"`). | Inconsistencia menor de interfaz al filtrar `voice_stem`. | Incluir `voice_stem` en el `<select>` de filtro de `MediaAssetLibrary.tsx` y unificar el parseo booleano de `FormData`. |

---

## 4. Matriz de criterios de aceptación (US-015, US-016, US-017)

| Historia | Criterio de aceptación | Estado | Evidencia / Brecha |
|---|---|---|---|
| **US-015** | Catálogo oficial de los 8 personajes (`CAT-01`–`CAT-08`) desde `public.characters` | **Cumplido** *(con obs. `INT-05` en mock de test)* | `/admin/personajes`, `GET /api/admin/characters`, semilla `0004` verificada en PG 17 (8 filas). |
| **US-015** | Invariantes de Gatalina Ríos (`CAT-01` apertura, cierre y noticias trágicas) | **Cumplido** | CHECK en `0004` + `validateCharacterEditorialRoleInvariants` + `studio.test.ts`. |
| **US-015** | Versiones inmutables (`character_versions`) sin herencia de aprobaciones | **Cumplido** | `spec_sha256` canónico, `approval_gate = 'awaiting_approval'`, `approval_id = null`, verificado en PG 17 (`PG-INT-06`). |
| **US-015** | 4 áreas DOC-06 obligatorias, rechazo con notas, concurrencia H-01 y revocación H-03 | **Parcial (`INT-02`)** | RPCs reales verificadas en PG 17 (`PG-INT-04`..`07`); falta validar `[code]` en `/doc06/revoke`. |
| **US-015** | Ningún worker/IA/`service_role` puede aprobar ni revocar DOC-06 | **Cumplido en DB/API** *(reforzar SA en `INT-02`)* | `PG-SEC-04`..`07` + `studio.test.ts` (`403 WORKER_APPROVAL_FORBIDDEN`). |
| **US-016** | Gestión de referencias visuales, modelos 3D y originales en `media_assets` | **Parcial (`INT-03`, `INT-04`)** | Registro con SHA-256, retención y PATCH restringido funcionan; falta validar pertenencia de personaje en `model3dAssetId` (`INT-03`). |
| **US-016** | `MediaStorageAdapter` desacoplado (Opción B) + contratos futuros sin proveedor productivo | **Cumplido (alcance Opción B)** | `local-adapter.test.ts` 5/5; `supabase_storage`/`s3_compatible`/`cloudflare_r2` lanzan `STORAGE_PROVIDER_NOT_IMPLEMENTED`; ADR Object Storage pendiente. |
| **US-016** | Persistencia productiva de masters y lifecycle real de 90 días | **Pendiente de ADR** | Explícitamente fuera de Opción B; **US-016 no puede declararse cerrada en producción** hasta aprobar ADR de Object Storage. |
| **US-017** | Perfiles de voz no secretos (`voice_profile_spec`) sin exposición de credenciales | **Parcial (`INT-07`)** | `voiceProfileSpecSchema` + `findForbiddenSecretKeys`; ampliar patrones de detección en valores libres. |
| **US-017** | Muestras maestras (`voice_master_sample`) vinculadas a `character_versions` | **Parcial (`INT-03`)** | Validación de MIME y duración (1 s–10 min) operativa; falta exigir `voiceAsset.character_id === input.characterId`. |
| **US-017** | Contrato `VoiceProviderAdapter` sin APIs de pago ni costos externos | **Cumplido (alcance Bloque 1)** | `DeterministicVoiceContractAdapter` (`isExternalPaid = false`); **US-017 no puede declararse cerrada en producción** hasta aprobar ADR de proveedor de voz. |
| **Integración** | Fusión limpia sobre `origin/main` + CI verde sobre árbol integrado | **No cumplido (`INT-01`)** | `mergeable = false` (`dirty`), 3 conflictos con US-007 (`710ba2d`). |

---

## 5. Conflictos potenciales con trabajo paralelo (`origin/main` / US-007)

| Archivo | Estado en `origin/main` (`710ba2d`) | Estado en PR #20 (`4420b38`) | Riesgo y resolución requerida |
|---|---|---|---|
| `src/lib/auth/routes.ts` | Agrega `ADMIN_DOSSIERS_PATH = "/admin/expedientes"` | Agrega `ADMIN_CHARACTERS_PATH = "/admin/personajes"` y `ADMIN_ASSETS_PATH = "/admin/activos"` | **Conflicto real.** Conservar las tres constantes exportadas. |
| `src/app/admin/layout.tsx` | Enlace `Expedientes editoriales` en `<nav>` | Enlaces `Personajes (DOC-06)` y `Activos` en `<nav>` (con `flex-wrap`) | **Conflicto real.** Mantener `flex-wrap` e incluir Resumen, Expedientes editoriales, Personajes (DOC-06), Activos y Aprobaciones editoriales. |
| `src/app/admin/page.tsx` | Tarjeta `01 Mesa editorial` activada con CTA a `/admin/expedientes` | Tarjeta `02 Personajes y activos` activada con CTAs a `/admin/personajes` y `/admin/activos` | **Conflicto real.** Conservar ambas tarjetas activas junto con la tarjeta `04` de US-008. |
| `eslint.config.mjs` | Bloquea `@/lib/dossier/server` y `@/lib/dossier/http` en `src/components/**` | Bloquea `@/lib/studio/server` y `@/lib/storage/local-adapter` en `src/components/**` | **Auto-mergeable**, pero verificar tras merge que ninguna entrada se pierda y que pasen las pruebas ESLint de `auth.test.ts`, `dossier.test.ts` y `studio.test.ts`. |
| `src/lib/security/rls-audit.test.ts` y `supabase/tests/us006_rls_security_audit.sql` | Generalizados a 35 tablas (incluyendo las 5 de `0013`) | Sin cambios en PR #20 (hereda base 30 tablas de `8e611e0`) | Sin conflicto textual; al sincronizar con `origin/main`, PR #20 adoptará automáticamente las pruebas de 35 tablas y deberá re-validarlas. |

---

## 6. Riesgos de seguridad evaluados

1. **Aislamiento de credenciales privilegiadas (`SUPABASE_SERVICE_ROLE_KEY`):** **Mitigado.** Cero usos de `createSupabaseAdminClient` o `SUPABASE_SERVICE_ROLE_KEY` en todo el código del Bloque 1; `.next/static` verificado con `0` coincidencias; `clients.test.ts` y `eslint.config.mjs` impiden fugas transitivas al cliente.
2. **Forjado de aprobaciones por workers / IA / `service_role`:** **Mitigado en PostgreSQL y API** (`PG-SEC-04`..`07`, `403 WORKER_APPROVAL_FORBIDDEN`). Recomendado reforzar Server Actions con `detectForbiddenAutomationActor` (`INT-02`).
3. **Revocación cruzada de personaje vía API REST:** **Riesgo activo (`INT-02`).** `POST /api/admin/characters/[code]/doc06/revoke` no valida pertenencia de `initialApprovalId` respecto a `[code]`.
4. **Cruce de activos canónicos entre personajes:** **Riesgo activo (`INT-03`).** `voiceRefAssetId` y `model3dAssetId` no validan pertenencia a `characterId`.
5. **Almacenamiento efímero Opción B en despliegues multi-instancia:** **Riesgo controlado pero requiere guardia adicional (`INT-04`).** Nunca debe utilizarse `local_deterministic` para masters productivos; añadir validación temprana de tamaño y señalización clara si el binario no existe en memoria del proceso.
6. **Exposición de secretos en JSONB (`voice_profile_spec` / `technical_metadata`):** **Mayormente mitigado** por `findForbiddenSecretKeys()`, con margen de endurecimiento (`INT-07`).

---

## 7. Pruebas ejecutadas y evidencias reales

### 7.1 Pruebas unitarias y de contrato (Vitest — con doble de prueba en memoria)
Ejecutadas en `c:\estudio_audiovisual_michi_wt_b1` (commit `4420b38`, base `8e611e0`):
- `npm run check`:
  - `eslint .`: **0 errores, 0 advertencias**.
  - `tsc --noEmit`: **0 errores**.
  - `vitest run`: **8/8 archivos, 88/88 pruebas aprobadas** (`local-adapter.test.ts` 5/5, `studio.test.ts` 12/12, `clients.test.ts` 12/12, `auth.test.ts` 17/17, `editorial-workflow.test.ts` 12/12, `approval.test.ts` 12/12, `env.test.ts` 12/12, `rls-audit.test.ts` 6/6).
- `npm run build`: exitoso (Next.js 16.5.1 Turbopack); `STATIC_BUNDLE_HITS=0`.
- **Importante:** estas pruebas **NO** corrieron todavía sobre el árbol fusionado con `origin/main` (`710ba2d`, US-007).

### 7.2 Pruebas reales de integración en PostgreSQL 17 local (`BEGIN ... ROLLBACK`)
Ejecutadas durante esta auditoría contra `supabase_db_estudio-audiovisual-michi` (`0001`–`0012`, sin tocar Supabase remoto ni persistir datos):

| ID | Escenario verificado en PostgreSQL 17 real | Resultado |
|---|---|---|
| `PG-SEC-01` | `anon` intenta `SELECT` en `public.characters` | **PASS** (`42501 insufficient_privilege`) |
| `PG-SEC-02` | `authenticated` sin `admin_profiles` intenta `SELECT characters` y `record_character_initial_approval` | **PASS** (0 filas / `42501`) |
| `PG-SEC-03` | `authenticated` con `admin_profiles.is_active = false` intenta `SELECT` y RPC DOC-06 | **PASS** (0 filas / `42501`) |
| `PG-SEC-04` | `service_role` con `BYPASSRLS` + spoofing JWT intenta `record_character_initial_approval` | **PASS** (`is_active_admin() = false`, `42501`) |
| `PG-SEC-05` | `service_role` intenta `INSERT` directo en `character_initial_approvals` | **PASS** (`42501`) |
| `PG-SEC-06` | `service_role` intenta `UPDATE` en `characters.initial_governance_complete` | **PASS** (`42501`) |
| `PG-SEC-07` | `service_role` intenta `INSERT` en `audit_events` con `actor_type = 'admin'` | **PASS** (`42501` por `trg_audit_events_actor_integrity`) |
| `PG-INT-01` | Admin autenticado intenta mutar `media_assets.sha256` | **PASS** (`42501`) |
| `PG-INT-02` | Admin autenticado intenta `DELETE` en `media_assets` | **PASS** (`42501`) |
| `PG-INT-03` | Admin autenticado intenta mutar `characters.initial_governance_complete` directamente | **PASS** (`42501`) |
| `PG-INT-04` | Ciclo completo DOC-06 (4 áreas) sobre v1 sin escribir en `editorial_approvals` | **PASS** (`editorial_approvals count = 0`) |
| `PG-INT-05` | Duplicación de aprobación DOC-06 vigente para `(v1, legal)` (H-01) | **PASS** (`23505 unique_violation`) |
| `PG-INT-06` | Creación de v2 sin herencia DOC-06 + coexistencia limpia con `record_editorial_decision('character_version')` | **PASS** (`character_initial_approvals count = 0` en v2) |
| `PG-INT-07` | Revocación DOC-06 (`revoke_character_initial_approval`) invalida gobernanza y limpia `active_version_id` | **PASS** (`has_complete_doc06_governance = false`, `active_version_id = NULL`) |

### 7.3 Inspección de integración en GitHub
- PR #20 estado: `open`, `mergeable = false`, `mergeable_state = dirty`.
- Checks sobre commit `4420b38` (contra base anterior `8e611e0`): `Quality & Build = success`, `Vercel Preview Comments = success` (obsoletos respecto a `origin/main` `710ba2d`).

---

## 8. Registro de resolución de hallazgos (INT-01 a INT-09) y dictamen final

| ID | Severidad inicial | Estado | Evidencia de resolución y prueba |
|---|---|---|---|
| **INT-01** | CRÍTICO | **RESUELTO** | `git merge origin/main` (`fb8bb4a`), resolución limpia de `src/lib/auth/routes.ts`, `src/app/admin/layout.tsx` y `src/app/admin/page.tsx` preservando US-007 + Bloque 1 + US-008; `eslint.config.mjs` mantiene bloqueos de `dossier/*`, `editorial/*`, `studio/server` y `storage/local-adapter`. |
| **INT-02** | ALTO | **RESUELTO** | `POST /api/admin/characters/[code]/doc06/revoke` lee `params.code`, resuelve `character.id` vía `resolveCharacterIdByCode` y valida pertenencia en `executeDoc06Revocation(..., { expectedCharacterId })` (`422 APPROVAL_CHARACTER_MISMATCH`); `resolveStudioActionContext()` valida `detectForbiddenAutomationActor(await headers())`. Cubierto por pruebas en `studio.test.ts`. |
| **INT-03** | ALTO | **RESUELTO** | `createCharacterVersion()` exige `voiceAsset.character_id === input.characterId` (`422 VOICE_ASSET_CHARACTER_MISMATCH`) y `modelAsset.character_id === input.characterId` (`422 MODEL3D_ASSET_CHARACTER_MISMATCH`). Cubierto por pruebas negativas en `studio.test.ts`. |
| **INT-04** | MEDIO | **RESUELTO** | `LOCAL_ADAPTER_MAX_UPLOAD_BYTES` (8 MB) validado antes de `uploadedFile.arrayBuffer()` en `actions.ts` y en `registerStudioMediaAsset`; `SignedAccessUrl.existsInLocalMemory` señala ausencia tras reinicio/multi-instancia (con aviso visual en `MediaAssetLibrary.tsx`); `deleteUncommittedObject()` evita objetos huérfanos en memoria si falla `INSERT` en BD. Cubierto en `local-adapter.test.ts`. |
| **INT-05** | MEDIO | **RESUELTO** | `OFFICIAL_CHARACTER_SEEDS` en `studio.test.ts` alineado 1:1 con `0004_characters_and_doc06_governance.sql` (`Gatalina Ríos`, `Michi Reportero`, `Lic. Garras`, `Michelle Michi`, `Don Ronroneo`, `La Checadora`, `Madame Miaurora`, `Mimoso`) + prueba automatizada de paridad leyendo `0004`. |
| **INT-06** | MEDIO | **RESUELTO** | Creado `supabase/tests/phase3_b1_studio_audit.sql` (ejecutable en `BEGIN ... ROLLBACK`) y ejecutado en verde en PostgreSQL 17 local junto con `us006_rls_security_audit.sql` (35/35 tablas) y `us007_editorial_dossier_audit.sql` (`DOS-01`..`09`). |
| **INT-07** | MEDIO | **RESUELTO** | `findForbiddenSecretKeys()` ampliado para detectar `AKIA[0-9A-Z]{16}`, `Bearer <token>` en texto libre, `xox[baprs]-` y `xi-...`, con pruebas unitarias dedicadas en `studio.test.ts`. |
| **INT-08** | BAJO | **RESUELTO** | Implementado `resolveCharacterIdByCode()` (1 consulta ligera sobre `characters`) y adoptado en los 4 endpoints `POST /api/admin/characters/[code]/{versions,doc06,doc06/revoke,activate}`. |
| **INT-09** | BAJO | **RESUELTO** | Agregado `voice_stem` al filtro de clase de `MediaAssetLibrary.tsx` y unificado el parseo booleano de `FormData` mediante `parseFormBoolean()` en `src/app/admin/personajes/actions.ts`. |

### Validación integral post-correcciones

1. **PostgreSQL 17 local (`0001`–`0013`, 35 tablas, `BEGIN ... ROLLBACK`, sin tocar Supabase remoto):**
   - `supabase/tests/phase3_b1_studio_audit.sql`: **PASS** (`PG-SEED-01/02`, `PG-RLS-01/02`, `PG-SEC-01`..`07`, `PG-INT-01`..`07`).
   - `supabase/tests/us006_rls_security_audit.sql`: **PASS** (`RLS-01` 35/35 tablas con RLS, 0 `FOR ALL`, `RLS-02`..`08`).
   - `supabase/tests/us007_editorial_dossier_audit.sql`: **PASS** (`DOS-01`..`09`).
2. **`npm run check` sobre el árbol integrado:**
   - `eslint .`: **0 errores, 0 advertencias**.
   - `tsc --noEmit`: **0 errores**.
   - `vitest run`: **10/10 archivos, 98/98 pruebas aprobadas** (incluye US-001, US-003, US-006, US-007, US-008 y Bloque 1).
3. **`npm run build`:** compilación Next.js 16.5.1 en verde con las rutas de US-007 (`/admin/expedientes`, `/api/admin/dossiers/**`), US-008 (`/admin/aprobaciones`, `/api/admin/approvals/**`) y Bloque 1 (`/admin/personajes`, `/admin/activos`, `/api/admin/characters/**`, `/api/admin/media-assets/**`) todas como `ƒ (Dynamic)`.

### Pendientes arquitectónicos que permanecen abiertos por diseño (fuera de alcance del Bloque 1)

- **ADR de Object Storage (US-016):** `local_deterministic` (`isProductive = false`) sigue activo para desarrollo/pruebas; la persistencia productiva y lifecycle de 90 días quedan pendientes de aprobar e implementar el proveedor productivo.
- **ADR de Proveedor de Voz (US-017):** `DeterministicVoiceContractAdapter` (`isExternalPaid = false`) valida contratos sin costo; la síntesis productiva queda pendiente de selección y aprobación del proveedor.

**Dictamen final:** **APROBADO CON OBSERVACIONES** — El PR #20 queda limpio, sincronizado con `origin/main` (`710ba2d`) y listo para revisión y decisión de fusión por el propietario del proyecto.

---

*Declaración de cumplimiento de restricciones: no se modificó `main` directamente, no se hizo merge ni cierre del PR #20, no se usó `force push`, no se desplegó en Vercel, no se ejecutaron migraciones en Supabase remoto, no se alteraron migraciones históricas ni cambios de US-007, y no se conectaron servicios de pago ni credenciales.*
