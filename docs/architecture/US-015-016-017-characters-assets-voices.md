# Fase 3 · Bloque 1 — Estudio de Personajes, Activos Audiovisuales y Voces (US-015, US-016, US-017)

**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Rama:** `feature/phase3-b1-characters-assets-voices`  
**Historias cubiertas:** `US-015` (Catálogo y gobierno DOC-06), `US-016` (Referencias visuales, modelos 3D y activos), `US-017` (Perfiles de voz, muestras maestras y contratos de integración)  
**Decisión de almacenamiento aplicada:** **Opción B** — `MediaStorageAdapter` desacoplado + adaptador local determinista (`local_deterministic`, `isProductive = false`) para desarrollo y pruebas, con contratos tipados reservados para futuros adaptadores productivos (`supabase_storage`, `s3_compatible`, `cloudflare_r2`) sin seleccionar ni implementar proveedor productivo hasta aprobar el ADR de Object Storage.

---

## 1. Principios de integración y reutilización

Esta implementación extiende directamente la infraestructura consolidada en `main` sin duplicar tablas, clientes Supabase ni mecanismos de autenticación o aprobación:

1. **Cero migraciones SQL nuevas y cero cambios a US-006:** reutiliza las tablas existentes `characters`, `character_versions`, `character_initial_approvals`, `media_assets`, `provider_configs` y `audit_events` (migraciones `0001`–`0012`).
2. **Único canal de gobernanza DOC-06:** las decisiones y revocaciones DOC-06 se ejecutan exclusivamente mediante las funciones PostgreSQL protegidas `public.record_character_initial_approval` y `public.revoke_character_initial_approval` (migración `0004` + endurecimiento `0009`/`0012`), usando el cliente SSR sujeto a RLS (`createSupabaseServerClient`).
3. **Cero bypass de RLS:** ningún archivo del Bloque 1 importa `createSupabaseAdminClient` ni `SUPABASE_SERVICE_ROLE_KEY`. Todas las rutas administrativas exigen sesión administrativa humana activa (`requireAdminSession` / `requireEditorialAdminApiContext`) y rechazan encabezados de worker o IA (`WORKER_APPROVAL_FORBIDDEN`).
4. **Cero costos externos ni proveedores de pago:** no se conecta ninguna API externa de generación de voz, imagen o almacenamiento productivo.

---

## 2. Arquitectura técnica del Bloque 1

```text
src/
├── lib/
│   ├── storage/
│   │   ├── types.ts                  # Interfaz MediaStorageAdapter, retención y contratos futuros (ADR pendiente)
│   │   ├── local-adapter.ts          # LocalDeterministicStorageAdapter (server-only, SHA-256 real, isProductive=false)
│   │   └── local-adapter.test.ts     # Pruebas unitarias de almacenamiento Opción B y contratos futuros
│   ├── providers/
│   │   └── voice.ts                  # voiceProfileSpecSchema, filtro antisecretos, VoiceProviderAdapter y dry-run sin costo
│   └── studio/
│       ├── types.ts                  # Tipos de dominio de personajes, versiones, DOC-06 y activos
│       ├── governance.ts             # Evaluación DOC-06, invariantes CAT-01, canonical JSON, contrato de activos
│       ├── validation.ts             # Esquemas Zod y mapeo seguro de errores SQLSTATE
│       ├── server.ts                 # Servicio SSR+RLS (server-only) de catálogo, versiones, DOC-06 y activos
│       └── studio.test.ts            # Pruebas US-015/016/017, APIs protegidas, ESLint y fronteras de seguridad
├── app/
│   ├── admin/
│   │   ├── personajes/
│   │   │   ├── page.tsx              # Catálogo oficial de los 8 personajes CAT-01..CAT-08
│   │   │   ├── [code]/page.tsx       # Ficha integral: versiones, DOC-06, referencias y voz
│   │   │   └── actions.ts            # Server Actions protegidas ("use server")
│   │   └── activos/
│   │       └── page.tsx              # Biblioteca de activos audiovisuales con filtros y trazabilidad SHA-256
│   └── api/admin/
│       ├── characters/route.ts               # GET catálogo y estado DOC-06
│       ├── characters/[code]/route.ts        # GET detalle de personaje
│       ├── characters/[code]/versions/route.ts   # POST nueva versión inmutable (awaiting_approval)
│       ├── characters/[code]/doc06/route.ts      # POST decisión DOC-06 vía RPC
│       ├── characters/[code]/doc06/revoke/route.ts # POST revocación DOC-06 vía RPC
│       ├── characters/[code]/activate/route.ts   # POST activar versión solo con DOC-06 4/4
│       ├── media-assets/route.ts             # GET listado filtrado / POST registro con SHA-256
│       └── media-assets/[id]/route.ts        # PATCH únicamente section_key, manual_tags, is_reusable
└── components/studio/
    ├── StorageStatusBanner.tsx           # Aviso explícito de Opción B y ADR de Object Storage pendiente
    ├── CharacterGovernanceWorkspace.tsx  # Interfaz cliente de detalle de personaje (acciones inyectadas por props)
    └── MediaAssetLibrary.tsx             # Interfaz cliente de registro y edición de metadatos permitidos
```

---

## 3. Detalle por historia de usuario

### US-015 — Catálogo y gobierno DOC-06 de los ocho personajes

- **Ocho personajes oficiales (`CAT-01` a `CAT-08`):** leídos desde `public.characters` con sus funciones editoriales, secciones, afinidad regional e indicadores de gobernanza.
- **Invariantes editoriales:** únicamente **Gatalina Ríos (`CAT-01`)** puede abrir y cerrar emisiones (`is_opener_closer = true`) y presentar noticias trágicas (`can_present_tragic_news = true`), validado en base de datos (`0004`) y en dominio (`validateCharacterEditorialRoleInvariants`).
- **Versiones inmutables (`character_versions`):**
  - Cada versión calcula un `spec_sha256` determinista sobre su especificación JSON canónica (colores hex, vestuario/rasgos, estilo narrativo, perfil de voz y referencias visuales/audio/3D).
  - Toda nueva versión nace en `approval_gate = 'awaiting_approval'` y `approval_id = null`. **Nunca hereda aprobaciones DOC-06 de versiones anteriores.**
- **Cuatro áreas DOC-06 obligatorias:**
  1. `produccion_visual`
  2. `direccion_editorial`
  3. `etica_diversidad`
  4. `legal`
- **Historial append-only, rechazo y revocación:**
  - Los rechazos exigen notas explicativas (mínimo 5 caracteres) y quedan preservados en el historial sin sobrescribirse cuando se vuelve a aprobar.
  - Dos aprobaciones vigentes simultáneas para la misma combinación `(character_version_id, review_area)` quedan bloqueadas por el mecanismo transaccional de `record_character_initial_approval` (H-01).
  - La activación (`active_version_id`) exige las 4 áreas vigentes (`4/4`).
  - La revocación (`revoke_character_initial_approval`) exige motivo explícito, recalcula `initial_governance_complete = false`, retira `active_version_id` si corresponde y bloquea la producción dependiente (H-03).

### US-016 — Referencias visuales, modelos 3D y activos originales

- **Clases soportadas en Bloque 1:**
  - `character_master_image` (retención `character_canonical`, indefinida)
  - `character_3d_model` (retención `character_canonical`, indefinida)
  - `original_source` (retención `final_indefinite`, indefinida)
  - `voice_master_sample` (retención `character_canonical`, indefinida)
  - `voice_stem` (retención `intermediate_90d`, expiración automática a 90 días)
- **Integridad y trazabilidad:**
  - `LocalDeterministicStorageAdapter` calcula el hash `SHA-256` real del contenido en servidor (`node:crypto`), construye claves deterministas libres de path traversal y rechaza colisiones de hash (`STORAGE_IMMUTABLE_CONFLICT`).
  - Si el llamador envía `expectedSha256`, una discrepancia aborta el registro con HTTP `409 SHA256_MISMATCH`.
  - La actualización (`PATCH /api/admin/media-assets/[id]`) modifica exclusivamente los tres campos editables permitidos por US-006 (`section_key`, `manual_tags`, `is_reusable`), preservando inmutables hash, ubicación, MIME, tamaño y retención.

### US-017 — Perfiles de voz, muestras maestras y contratos de integración

- **Perfil de voz estructurado (`voice_profile_spec`):** validado con `voiceProfileSpecSchema` (idioma, acento, tono, ritmo, timbre, lineamientos editoriales, estilos prohibidos, glosario de pronunciación, frecuencia de muestreo y LUFS objetivo).
- **Protección contra credenciales en JSONB:** `findForbiddenSecretKeys` inspecciona recursivamente llaves y valores (incluyendo patrones `sk-`, `sb_secret_`, `ghp_`, `AIza` y JWTs) para impedir que cualquier secreto se almacene en `voice_profile_spec` o `technical_metadata`.
- **Muestras maestras (`voice_master_sample`):** validación de MIME de audio y duración acotada (entre 1 s y 10 min) vinculada al personaje y referenciable desde `character_versions.voice_ref_asset_id`.
- **Contrato `VoiceProviderAdapter`:** desacoplado de proveedores productivos; incluye `DeterministicVoiceContractAdapter` para pruebas dry-run sin llamadas de red ni costos externos.

---

## 4. Almacenamiento Opción B — Limitaciones productivas y contratos futuros

| Proveedor | Código | Estado | ADR Object Storage | Variables privadas reservadas (solo servidor) |
|---|---|---|---|---|
| Adaptador Local Determinista | `local_deterministic` | **Activo (dev/pruebas)** | No productivo (`isProductive = false`) | Ninguna |
| Supabase Storage | `supabase_storage` | Contrato reservado (`implemented: false`) | Pendiente de aprobación | `NEXT_PUBLIC_SUPABASE_URL`, `MEDIA_SUPABASE_STORAGE_BUCKET` |
| Object Storage S3-compatible | `s3_compatible` | Contrato reservado (`implemented: false`) | Pendiente de aprobación | `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY` |
| Cloudflare R2 | `cloudflare_r2` | Contrato reservado (`implemented: false`) | Pendiente de aprobación | `CLOUDFLARE_R2_ACCOUNT_ID`, `CLOUDFLARE_R2_BUCKET`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY` |

### Limitaciones explícitas de `local_deterministic`

1. **No persiste entre reinicios ni réplicas serverless:** el almacén de bytes reside en memoria del proceso Node.js y es apto únicamente para desarrollo local y pruebas automatizadas.
2. **URLs firmadas no descargables en producción:** apuntan a `https://local-storage.michinoticiero.invalid/...` con marca `isProductive: false`.
3. **Bloqueo fail-closed de proveedores no aprobados:** invocar `createMediaStorageAdapter("supabase_storage" | "s3_compatible" | "cloudflare_r2")` lanza `StorageAdapterError("STORAGE_PROVIDER_NOT_IMPLEMENTED")` hasta que se apruebe el ADR de Object Storage e implemente el adaptador seleccionado.
4. **Carga de binarios en UI:** en Bloque 1 el registro vía formulario/API procesa payloads pequeños en base64 para el adaptador local; al adoptar un proveedor productivo deberá añadirse subida directa con URLs prefirmadas desde servidor para archivos pesados (modelos 3D y masters de audio/video).

---

## 5. Seguridad y fronteras verificadas

- **Server-only:** `src/lib/studio/server.ts` y `src/lib/storage/local-adapter.ts` incluyen `import "server-only"` y llamadas a `assertServerEnvironment(...)`.
- **Regla ESLint:** `eslint.config.mjs` prohíbe importar `@/lib/studio/server` y `@/lib/storage/local-adapter` dentro de `src/components/**`.
- **Inyección de acciones:** los componentes cliente (`CharacterGovernanceWorkspace`, `MediaAssetLibrary`) reciben Server Actions mediante props desde Server Components, manteniendo limpio el grafo estático del navegador.
- **Cabeceras de respuesta:** todas las APIs responden con `Cache-Control: no-store` (`EDITORIAL_NO_STORE_HEADERS`).
- **Sin acceso a `service_role`:** verificado automáticamente en `src/lib/studio/studio.test.ts`.
