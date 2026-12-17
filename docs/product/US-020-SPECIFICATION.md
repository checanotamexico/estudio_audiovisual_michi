# Especificación Técnica y Funcional — US-020: Guiones y Rundown Editorial (v7.3 — AG-DOC-003)

**Versión documental:** v7.3 (Actualización documental AG-DOC-003, base v7.2)<br>
**Fecha:** 2026-12-16<br>
**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Historia:** US-020 — Guiones y rundown editorial  
**Ruta en repositorio:** `docs/product/US-020-SPECIFICATION.md`  
**Base de diseño original:** `be34c59e44ea69317723413f867e4ccb512ccd57` · **Integración núcleo (PR #36):** `9e972d55f86124e49a396b5929873d7c0a3898ab` · **Remoto Supabase (`wfohhnghckeddzcmshbe`):** `0001`–`0020` alineadas  
**Documentos hermanos sincronizados:**  
- `docs/product/US-020-ACCEPTANCE-TESTS.md` (v7.2 — matriz de 158 IDs y estado técnico regularizado)
- `docs/architecture/US-020-SQL-CHANGE-PROPOSAL.md` (v7.2 — `0020` implementada; Sección 9 diferida a US-021/US-022+)
**Estado:** **US-020 implementada y validada localmente para el alcance de cierre**. La validación CI ahora se ejecuta en todo PR mediante el workflow de migraciones. Auditoría independiente: ticket **AG-020-AUD**, ejecutada por **Codex**; regularización y cobertura automatizada: **AG-020-REG**. **H-16, H-17 y H-19: cerrados en diseño; su implementación es requisito de entrada de US-021/US-022+. H-18: cerrado para US-020**, con prueba RPC `HAND-20-18b` (PR #44); la revalidación al persistir el snapshot corresponde a US-021. La condición de ratificación retroactiva de US-020 (PEND-20-05) se cumplió el 2026-12-17 mediante la comparación post-0022 documentada en `docs/governance/ETAPA-1-DICTAMEN.md` §2. La migración 0020 conserva 47 tablas; `storageIsProductive = false` sigue vigente hasta el ADR de Object Storage (`PEND-20-04`).

### Historial de cambios documentales

| Versión | Ticket | Fecha | Resumen de cambios |
|---|---|---|---|
| v1.0 | AG-020-01 | 2026-12-14 | Especificación inicial RF-20-01..14, DEC-020-01..10, `ScriptBodyV1` y `EditionScriptHandoffV1`. |
| v2.0 | AG-020-02 | 2026-12-14 | Incorporación de H-01..H-12 y verificaciones 4.1..4.6 (aprobadores separados, `coverage_section_key`, evidencias H-10, hashing neutral H-12, MVCC 4.1, tipos 4.5). |
| v3.0 | AG-020-03 | 2026-12-14 | Alternativa A (4 RPCs en `rundown_segments`), separación ACL vs triggers y recomendación Opción B en US-021. |
| v4.0 | AG-020-04 | 2026-12-14 | Resolución F-01 (`sources[].excerpt`), F-02..F-04 (unicidad, invalidación y actor US-021), F-05 (`target_duration_sec`), F-06 (separación cierre US-020/US-021) y F-07 (4 RPCs). |
| v5.0 | AG-020-05 | 2026-12-14 | Conciliación total H-13/H-14/H-15: corrección de referencias internas (`4.3`, `5.1`–`5.3`), modelo `BYPASSRLS`/ACL/RLS/`SECURITY DEFINER`/SSR y contrato completo `EditionScriptHandoffV1`. |
| v6.0 | AG-020-06 | 2026-12-14 | Integridad del handoff H-16 a H-19: identidad/unicidad de snapshots, invalidación transaccional, contrato multicapa de `sources[].excerpt` y 6 puntos de control. |
| v7.0 | AG-020-07 | 2026-12-15 | Cierre documental bloques A–F: privilegios efectivos (`proacl`/`PUBLIC`/herencia), `P0002` vs `23503`, garantía MVCC CTE único en PG 17, `UNIQUE NULLS NOT DISTINCT`, orden uniforme de locks y partición 1:1 de 158 IDs. |
| **v7.1** | **US-020 Cierre** | **2026-12-15** | **Implementación y cierre operativo de US-020:** migración `0020_scripts_and_rundown_editorial.sql` integrada (PR #36) y aplicada en remoto (`wfohhnghckeddzcmshbe`), UI interactiva `/admin/guiones` + `/admin/guiones/[code]` y endpoint determinista `POST /api/admin/editions/[code]/scripts/draft`. |
| **v7.2** | **AG-020-REG** | **2026-12-16** | Regularización de pruebas locales, clasificación explícita H-16..H-19, matriz ejecutable de 158 IDs y sincronización de decisiones/pendientes tras auditoría independiente AG-020-AUD (Codex). |
| **v7.3** | **AG-DOC-003** | **2026-12-17** | Registra el cumplimiento de la condición de ratificación PEND-20-05 según ETAPA-1-DICTAMEN v3 §2. |

---

## 1. Propósito, alcance y frontera estricta US-020 vs US-021 (F-06)

US-020 especifica el módulo operativo de **ediciones, escaleta editorial (rundown) de 900 segundos y guiones estructurados versionados**, reutilizando las 47 tablas y servicios ya integrados en `origin/main` (`be34c59e44ea69317723413f867e4ccb512ccd57`, migraciones `0001`–`0019`):

- **Dentro del alcance y criterios de cierre de US-020:** administración de ediciones regulares/especiales, armado y reordenamiento atómico del rundown de 900 s (vía 4 RPCs definitivas), selección y revalidación de noticias desde expedientes US-007/US-011/US-012/US-013/US-014, asignación de los 8 personajes DOC-06 y escenarios US-018, generación asistida y edición estructurada `ScriptBodyV1`, versionado inmutable concurrente-seguro, aprobaciones/revocaciones vía US-008 y construcción/validación MVCC del contrato **`EditionScriptHandoffV1`**. (**0 tablas nuevas en US-020**; 47 tablas totales.)
- **Fuera de los criterios de terminación de US-020 (propiedad exclusiva de US-021 / US-022):** persistencia durable en `edition_handoff_snapshots` y `edition_handoff_snapshot_invalidations`, RPC `persist_edition_handoff_snapshot()`, creación y ejecución de `production_jobs` de cápsulas/ensamblaje, reintentos de workers, regeneraciones `targeted_fix`, síntesis TTS, renderizado de video y publicación. Las secciones que documentan `edition_handoff_snapshots` constituyen **contratos de interfaz y propuesta arquitectónica para US-021**, no entregables de US-020.

---

## 2. Requisitos funcionales (Sección A)

| ID | Requisito funcional | Base existente reutilizada | Comportamiento normativo consolidado en US-020 |
|---|---|---|---|
| **RF-20-01** | Crear y administrar ediciones regulares y especiales | `public.editions` (`0006`) | Crear edición con `code` único, `title`, `edition_type`, `broadcast_date`, `target_publish_at` y `target_duration_sec` (`900` obligatorio en `daily_regular`). `target_duration_sec`, `edition_type` y `approved_character_codes` quedan **bloqueados (`42501`) mientras `rundown_gate = 'approved'`** (Sección 6, F-05). |
| **RF-20-02** | Seleccionar noticias desde expedientes editoriales | `editorial_dossiers`, `editorial_dossier_versions`, `news_items` (`0005`, `0013`) | Solo elegibles expedientes no `archived` con `selection_gate = 'approved'` vigente y `lifecycle_status <> 'discarded'`. Revalidación obligatoria en 4 momentos (Sección 5.3, H-04). |
| **RF-20-03** | Considerar verificaciones, evaluaciones y correcciones | `news_editorial_evaluations` (`0015`), `dossier_verification_reports` (`0016`), `editorial_update_proposals` (`0019`), `editorial_corrections` (`0008`) | Evalúa prioridad 7D, `verification_status`, actualizaciones US-014 críticas/altas pendientes, correcciones abiertas y versión vigente del expediente (Sección 5.3). |
| **RF-20-04** | Organizar segmentos por sección y territorio con concurrencia segura | `rundown_segments` (`0006`), `characters.section_key` (`0004`), `RUNDOWN_SECTION_KEYS` (`US-013`) | Conserva `section_key` (`0004`), persiste `coverage_section_key` (H-09) y centraliza todas las escrituras en las 4 RPCs definitivas `create_edition_rundown_segment`, `update_edition_rundown_segment`, `delete_edition_rundown_segment` y `reorder_edition_rundown_segments` (Sección 4.2, F-07). |
| **RF-20-05** | Evitar contenido de relleno mediante US-013 | `rundown_coverage_proposals`, `evaluateSectionCoverage()`, `detectUnsourcedFactualClaims()` (`0017`) | Ante `cobertura_insuficiente`, solo permite alternativas etiquetadas (`context`, `follow_up`, `public_service`) o redistribución respaldadas por propuesta US-013 aprobada. |
| **RF-20-06** | Asignar los ocho personajes oficiales | `characters` (`CAT-01..CAT-08`), `character_versions`, `is_character_version_production_ready()` (`0004`, `0006`) | Toda `daily_regular` exige 8/8 personajes titulares con DOC-06 4/4 vigente (Sección 5.2). |
| **RF-20-07** | Construir un rundown de exactamente 900 segundos | `editions.target_duration_sec = 900`, `rundown_segments.target_duration_sec` (`0006`) | Borrador parcial permitido en `in_preparation`; compuerta de aprobación `edition_rundown` exige suma exacta igual a `editions.target_duration_sec` (`900` en `daily_regular`, Sección 6). |
| **RF-20-08** | Generar guiones estructurados por segmento | `script_versions.script_body` (`0006`) | Generación asistida determinista y edición estructurada validada estrictamente contra `ScriptBodyV1` (Sección 4.3). |
| **RF-20-09** | Asociar fuentes (con `excerpt`), afirmaciones y evidencias verificables | `editorial_dossier_sources` (`0013:192`), `editorial_dossier_claims`, `editorial_dossier_evidences` | Todo `fact` exige `claimIds`, `sourceIds` **y `evidenceIds` (`supports`)**; toda `statement` con `statementBasis = 'source_excerpt'` valida `sources[].excerpt` exactamente contra `editorial_dossier_sources.excerpt` en BD (Sección 4.4, F-01, H-10). |
| **RF-20-10** | Separar hechos, declaraciones, contexto y opiniones | `editorial_dossier_claims.classification` (`0013`) | `blockKind` obligatorio sin valor por defecto; ningún elemento `pending_verification` o no verificado puede ser `fact` (Sección 4.4). |
| **RF-20-11** | Crear versiones inmutables de guiones | `script_versions` (`0006`) | `create_next_script_version()` con control optimista `expectedParentVersionId`, `approval_gate = 'awaiting_approval'`, `approval_id = NULL` y versión previa a `'superseded'` (Sección 6). |
| **RF-20-12** | Trazabilidad de autoría, fechas y hashes deterministas | `script_versions.content_sha256`, `audit_events` | Módulo criptográfico neutral `src/lib/crypto/hash.ts` independiente de `local-adapter.ts` (Sección 4.4, H-12). |
| **RF-20-13** | Reutilizar el sistema de aprobaciones de US-008 | `editorial_approvals`, `record_editorial_decision()`, `revoke_editorial_approval()` | `edition_proposal`, `edition_rundown` y `script_version` exclusivamente vía US-008, respetando el modelo de 4 capas ACL/`BYPASSRLS`/RLS/Triggers (Sección 7.1 y `US-020-SQL-CHANGE-PROPOSAL.md` Sección 6). |
| **RF-20-14** | Construir y validar snapshot `EditionScriptHandoffV1` para US-021 | `get_edition_handoff_consistent_snapshot()`, contratos US-021 | Lectura MVCC consistente (4.1), aprobadores separados (H-02), activos no intercambiables y contrato de persistencia/invalidación/actor delimitado para US-021 (Sección 7). |

---

## 3. Decisiones arquitectónicas (Sección B)

| ID | Decisión | Estado | Justificación y criterio clave |
|---|---|---|---|
| **DEC-020-01** | **0 tablas nuevas en US-020 (47 tablas)** + `rundown_segments.coverage_section_key` (H-09) + 4 RPCs definitivas con `REVOKE INSERT/UPDATE/DELETE` directo en `rundown_segments` (AG-03-01, F-07, H-15) | Implementada en 0020; verificada localmente<br>Aprobación del propietario: aprobada (2026-12-17) | Reutiliza el esquema existente, persiste sección US-013 antes del guion y elimina inversión de locks `40P01` para roles de aplicación. |
| **DEC-020-02** | **Duración exacta de 900 s en `daily_regular` al aprobar + bloqueo de `editions.target_duration_sec` tras aprobar escaleta (F-05)** | Implementada en 0020; verificada localmente<br>Aprobación del propietario: aprobada (2026-12-17) | Impide mutar `target_duration_sec` a `600` manteniendo aprobada una escaleta de `900 s` (`42501` hasta revocar `edition_rundown`). |
| **DEC-020-03** | **8/8 personajes `CAT-01..CAT-08` con DOC-06 4/4 en `daily_regular`** | Regla PRD confirmada<br>Aprobación del propietario: aprobada (2026-12-17) | Revalidado en aprobación y en construcción del handoff. |
| **DEC-020-04** | **`CAT-01` abre (`pos=1`) y cierra (`pos=N`) toda edición** | Regla PRD confirmada (endurecimiento SQL propuesto)<br>Aprobación del propietario: aprobada (2026-12-17) | Verificado en `validate_edition_rundown_roster()` y `reorder_edition_rundown_segments()`. |
| **DEC-020-05** | **Separación `fact`/`statement`/`context`/`opinion` + `sources[].excerpt` en `ScriptBodyV1` (F-01, H-10)** | Implementada en 0020 y validadores; verificada localmente<br>Aprobación del propietario: aprobada (2026-12-17) | Cierra la inconsistencia de `statementBasis = "source_excerpt"` exigiendo `sources[].excerpt` hidratado/validado contra `editorial_dossier_sources.excerpt` (`0013:192`). |
| **DEC-020-06** | **Versionado inmutable concurrente-seguro (`create_next_script_version`) y aprobaciones por ID, versión y SHA-256** | Implementada en 0020; verificada localmente<br>Aprobación del propietario: aprobada (2026-12-17) | Previene pérdida de actualizaciones, duplicación y aprobación de versiones `superseded`. |
| **DEC-020-07** | **US-008 exclusivo preservando permisos compartidos (H-08) y modelo de seguridad explícito ACL / `BYPASSRLS` / RLS / Triggers (AG-03-02, H-14)** | Implementada en 0020; verificada localmente<br>Aprobación del propietario: aprobada (2026-12-17) | Protege a US-007, US-008 y US-018; separa `SEC-20-05A` (ACL) de `SEC-20-05B` (triggers) y nunca atribuye a RLS restricciones sobre `service_role`. |
| **DEC-020-08** | **Frontera US-020 / US-021 / US-022+ para integridad, persistencia, invalidación y fencing del handoff (AG-03-03, H-16..H-19, Bloques C–E)** | Diseño aprobado por el propietario (2026-12-17); persistencia, invalidación y fencing siguen como requisitos de entrada de US-021/US-022+ | H-16, H-17 y H-19: cerrados en diseño, requisitos de entrada de US-021. H-18: cerrado para US-020; evidencia `HAND-20-18b` (`supabase/tests/us020_scripts_rundown_audit.sql`, PR #44). US-021 revalida al persistir. |
| **DEC-020-09** | **Generación asistida determinista, sin dependencia obligatoria de LLM externo** | Implementada en el borrador determinista; verificada localmente<br>Aprobación del propietario: aprobada (2026-12-17) | Opera con `cost_usd = 0`; cualquier futuro LLM pasa por los mismos validadores Zod anti-invención. |
| **DEC-020-10** | **Renderizado, TTS y publicación fuera de US-020 + hashing neutral en `src/lib/crypto/hash.ts` (H-12)** | Hashing implementado; renderizado/TTS/publicación diferidos<br>Aprobación del propietario: aprobada (2026-12-17) | Desacopla hashing de `local-adapter.ts` y mantiene US-020 sin efectos colaterales sobre producción/publicación. |

---

## 4. Modelo de dominio y contratos tipados (Sección C, F-01, H-09, H-10, H-12, 4.5)

### 4.1 Tipos canónicos reutilizados (4.5)
- `OfficialCharacterCode`: `"CAT-01" | "CAT-02" | "CAT-03" | "CAT-04" | "CAT-05" | "CAT-06" | "CAT-07" | "CAT-08"` (`0004`).
- `CanonicalCharacterSectionKey`: `"conduccion_central" | "calle_vida_urbana" | "analisis_politico" | "espectaculos_tendencias" | "costumbres_vida_local" | "verificacion_neta_o_fake" | "clima_horoscopo" | "deportes"` (`0004`).
- `RundownSectionKey`: `"nacional" | "queretaro" | "cdmx_edomex" | "economia" | "internacional" | "sociedad_servicios"` (`src/lib/rundown/coverage.ts`, `0017`).
- `VoiceProfileSpec`: importado directamente de `src/lib/providers/voice.ts:57-101` (`voiceProfileSpecSchema`, con bloqueo anti-secretos).

### 4.2 Persistencia de `coverage_section_key` (H-09) y las 4 RPCs definitivas de `rundown_segments` (F-07 / H-15)
- `rundown_segments` (`0006:59-77`) añade la columna aditiva nullable `coverage_section_key text NULL CHECK (...)` para conservar la sección US-013 antes del guion (registros históricos `NULL` compatibles).
- Toda escritura sobre `rundown_segments` pasa exclusivamente por las cuatro RPCs con firma completa y definitiva documentadas en `US-020-SQL-CHANGE-PROPOSAL.md` Secciones 3.1 a 3.4 (usando `P0002` para recurso no encontrado/eliminación repetida, `23503` solo para violaciones reales de FK como `capsules ON DELETE RESTRICT`, `22023` para `NULL`/elemento `NULL` y `23514` para arreglo vacío o escaleta sin segmentos):
  1. `public.create_edition_rundown_segment(uuid, int, text, text, uuid, int, text, text, uuid, uuid, text) RETURNS public.rundown_segments` (Sección 3.1)
  2. `public.update_edition_rundown_segment(uuid, uuid, timestamptz, text, text, uuid, int, text, text, uuid, uuid, text) RETURNS public.rundown_segments` (Sección 3.2)
  3. `public.delete_edition_rundown_segment(uuid, uuid) RETURNS uuid` (Sección 3.3)
  4. `public.reorder_edition_rundown_segments(uuid, uuid[]) RETURNS SETOF public.rundown_segments` (Sección 3.4)

### 4.3 Esquema canónico tipado `ScriptBodyV1` (corregido F-01)

```ts
import type { RundownSectionKey } from "@/lib/rundown/coverage";

export type OfficialCharacterCode =
  | "CAT-01" | "CAT-02" | "CAT-03" | "CAT-04"
  | "CAT-05" | "CAT-06" | "CAT-07" | "CAT-08";

export type CanonicalCharacterSectionKey =
  | "conduccion_central"
  | "calle_vida_urbana"
  | "analisis_politico"
  | "espectaculos_tendencias"
  | "costumbres_vida_local"
  | "verificacion_neta_o_fake"
  | "clima_horoscopo"
  | "deportes";

export type ScriptBlockKind =
  | "fact"
  | "statement"
  | "context"
  | "opinion"
  | "transition"
  | "public_service";

export interface ScriptBodyV1 {
  schemaVersion: "script-body-v1";
  editionId: string;
  editionCode: string;
  editionType: "daily_regular" | "festive_special" | "extraordinary_special";
  targetDurationSec: number;
  rundownFingerprintSha256: string;
  editorialStateFingerprintSha256: string;
  generatedMode: "deterministic_assisted" | "human_edited" | "llm_assisted_validated";
  changeReason: string;
  segments: Array<{
    rundownSegmentId: string;
    position: number;
    slotRole: "opening" | "section" | "closing";
    sectionKey: CanonicalCharacterSectionKey;
    coverageSectionKey: RundownSectionKey | null;
    coverageMode: "news" | "context" | "follow_up" | "public_service" | "institutional";
    characterCode: OfficialCharacterCode;
    characterVersionId: string;
    cameoCharacterVersionId: string | null;
    assignmentOverrideReason: string | null;
    sceneryItemId: string | null;
    sceneryVersionId: string | null;
    timing: {
      startSec: number;
      endSec: number;
      segmentAudiovisualDurationSec: number;
      estimatedSpeechDurationSec: number;
      visualBufferSec: number;
    };
    editorialRefs: {
      newsItemId: string | null;
      dossierId: string | null;
      dossierVersionId: string | null;
      dossierVersionNumber: number | null;
      dossierVersionSha256: string | null;
      verificationReportId: string | null;
      verificationStatus: "verificado" | "con_inconsistencias" | "verificacion_insuficiente" | "pendiente" | null;
      evaluationId: string | null;
      coverageProposalId: string | null;
      pendingUpdateProposalIds: string[];
      isTragic: boolean;
    };
    headline: string;
    toneDirective: "serious_sober" | "informative" | "analytical" | "warm_local" | "dynamic";
    forbiddenHumor: boolean;
    blocks: Array<{
      blockId: string;
      order: number;
      speakerCharacterCode: OfficialCharacterCode;
      blockKind: ScriptBlockKind;            // OBLIGATORIO en Zod; SIN valor por defecto
      text: string;
      attribution: string | null;            // OBLIGATORIO en statement, opinion y pending_verification
      verificationCaveat: string | null;     // OBLIGATORIO en afirmaciones pendientes/inconsistentes
      statementBasis: "evidence_ref" | "source_excerpt" | null; // OBLIGATORIO (no null) en statement; null en los demás
      claimIds: string[];
      sourceIds: string[];
      evidenceIds: string[];
      estimatedSpeechSec: number;
    }>;
    sources: Array<{
      sourceId: string;
      sourceName: string;
      sourceUrl: string | null;
      consultedAt: string;
      excerpt: string;                       // OBLIGATORIO (F-01): coincide exactamente con editorial_dossier_sources.excerpt (0013:192)
      reliabilityTier: "high" | "standard" | "requires_corroboration";
    }>;
    evidences: Array<{
      evidenceId: string;
      sourceId: string;
      claimId: string | null;
      evidenceType: "document" | "official_release" | "quote" | "data_point" | "media_clip" | "web_capture" | "other";
      excerptOrData: string;
      reviewStatus: "pending_review" | "supports" | "partial" | "contradicts" | "insufficient";
      mediaAssetId: string | null;
    }>;
    productionNotes: {
      lowerThirdText: string | null;
      cameraFramingHint: string | null;
      visualCues: string[];
    };
  }>;
}
```

### 4.4 Reglas normativas de fuentes (`excerpt`), afirmaciones, evidencias y hashing neutral (F-01, H-10, H-12)

| `blockKind` | `attribution` | `statementBasis` | `claimIds` | `sourceIds` | `evidenceIds` | Validación exacta |
|---|---|---|---|---|---|---|
| **`fact`** | Opcional | `null` | **$\ge 1$** (`fact`, `supported`) | **$\ge 1$** | **$\ge 1$** (`review_status = 'supports'`, coherente con `sourceIds`/`claimIds`) | Prohibido si `verificationStatus !== 'verificado'`. |
| **`statement`** | **Obligatorio** | **`'evidence_ref'` o `'source_excerpt'`** | **$\ge 1$** en `news`/`follow_up` | **$\ge 1$** | **$\ge 1$** si `evidence_ref`; `[]` permitido **solo** si `source_excerpt` | En `source_excerpt`, cada `sourceId` referenciado debe existir en `segment.sources[]` con `excerpt` no vacío idéntico a `editorial_dossier_sources.excerpt` en BD (`0013:192`); si el cliente altera `excerpt` o `sourceUrl` → `422 SOURCE_EXCERPT_OR_URL_TAMPERED`. |
| **`context`** | Opcional | `null` | Opcional | **$\ge 1$** si cita datos/fechas | **$\ge 1$** si respalda dato concreto | `detectUnsourcedFactualClaims()` si `sourceIds = []`. |
| **`opinion`** | **Obligatorio** | `null` | Opcional | Opcional ($\ge 1$ si cita dato) | Opcional | Prohibido en `isTragic = true`; sujeto a `detectUnsourcedFactualClaims()`. |
| **`transition`** | `null` | `null` | `[]` | `[]` | `[]` | Sujeto a `detectUnsourcedFactualClaims()`. |
| **`public_service`** | Opcional | `null` | Opcional | **$\ge 1$** si cita alertas/datos | Recomendado | Requiere `coverageProposalId` aprobado bajo US-013. |

- **`pending_verification`:** jamás `blockKind = 'fact'`; requiere `statement` o `context` con `attribution` y `verificationCaveat`.
- **Contrato y validación multicapa de `sources[].excerpt` (H-18):**
  1. *Base de datos origen (`0013:192`):* `editorial_dossier_sources.excerpt text NOT NULL CHECK (length(trim(excerpt)) > 0)`.
  2. *RPC MVCC (`get_edition_handoff_consistent_snapshot()`, US-020 SQL):* selecciona obligatoriamente `excerpt` y aborta con `23514 INCOMPLETE_SOURCE_EXCERPT` si alguna fuente referenciada tiene `excerpt` nulo o vacío.
  3. *Validador de `ScriptBodyV1` (`src/lib/scripts/validation.ts` + `server.ts`, US-020 App):* Zod exige `excerpt: z.string().trim().min(1)` (`422 MISSING_SOURCE_EXCERPT` si falta/vacío) y valida igualdad exacta contra `editorial_dossier_sources.excerpt` en BD (`422 SOURCE_EXCERPT_OR_URL_TAMPERED` si diverge).
  4. *Constructor y validador del handoff (`buildEditionScriptHandoffV1()`, US-020 App):* cruza `script_body.segments[].sources[].excerpt` contra el snapshot MVCC y ejecuta `editionScriptHandoffV1Schema.parse()` antes de calcular `segmentSha256`/`handoffSha256`, rechazando con `409 HANDOFF_SOURCE_EXCERPT_INCONSISTENT` / `422 HANDOFF_INCOMPLETE_PAYLOAD` si está nulo, vacío o alterado (nunca emite un handoff incompleto).
  5. *Aceptación en US-021 (`persist_edition_handoff_snapshot()`, futura US-021):* revalida no nulidad/no vacuidad en Zod y SQL (`23514`).
- **Hashing neutral (H-12):** `src/lib/crypto/hash.ts` (`computeSha256Hex`, `canonicalizeJsonValue`, `computeCanonicalJsonSha256`), sin importar `src/lib/storage/local-adapter.ts`.

---

## 5. Gobierno editorial, matriz de personajes y revalidación en 4 momentos (Sección D, H-04, 4.6)

### 5.1 Cuatro categorías normativas (sin prohibiciones editoriales inventadas — 4.6)
1. **Restricción técnica / BD (`0004`–`0006`):** DOC-06 4/4 vigente; `CAT-01` único `is_opener_closer` y `can_present_tragic_news`; 8/8 titulares en `daily_regular`; `cameo <> titular`.
2. **Regla editorial confirmada (PRD):** `CAT-01` abre (`pos=1`) y cierra (`pos=N`); `is_tragic = true` solo con `CAT-01`, tono `serious_sober`, `forbiddenHumor = true`, `cameo = NULL`, sin `opinion`; no inventar hechos ni presentar noticias no verificadas como `fact`; aprobación final humana obligatoria.
3. **Preferencia de producción (NO bloqueante):** afinidad temática/territorial entre las 8 especialidades de `0004` y las 6 secciones US-013.
4. **Excepción justificada:** el administrador humano puede asignar fuera de preferencia registrando `assignmentOverrideReason` no vacío, sin violar categorías 1 ni 2.

### 5.2 Matriz oficial de los ocho personajes (`CAT-01`..`CAT-08`)

| Código | Personaje | Especialidad canónica (`0004`) | Preferencia de producción US-013 *(override permitido)* | Restricciones duras (Cat. 1 y 2) |
|---|---|---|---|---|
| **CAT-01** | Gatalina Ríos | `conduccion_central` | Todas | Exclusiva en `opening` (`pos=1`), `closing` (`pos=N`) e `is_tragic = true` (sin cameo, `serious_sober`). DOC-06 4/4. |
| **CAT-02** | Michi Reportero | `calle_vida_urbana` | `cdmx_edomex`, `queretaro`, `sociedad_servicios`, `nacional` | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |
| **CAT-03** | Lic. Garras | `analisis_politico` | `nacional`, `economia`, `internacional`, `cdmx_edomex`, `queretaro` | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |
| **CAT-04** | Michelle Michi | `espectaculos_tendencias` | `cdmx_edomex`, `sociedad_servicios`, `internacional`, `nacional` | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |
| **CAT-05** | Don Ronroneo | `costumbres_vida_local` | `queretaro`, `sociedad_servicios`, `cdmx_edomex` | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |
| **CAT-06** | La Checadora | `verificacion_neta_o_fake` | Todas *(verificación/servicio público)* | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |
| **CAT-07** | Madame Miaurora | `clima_horoscopo` | `sociedad_servicios`, `cdmx_edomex`, `queretaro`, `nacional` | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |
| **CAT-08** | Mimoso | `deportes` | `nacional`, `cdmx_edomex`, `queretaro`, `internacional` | Prohibido en `opening`/`closing` e `is_tragic = true`. DOC-06 4/4. |

### 5.3 Revalidación obligatoria de elegibilidad editorial en 4 momentos (H-04)

1. **Aprobación de `edition_rundown`:** `selection_gate = 'approved'` vigente, `lifecycle_status <> 'discarded'`, consistencia `is_tragic`, expediente no `archived`, sin actualizaciones US-014 críticas/altas ni correcciones abiertas.
2. **Aprobación de `script_version`:** las anteriores más `rundown_gate = 'approved'` vigente, `dossierVersionNumber`/`dossierVersionSha256` al día, `verification_status` compatible con bloques `fact` y evidencias en `supports`.
3. **Construcción MVCC de `EditionScriptHandoffV1`:** revalidación completa más DOC-06 4/4 vigente y aprobación vigente de `sceneryVersionId`.
4. **Aceptación inicial en US-021:** verificación de `handoffSha256` y vigencia de aprobaciones antes de persistir el snapshot.

Si una noticia pierde elegibilidad tras incluirse en el rundown: mientras `rundown_gate <> 'approved'` se bloquea aprobar la escaleta; si `rundown_gate = 'approved'` se bloquean aprobación de guion y handoff hasta crear `vN+1` o revocar `edition_rundown` vía US-008 para sustituir el segmento.

---

## 6. Duración de 900 segundos, protección de `target_duration_sec` y versionado (Secciones E y F, F-05, 4.3, 4.4)

1. `daily_regular`: `editions.target_duration_sec = 900` s exactos; posiciones contiguas `1..N`; `opening` (`CAT-01`) en `1`; `closing` (`CAT-01`) en `N`; tiempos acumulados `startSec`/`endSec` sin solapamientos ni huecos.
2. **Inmutabilidad estructural con escaleta aprobada (F-05):** mientras `editions.rundown_gate = 'approved'`, `guard_governable_approval_columns()` prohíbe modificar `target_duration_sec`, `edition_type` o `approved_character_codes` (`42501`), exigiendo revocar primero `edition_rundown` vía US-008 (`US-020-SQL-CHANGE-PROPOSAL.md` Sección 5.2).
3. **Locución vs duración audiovisual:** `estimatedSpeechDurationSec` (145 ppm + 0.8 s/cambio de bloque) `<= segmentAudiovisualDurationSec` (`visualBufferSec < 0` bloquea `422`; `> 45 %` sin `visualCues` advierte).
4. **Versionado concurrente (4.3):** `create_next_script_version()` con `expectedParentVersionId` bajo `editions FOR UPDATE` (`US-020-SQL-CHANGE-PROPOSAL.md` Sección 8.2).
5. **Doble fingerprint (4.4):** `rundownFingerprintSha256` (estructura) + `editorialStateFingerprintSha256` (estado editorial vivo) + revalidación explícita H-04.

---

## 7. Contrato hacia US-021: `EditionScriptHandoffV1`, modelo de acceso y delimitación (Sección G, F-02..F-04, F-06, H-14)

### 7.1 Propiedad, actor, modelo ACL/`BYPASSRLS`/RLS, unicidad e invalidación post-revocación

| Dimensión | Propiedad US-020 *(criterio de cierre de US-020)* | Propiedad US-021 *(propuesta diferida — NO criterio de cierre de US-020)* |
|---|---|---|
| **Construcción y consistencia MVCC (Bloque C)** | `get_edition_handoff_consistent_snapshot()` (`STABLE`, consulta CTE única en PG 17 `READ COMMITTED`, `US-020-SQL-CHANGE-PROPOSAL.md` Sección 8.1) + `buildEditionScriptHandoffV1()` + `computeCanonicalJsonSha256()` (`src/lib/crypto/hash.ts`). Expone `GET /api/admin/editions/[code]/handoff`. | Consume el payload validado y verifica `handoffSha256`. |
| **Actor y modelo de seguridad sin contradicción `BYPASSRLS` (F-04 / H-14 / Bloque A)** | No persiste snapshots ni crea jobs. | Endpoint SSR `POST /api/admin/editions/[code]/production/start` con principal **`authenticated`** (admin activo) invocando RPC `SECURITY DEFINER` **`public.persist_edition_handoff_snapshot(...)`** (`US-020-SQL-CHANGE-PROPOSAL.md` Sección 9.3). **Capa 1 (ACL):** escritura directa revocada a `PUBLIC`, `anon`, `authenticated`, `service_role`; `GRANT SELECT` solo a `authenticated` y `service_role`. **Capa 2 (ACL función):** `GRANT EXECUTE` solo a `authenticated` (0 entradas `PUBLIC` en `proacl`, sin herencia hacia `anon`/`service_role`). **Capa 3 (RLS):** aplica **únicamente a `authenticated`** (`FOR SELECT USING (is_active_admin())`); **no** restringe a `service_role` (`BYPASSRLS`). **Capa 4 (Triggers + identidad real `0012`):** `session_user`/`current_user`/`current_setting('role', true)`, `enforce_append_only()` y `guard_edition_handoff_snapshots_integrity()` protegen contra cualquier rol, incluido `service_role` con claims JWT inyectados. |
| **Unicidad e idempotencia sin UUID cero (F-02 / H-16 / Bloque D)** | Sella determinísticamente `handoffSha256` y `segmentSha256` (incluyendo `sources[].excerpt` F-01/H-18 y aprobadores separados H-02). | `edition_handoff_snapshots` (`enforce_append_only()`): **`UNIQUE NULLS NOT DISTINCT (edition_id, script_version_id, proposal_approval_id, rundown_approval_id, script_approval_id)`** (sin UUID cero, nativo PG 17) + `UNIQUE (id, edition_id)` + FK compuesta **`editions (active_handoff_snapshot_id, id) → edition_handoff_snapshots (id, edition_id)`** (garantiza misma edición) + trigger `guard_editions_active_handoff_snapshot()` y constraint trigger diferido en invalidaciones (impiden apuntar a snapshot invalidado) (`US-020-SQL-CHANGE-PROPOSAL.md` Sección 9.1). Misma tupla válida devuelve el mismo `id`; nueva aprobación permite crear `S2` aunque contenido/hash coincidan; snapshot invalidado jamás se devuelve como válido (`23514`); 0 coexistencia de dos snapshots válidos. |
| **Revocación e invalidación transaccional (F-03 / H-17 / Bloque E)** | `revoke_editorial_approval()` revierte gates en US-020 y bloquea emitir nuevos handoffs (`409`). | Snapshot original **jamás se muta ni borra**; `revoke_editorial_approval()` (y DOC-06/escenario) ejecuta en la **misma transacción** bajo el orden uniforme de locks (`editions FOR UPDATE → entidad → approvals → snapshots/invalidations → production_jobs`) la función privada **`invalidate_active_edition_handoff_snapshot()`** (`US-020-SQL-CHANGE-PROPOSAL.md` Sección 9.2): inserta en `edition_handoff_snapshot_invalidations`, limpia `editions.active_handoff_snapshot_id = NULL`, cancela `queued`/`paused`, señaliza `running` y registra `audit_events`. Cualquier fallo hace rollback total. |
| **Fencing, lease y protección contra promoción (H-19 / Bloque E)** | No aplica (sin workers ni artefactos en US-020). | **`production_jobs` añade `execution_fencing_token`, `lease_expires_at` e `invalidation_acknowledged_at`** (`US-020-SQL-CHANGE-PROPOSAL.md` Sección 9.4). El procesamiento externo ya enviado a un proveedor remoto no puede detenerse físicamente desde PostgreSQL, pero **toda persistencia y promoción en BD queda bloqueada determinísticamente** mediante `editions FOR SHARE` + `execution_fencing_token` + `is_handoff_snapshot_valid()` + `editions.active_handoff_snapshot_id` en 6 puntos de control: **US-021** (1) reclamo/reintentos `production_jobs`, (2) `targeted_fix`/regeneraciones, (3) `INSERT capsule_versions`, (4) `UPDATE capsules.active_version_id`; **US-022 / Distribución** (5) `INSERT deliverable_versions` / ensamblado final y (6) `approval_packages`, `deliverable_final` y `publications`. |

### 7.2 Contrato TypeScript completo `EditionScriptHandoffV1`

```ts
import type { VoiceProfileSpec } from "@/lib/providers/voice";
import type { RundownSectionKey } from "@/lib/rundown/coverage";
import type {
  CanonicalCharacterSectionKey,
  OfficialCharacterCode,
  ScriptBodyV1,
} from "./types";

export interface EditionScriptHandoffV1 {
  contractVersion: "EditionScriptHandoffV1";
  generatedAt: string;                          // ISO-8601 UTC (excluido de handoffSha256)
  handoffSha256: string;                        // SHA-256 canónico del snapshot completo
  edition: {
    editionId: string;
    editionCode: string;
    title: string;
    editionType: "daily_regular" | "festive_special" | "extraordinary_special";
    broadcastDate: string;                      // YYYY-MM-DD
    targetPublishAt: string;                    // ISO-8601 UTC
    targetDurationSec: number;                  // 900 en daily_regular
    totalRundownDurationSec: number;            // === 900 en daily_regular
  };
  approvals: {
    proposalApprovalId: string | null;
    proposalApprovedAt: string | null;
    proposalApprovedByAdminId: string | null;   // editorial_approvals.decided_by (H-02)
    rundownApprovalId: string;
    rundownApprovedAt: string;
    rundownApprovedByAdminId: string;           // editorial_approvals.decided_by (H-02)
    scriptApprovalId: string;
    scriptApprovedAt: string;
    scriptApprovedByAdminId: string;            // editorial_approvals.decided_by (H-02)
  };
  script: {
    scriptVersionId: string;                    // FK -> capsule_versions.script_version_id
    versionNumber: number;
    contentSha256: string;                      // === editorial_approvals.target_sha256
    rundownFingerprintSha256: string;
    editorialStateFingerprintSha256: string;
  };
  segments: Array<{
    rundownSegmentId: string;                   // 1:1 -> capsules.rundown_segment_id
    position: number;                           // 1..N
    slotRole: "opening" | "section" | "closing";
    sectionKey: CanonicalCharacterSectionKey;
    coverageSectionKey: RundownSectionKey | null;
    coverageMode: "news" | "context" | "follow_up" | "public_service" | "institutional";
    timing: {
      startSec: number;
      endSec: number;
      targetDurationSec: number;
      estimatedSpeechDurationSec: number;
      visualBufferSec: number;
    };
    character: {
      characterId: string;
      characterCode: OfficialCharacterCode;
      characterVersionId: string;
      characterVersionNumber: number;
      characterSpecSha256: string;
      doc06CompleteVerified: true;
      visualRefAssetId: string;
      model3dAssetId: string | null;
      voiceReferenceAssetId: string | null;     // muestra maestra US-017 (insumo TTS, NO voice_asset_id final)
      voiceProfileSpec: VoiceProfileSpec;       // contrato tipado de src/lib/providers/voice.ts
      cameoCharacterVersionId: string | null;
    };
    scenery: {
      sceneryItemId: string | null;
      sceneryCode: string | null;
      sceneryVersionId: string | null;
      sceneryVersionNumber: number | null;
      scenerySpecSha256: string | null;
      sceneryApprovalId: string | null;
      sceneVisualMediaAssetId: string | null;   // media_assets.id apto para capsule_versions.scene_asset_id
      sceneryModel3dAssetId: string | null;
      sceneryAdditionalRefAssetIds: string[];
      storageIsProductive: boolean;             // false mientras ADR Object Storage siga pendiente
    };
    editorialLineage: {
      newsItemId: string | null;
      dossierId: string | null;
      dossierCode: string | null;
      dossierVersionId: string | null;
      dossierVersionNumber: number | null;
      dossierVersionSha256: string | null;
      verificationReportId: string | null;
      verificationStatus: "verificado" | "con_inconsistencias" | "verificacion_insuficiente" | "pendiente" | null;
      coverageProposalId: string | null;
      isTragic: boolean;
    };
    scriptSegment: {
      headline: string;
      toneDirective: "serious_sober" | "informative" | "analytical" | "warm_local" | "dynamic";
      forbiddenHumor: boolean;
      blocks: ScriptBodyV1["segments"][number]["blocks"];
      sources: ScriptBodyV1["segments"][number]["sources"]; // incluye excerpt obligatorio (F-01)
      evidences: ScriptBodyV1["segments"][number]["evidences"];
      productionNotes: ScriptBodyV1["segments"][number]["productionNotes"];
    };
    segmentSha256: string;
    idempotencyKey: string;
  }>;
}
```

---

## 8. Criterios de aceptación estrictos de cierre de US-020 (Sección J, F-06)

Para cerrar **US-020** (cuando se autorice su implementación), se exige **exclusivamente** el alcance de US-020:
1. `RF-20-01` a `RF-20-14` implementados conservando **47 tablas** en US-020 (`0` tablas nuevas).
2. Las 4 RPCs definitivas de `rundown_segments` (`US-020-SQL-CHANGE-PROPOSAL.md` Secciones 3.1–3.4) + `REVOKE INSERT/UPDATE/DELETE` directo + `editions.target_duration_sec` protegido tras aprobar escaleta (Sección 5.2) + `get_edition_handoff_consistent_snapshot` (Sección 8.1) + `create_next_script_version` (Sección 8.2).
3. `ScriptBodyV1` (incluyendo `sources[].excerpt` F-01) y `EditionScriptHandoffV1` tipados y validados con hashes en `src/lib/crypto/hash.ts`.
4. **150 casos de aceptación de US-020** + la **porción contractual US-020 de `HAND-20-11`** en verde (`US-020-ACCEPTANCE-TESTS.md`), incluyendo `HAND-20-18` (validación multicapa de `sources[].excerpt`), `HAND-20-22` (consistencia MVCC multi-eje en PG 17 `READ COMMITTED`), los 21 escenarios de concurrencia (`CONC-20-01`..`21`), `SEC-20-05A`/`05B`, `SEC-20-13`/`14`, `REORD-20-09`/`10` y regresión 100 % verde (`phase_a_ring1`, `phase_b_ring2`, `us006`, `us007`, `phase3_b1`, `us018`, `rls-audit.test.ts`, `npm run check`, `npm test`, `npm run build`).
5. **Explícitamente excluidos del cierre de US-020 (diferidos a US-021 / US-022+):** `HAND-20-15`, `HAND-20-16`, `HAND-20-17`, `HAND-20-19`, `HAND-20-20`, `HAND-20-21`, `HAND-20-23`, la porción de persistencia/reintentos de `HAND-20-11`, las tablas `edition_handoff_snapshots` / `edition_handoff_snapshot_invalidations`, `editions.active_handoff_snapshot_id`, el fencing/lease de `production_jobs`, `persist_edition_handoff_snapshot()`, `invalidate_active_edition_handoff_snapshot()` y los triggers de promoción en `capsule_versions`/`deliverable_versions`/`publications`.

---

## 9. Registro de decisiones arquitectónicas pendientes de aprobación humana

| ID | Decisión pendiente | Recomendación consolidada | Estado |
|---|---|---|---|
| **PEND-20-01** | Política de concurrencia de `rundown_segments` (AG-03-01, F-07, H-15): aprobar Alternativa A (4 RPCs definitivas + `REVOKE INSERT/UPDATE/DELETE` directo + ajuste de 3 fixtures SQL históricos). | **Alternativa A implementada en 0020 y verificada localmente.** | Aprobada por el propietario (2026-12-17); implementación verificada. |
| **PEND-20-02** | Arquitectura de persistencia, invalidación, fencing/lease y 6 puntos de control del handoff en **US-021 / US-022+** (AG-03-03, H-16..H-19, Bloques D–E): `edition_handoff_snapshots`, `UNIQUE NULLS NOT DISTINCT`, FK compuesta, invalidaciones, fencing/lease y puntos de control. | Diseño aprobado para esta frontera: H-16/H-17/H-19 cerrados en diseño y requisito de entrada de US-021; H-18 cerrado en US-020 con evidencia `HAND-20-18b` (PR #44). Implementación futura sigue pendiente. | Clasificación aprobada por el propietario (2026-12-17); implementación diferida a US-021/US-022+. |
| **PEND-20-03** | Alcance de `0020` y verificación de consumidores externos fuera del repositorio antes de cualquier cambio remoto (H-08). | `0020` implementada en el alcance US-020; revisar los consumidores externos sigue siendo requisito operativo previo a cualquier cambio remoto. | Aprobada por el propietario (2026-12-17); implementación verificada. Revisión externa pendiente y obligatoria antes de cambios remotos. |
| **PEND-20-04** | ADR de Object Storage productivo (Opción B local vigente desde Fase 3 Bloque 1). | Mantener `storageIsProductive = false` hasta ADR aprobado. | Pendiente de producto |
| **PEND-20-05** | Autorización formal para iniciar implementación de US-020. | La implementación original no tuvo autorización formal previa. El propietario ratificó US-020 a posteriori el 2026-12-17. La condición de comparar el esquema remoto contra el repositorio después de 0021 se declaró **cumplida el 2026-12-17**, según `docs/governance/ETAPA-1-DICTAMEN.md` v3 §2 (verificación posterior a 0022). | Ratificada con condición; condición cumplida el 2026-12-17. |
