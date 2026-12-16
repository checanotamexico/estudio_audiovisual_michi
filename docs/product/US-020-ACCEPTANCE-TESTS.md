# Plan y Matriz Maestra de Pruebas de Aceptación — US-020: Guiones y Rundown Editorial (v7.2 — AG-020-REG)

**Versión documental:** v7.2 (Regularización AG-020-REG, base v7.1)<br>
**Fecha:** 2026-12-16<br>
**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Historia:** US-020 — Guiones y rundown editorial  
**Ruta en repositorio:** `docs/product/US-020-ACCEPTANCE-TESTS.md`  
**Base de diseño original:** `be34c59e44ea69317723413f867e4ccb512ccd57` · **Integración núcleo (PR #36):** `9e972d55f86124e49a396b5929873d7c0a3898ab`  
**Documentos hermanos sincronizados:**  
- `docs/product/US-020-SPECIFICATION.md` (v7.2 — Regularización AG-020-REG)
- `docs/architecture/US-020-SQL-CHANGE-PROPOSAL.md` (v7.2 — `0020` implementada; Sección 9 diferida a US-021/US-022+)
**Estado:** **US-020 implementada y validada para su alcance de cierre.** Auditoría independiente: **AG-020-AUD (Codex)**; regularización de pruebas y documentación: **AG-020-REG**. H-16/H-17/H-19 están cerrados en diseño y diferidos como requisito de entrada a US-021/US-022+; H-18 está cerrado con reserva por la persistencia futura.

### Historial de cambios documentales

| Versión | Ticket | Fecha | Resumen de cambios |
|---|---|---|---|
| v1.0 | AG-020-01 | 2026-12-14 | Diseño inicial (102 IDs únicos en 16 dominios). |
| v2.0 | AG-020-02 | 2026-12-14 | Corrección conteo base (H-05) y +39 casos (H-01..H-12, 4.1..4.6) → 141 IDs únicos. |
| v3.0 | AG-020-03 | 2026-12-14 | División `SEC-20-05A`/`05B`, +5 casos concurrencia rundown, `SEC-20-14` y `HAND-20-15` → 149 IDs únicos. |
| v4.0 | AG-020-04 | 2026-12-14 | Refuerzo F-01 (`SRC-20-04`/`07`) y F-05 (`CONC-20-14`), reclasificación F-06 y +3 casos (`REORD-20-10`, `HAND-20-16`/`17`) → 152 IDs únicos. |
| v5.0 | AG-020-05 | 2026-12-14 | Conciliación H-13/H-14/H-15: modelo `BYPASSRLS`/ACL/RLS en `SEC-20-04`/`05A`/`05B` y `HAND-20-17`, referencias exactas de sección. Conserva 152 IDs únicos. |
| v6.0 | AG-020-06 | 2026-12-14 | Integridad del handoff H-16 a H-19: +4 casos nuevos (`HAND-20-18` cierre US-020; `HAND-20-19`..`21` diferidos US-021/US-022+) → 156 IDs únicos. |
| v7.0 | AG-020-07 | 2026-12-15 | Cierre documental Bloques A–F: `SEC-20-13/14/05B`, `REORD-20-06/09/10`, `+HAND-20-22` MVCC PG 17, `UNIQUE NULLS NOT DISTINCT`, `+HAND-20-23` fencing/lease, partición 1:1 → **158 IDs únicos**. |
| **v7.1** | **US-020 Cierre** | **2026-12-15** | **Validación técnica ejecutada:** suites Vitest + SQL PG 17 + concurrencia 2 sesiones (`us020_concurrency_2session.mjs`) + pruebas de UI helpers y borrador determinista en verde. |
| **v7.2** | **AG-020-REG** | **2026-12-16** | Auditoría AG-020-AUD (Codex), negativos para las 8 RPC, separación de HAND-20-18, runner SQL formal, CI sin filtro de rutas y matriz verificable de 158 IDs. |

---

## 1. Evolución del inventario, clasificación de propiedad (F-06) y método reproducible

- **Total AG-020-06 preservado intacto:** `156` identificadores únicos (0 bajas, 0 renumeraciones).
- **Altas justificadas en AG-020-07 (`+2` casos nuevos para Bloques C y E):**
  - **`HAND-20-22`** *(propiedad **`US-020 (cierre)`** — Bloque C)*: prueba real en 2 sesiones PostgreSQL 17 `READ COMMITTED` verificando que el CTE único `STABLE` de `get_edition_handoff_consistent_snapshot()` jamás produce lecturas mezcladas (*torn reads*) entre versiones de guion, aprobaciones, personajes DOC-06, fuentes/expedientes y escaleta.
  - **`HAND-20-23`** *(propiedad `US-021 / US-022+`, diferida — Bloque E)*: prueba real en 2 sesiones de **ambas secuencias de adquisición de locks** (`Invalidación → Promoción` y `Promoción → Invalidación`) comprobando 0 deadlocks `40P01`, rechazo `42501 STALE_FENCING_TOKEN` para workers obsoletos o con lease expirado, acuse `invalidation_acknowledged_at` y bloqueo determinista de persistencia/promoción en BD aunque el procesamiento externo ya se hubiera iniciado.
- **Desglose normativo de propiedad (`158` identificadores únicos totales):**
  - **Criterio obligatorio de cierre de `US-020`:** **`150`** casos (`DUR`: 7, `POS`: 5, `CAT01`: 5, `CAST`: 6, `MAT`: 8, `TRAG`: 6, `VER`: 10, `SEP`: 8, `SRC`: 8, `VERN`: 8, `HASH`: 8, `APP`: 10, `CONC`: 21, `SEC`: 15, `REORD`: 10, `HAND`: 15 [`01`..`10`, `12`..`14`, `18`, `22`]).
  - **Contrato Cross-Story `US-020 ↔ US-021`:** **`1`** caso (`HAND-20-11`: US-020 cierra determinismo/serialización; persistencia/reintentos pertenecen a US-021).
  - **Diferidos exclusivamente a `US-021` / `US-022+` (NO bloquean cierre de `US-020`):** **`7`** casos (`HAND-20-15`, `HAND-20-16`, `HAND-20-17`, `HAND-20-19`, `HAND-20-20`, `HAND-20-21`, `HAND-20-23`).
- **Método de conteo reproducible (PowerShell / Regex sobre columna 1 de tablas de la Sección 3):**
  ```powershell
  $matches = [regex]::Matches((Get-Content -Raw 'US-020-ACCEPTANCE-TESTS.md'), '(?m)^\|\s*`([A-Z0-9]+-20-\d{2}[A-Z]?)`\s*\|')
  ```

---

## 2. Resumen de inventario por dominio (16 dominios = 158 casos únicos)

| # | Dominio | Prefijo | AG-020-06 | Delta AG-020-07 | Total final | Cierre US-020 | Cross-Story / US-021+ | Rango exacto |
|---|---|---|---|---|---|---|---|---|
| 1 | Duración exacta de 900 s | `DUR-20` | 7 | 0 | **7** | 7 | 0 | `DUR-20-01`..`07` |
| 2 | Posiciones consecutivas y tiempos acumulados | `POS-20` | 5 | 0 | **5** | 5 | 0 | `POS-20-01`..`05` |
| 3 | Apertura y cierre exclusivos de `CAT-01` | `CAT01-20` | 5 | 0 | **5** | 5 | 0 | `CAT01-20-01`..`05` |
| 4 | Ocho personajes oficiales + DOC-06 4/4 | `CAST-20` | 6 | 0 | **6** | 6 | 0 | `CAST-20-01`..`06` |
| 5 | Compatibilidad, US-013, `coverage_section_key` y overrides | `MAT-20` | 8 | 0 | **8** | 8 | 0 | `MAT-20-01`..`08` |
| 6 | Noticias trágicas (`is_tragic`, sin humor, sin cameo) | `TRAG-20` | 6 | 0 | **6** | 6 | 0 | `TRAG-20-01`..`06` |
| 7 | Elegibilidad editorial y revalidación H-04 en 4 momentos | `VER-20` | 10 | 0 | **10** | 10 | 0 | `VER-20-01`..`10` |
| 8 | Separación `fact`/`statement`/`context`/`opinion` | `SEP-20` | 8 | 0 | **8** | 8 | 0 | `SEP-20-01`..`08` |
| 9 | Fuentes (`excerpt` F-01/H-18), afirmaciones y evidencias (H-10) | `SRC-20` | 8 | 0 | **8** | 8 | 0 | `SRC-20-01`..`08` |
| 10 | Versionado inmutable y creación concurrente `vN+1` | `VERN-20` | 8 | 0 | **8** | 8 | 0 | `VERN-20-01`..`08` |
| 11 | Hashes neutrales (H-12) y doble fingerprint (4.4) | `HASH-20` | 8 | 0 | **8** | 8 | 0 | `HASH-20-01`..`08` |
| 12 | Aprobaciones y revocaciones vía US-008 | `APP-20` | 10 | 0 | **10** | 10 | 0 | `APP-20-01`..`10` |
| 13 | Concurrencia 2 sesiones `READ COMMITTED` y F-05 (`CONC-20-14`) | `CONC-20` | 21 | 0 | **21** | 21 | 0 | `CONC-20-01`..`21` |
| 14 | Seguridad: ACL (`05A`/`13`/`14`), triggers (`05B`), RLS y US-008 | `SEC-20` | 15 | 0 | **15** | 15 | 0 | `SEC-20-01`..`04`, `05A`, `05B`, `06`..`14` |
| 15 | Reordenamiento seguro (H-11) y contratos exactos de 4 RPCs (F-07 / Bloque B) | `REORD-20` | 10 | 0 | **10** | 10 | 0 | `REORD-20-01`..`10` |
| 16 | Handoff `EditionScriptHandoffV1` (US-020 + MVCC Bloque C) + contratos US-021/US-022+ (Bloques D y E) | `HAND-20` | 21 | +2 | **23** | 15 | 1 Cross + 7 US-021+ | `HAND-20-01`..`23` |
| — | **TOTAL VERIFICABLE** | **16 prefijos** | **156** | **+2** | **158** | **150** | **8 (1+7)** | **0 duplicados / 0 huecos** |

---

## 3. Catálogo detallado de los 158 casos de prueba

*(Los dominios 3.1 a 3.15 — 135 casos — son íntegramente criterio de cierre de **US-020**. En el dominio 3.16 se indica explícitamente por fila la historia propietaria según F-06.)*

### 3.1 Dominio 1 — Duración exacta de 900 segundos (`DUR-20`: 7 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `DUR-20-01` | Positivo | Unit / API | Edición `daily_regular` en `in_preparation`. | Guardar escaleta borrador parcial (`420 s`). | **200 OK**; `totalDurationSec = 420`, `deltaSec = -480`, `isApprovalReady = false`. |
| `DUR-20-02` | Límite negativo (`899 s`) | Unit / API / SQL | `daily_regular` con 8/8 DOC-06, `CAT-01` en `1` y `N`, suma = **`899 s`**. | Aprobar `edition_rundown`. | **Rechazo (`422` / `23514`)** (`899 != 900`). |
| `DUR-20-03` | Límite positivo (`900 s`) | Unit / API / SQL | `daily_regular` con 8/8 DOC-06, `CAT-01` en `1` y `N`, suma = **`900 s`**. | Aprobar `edition_rundown`. | **200 OK / PASS**; `rundown_gate = 'approved'`, `rundown_approval_id` poblado. |
| `DUR-20-04` | Límite negativo (`901 s`) | Unit / API / SQL | `daily_regular` con 8/8 DOC-06, `CAT-01` en `1` y `N`, suma = **`901 s`**. | Aprobar `edition_rundown`. | **Rechazo (`422` / `23514`)** (`+1 s`). |
| `DUR-20-05` | Negativo | Unit / API | Segmento de `90 s`. | Texto con locución estimada de `98 s`. | **Rechazo `422 SPEECH_EXCEEDS_SEGMENT_DURATION`**. |
| `DUR-20-06` | Advertencia | Unit / API | Segmento de `100 s`. | Locución estimada `40 s` (`visualBufferSec = 60`, > 45 %) y `visualCues = []`. | Guardado con warning `EXCESSIVE_VISUAL_BUFFER_WITHOUT_CUES`. |
| `DUR-20-07` | Positivo | Unit / SQL | `festive_special` con `proposal_gate = 'approved'` y `target_duration_sec = 600`. | Aprobar `edition_rundown` de `600 s` con subconjunto aprobado. | **PASS**. |

### 3.2 Dominio 2 — Posiciones consecutivas y tiempos acumulados (`POS-20`: 5 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `POS-20-01` | Positivo | Unit | 10 segmentos `1..10` sumando `900 s`. | `computeCumulativeTimeline(segments)`. | `startSec[1] = 0`, `endSec[10] = 900`, `hasGaps = false`, `hasOverlaps = false`. |
| `POS-20-02` | Negativo | Unit / SQL | Posiciones `[1, 2, 4, 5]` (hueco en `3`). | Aprobar `edition_rundown`. | **Rechazo (`422` / `23514`)**. |
| `POS-20-03` | Negativo | SQL | `p_position = 0` o `-1`. | `create_edition_rundown_segment(...)`. | **Rechazo `23514`**. |
| `POS-20-04` | Negativo | SQL | Existe segmento en `(edition_id, 2)`. | `create_edition_rundown_segment(..., p_position = 2)`. | **Rechazo `23505`**. |
| `POS-20-05` | Negativo | Unit / API | Cliente envía `startSec`/`endSec` alterados. | `POST /api/admin/editions/[code]/scripts`. | **Rechazo `422 TIMING_MISMATCH`**. |

### 3.3 Dominio 3 — Apertura y cierre exclusivos de `CAT-01` (`CAT01-20`: 5 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `CAT01-20-01` | Negativo | SQL | Edición en preparación. | `create_edition_rundown_segment` `opening` con `CAT-02`. | **Rechazo `23514`**. |
| `CAT01-20-02` | Negativo | SQL | Edición en preparación. | `create_edition_rundown_segment` `closing` con `CAT-03`. | **Rechazo `23514`**. |
| `CAT01-20-03` | Negativo | Unit / SQL | `opening` (`CAT-01`) en `position = 2`. | Aprobar `edition_rundown` o reordenar. | **Rechazo (`422` / `23514`)**. |
| `CAT01-20-04` | Negativo | Unit / SQL | `closing` (`CAT-01`) en `position = 9` de `10`. | Aprobar `edition_rundown` o reordenar. | **Rechazo (`422` / `23514`)**. |
| `CAT01-20-05` | Negativo | SQL | Ya existe `opening` (o `closing`). | Crear segundo `opening` (o `closing`). | **Rechazo `23505`**. |

### 3.4 Dominio 4 — Ocho personajes oficiales y DOC-06 (`CAST-20`: 6 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `CAST-20-01` | Negativo | Unit / SQL | `daily_regular` de 900 s sin `CAT-08`. | Aprobar `edition_rundown`. | **Rechazo (`422` / `23514`)** listando `['CAT-08']`. |
| `CAST-20-02` | Negativo | SQL | `CAT-08` solo como cameo. | Aprobar `edition_rundown` en `daily_regular`. | **Rechazo `23514`**. |
| `CAST-20-03` | Negativo | SQL | `CAT-05` con 3/4 DOC-06 vigentes. | `create_edition_rundown_segment` con `CAT-05`. | **Rechazo `23514`**. |
| `CAST-20-04` | Negativo | API / SQL | Escaleta y guion aprobados; luego se revoca 1 área DOC-06 de `CAT-06`. | `GET /api/admin/editions/[code]/handoff`. | **409 `CHARACTER_DOC06_INCOMPLETE`**. |
| `CAST-20-05` | Negativo | SQL | `festive_special` con `['CAT-01','CAT-05']`. | Crear segmento con `CAT-08`. | **Rechazo `23514`**. |
| `CAST-20-06` | Positivo | Unit / API / SQL | `daily_regular` con 8/8 DOC-06 vigentes, 900 s, `CAT-01` en `1` y `N`. | Aprobar `edition_rundown`. | **PASS**. |

### 3.5 Dominio 5 — Compatibilidad, US-013, `coverage_section_key` y overrides (`MAT-20`: 8 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `MAT-20-01` | Positivo | Unit | Noticia `queretaro`. | Asignar `CAT-05`. | **PASS** sin advertencia. |
| `MAT-20-02` | Negativo | Unit / API | Noticia `internacional` asignada a `CAT-05` con `assignmentOverrideReason = null`. | Guardar segmento/guion. | **422 `OVERRIDE_REASON_REQUIRED`**. |
| `MAT-20-03` | Positivo | Unit / API / SQL | Noticia US-013 `economia` asignada a `CAT-03` (`analisis_politico`). | Persistir vía RPC y construir `ScriptBodyV1`. | `section_key = 'analisis_politico'`, `coverage_section_key = 'economia'`. |
| `MAT-20-04` | Positivo (US-013) | API | Propuesta US-013 aprobada (`context`) en `economia`. | Crear segmento `context` con `coverageProposalId`. | **200 OK**. |
| `MAT-20-05` | Negativo (US-013) | Unit / API | Propuesta US-013 no aprobada o relleno sin fuente. | Someter guion. | **422 `UNAPPROVED_COVERAGE_ALTERNATIVE` / `UNSOURCED_FACTUAL_CLAIM`**. |
| `MAT-20-06` | Positivo (US-013) | Unit / API | Redistribución US-013 aprobada (+45 s `nacional`, +45 s `queretaro`). | Aplicar redistribución. | Suma exacta = **900 s**. |
| `MAT-20-07` | Positivo / Límite (H-09) | API / SQL | Segmento `context` sin `news_item_id` + registro histórico `coverage_section_key IS NULL`. | Crear segmento con `'economia'` (PASS) y `'invalida'` (`23514`); leer histórico `NULL`. | Persiste antes del guion; histórico `NULL` legible sin ruptura. |
| `MAT-20-08` | Positivo (4.6) | Unit / API | Noticia no trágica `internacional` asignada a `CAT-05` con `assignmentOverrideReason` no vacío. | Guardar y aprobar. | **PASS con advertencia informativa auditable**. |

### 3.6 Dominio 6 — Noticias trágicas (`TRAG-20`: 6 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `TRAG-20-01` | Negativo | Unit / SQL | `is_tragic = true`. | Asignar a `CAT-04` o `CAT-08`. | **Rechazo `23514`**. |
| `TRAG-20-02` | Negativo (R-06) | Unit / API / SQL | `is_tragic = true`, titular `CAT-01`. | Asignar cameo `CAT-08`. | **Rechazo (`422` / `23514`)**. |
| `TRAG-20-03` | Negativo | Unit / API | `isTragic = true`. | `toneDirective = 'dynamic'` o `forbiddenHumor = false`. | **422 `INVALID_TRAGIC_TONE_DIRECTIVE`**. |
| `TRAG-20-04` | Negativo | Unit / API | `isTragic = true`. | Bloque `opinion`. | **422 `OPINION_FORBIDDEN_IN_TRAGIC_SEGMENT`**. |
| `TRAG-20-05` | Positivo | Unit / API / SQL | `is_tragic = true` verificada. | `CAT-01`, `cameo = NULL`, `serious_sober`, `forbiddenHumor = true`, `fact` + `statement`. | **PASS**. |
| `TRAG-20-06` | Negativo | Unit / API | `is_tragic = true` en BD; cliente envía `false`. | Enviar `ScriptBodyV1`. | **422 `TRAGIC_FLAG_MISMATCH`**. |

### 3.7 Dominio 7 — Elegibilidad editorial y revalidación en 4 momentos (`VER-20`: 10 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `VER-20-01` | Negativo (R-06) | API / SQL | Noticia con `selection_gate <> 'approved'` o `'discarded'`. | `create_edition_rundown_segment`. | **Rechazo (`422` / `23514`)**. |
| `VER-20-02` | Negativo | API | Expediente `'archived'`. | Seleccionarlo. | **422 `ARCHIVED_DOSSIER_NOT_ELIGIBLE`**. |
| `VER-20-03` | Negativo | Unit / API | `verification_status` `'verificacion_insuficiente'` o `'pendiente'`. | Bloque `fact`. | **422 `UNVERIFIED_NEWS_CANNOT_BE_FACT`**. |
| `VER-20-04` | Negativo | Unit / API | Claim `'contradicted'` o `'unconfirmed'`. | Bloque `fact`. | **422 `UNSUPPORTED_CLAIM_IN_FACT_BLOCK`**. |
| `VER-20-05` | Negativo | API | `editorial_update_proposals` crítica/alta en `'propuesta'`. | Aprobar `script_version` o handoff. | **409 `PENDING_CRITICAL_UPDATE_PROPOSAL`**. |
| `VER-20-06` | Negativo | API | Guion apunta a dossier `v1`, expediente está en `v2`. | Aprobar `script_version` o handoff. | **409 `STALE_DOSSIER_VERSION`**. |
| `VER-20-07` | Negativo (H-04 mom. 1) | API / SQL | Noticia elegible al insertarse; luego se revoca `news_selection` o pasa a `'discarded'`. | Aprobar `edition_rundown`. | **Rechazo (`409` / `23514`)**. |
| `VER-20-08` | Negativo (H-04 mom. 2) | API / SQL | Escaleta aprobada; luego noticia pasa a `is_tragic = true` en `CAT-04` o se revoca selección. | Aprobar `script_version`. | **Rechazo (`409` / `23514`)**. |
| `VER-20-09` | Negativo (H-04) | API | Evidencia de `fact` cambia a `'contradicts'` o se abre `editorial_corrections`. | Aprobar `script_version` o handoff. | **409 `EVIDENCE_INVALIDATED_OR_CORRECTION_OPEN`**. |
| `VER-20-10` | Positivo (H-04) | API / SQL | Tras `VER-20-08`: revocar `edition_rundown`, sustituir segmento, re-aprobar escaleta y crear/aprobar `v2`. | Solicitar handoff. | **200 OK** sobre `v2` saneada. |

### 3.8 Dominio 8 — Separación de `fact`, `statement`, `context` y `opinion` (`SEP-20`: 8 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `SEP-20-01` | Positivo | Unit | `fact` (claim+source+evidence `supports`), `statement`, `context`, `opinion`. | Validar `ScriptBodyV1`. | **PASS**. |
| `SEP-20-02` | Negativo | Unit | `statement` sin `attribution`. | Validar bloque. | **422 `MISSING_STATEMENT_ATTRIBUTION`**. |
| `SEP-20-03` | Negativo | Unit | `opinion` sin `attribution`. | Validar bloque. | **422 `MISSING_OPINION_ATTRIBUTION`**. |
| `SEP-20-04` | Negativo | Unit | `fact` sin `claimIds` o `sourceIds`. | Validar bloque. | **422 `FACT_REQUIRES_CLAIM_SOURCE_AND_EVIDENCE`**. |
| `SEP-20-05` | Negativo | Unit | `opinion`/`context` con `sourceIds = []` y datos/fechas recientes. | `detectUnsourcedFactualClaims()`. | **422 `UNSOURCED_FACTUAL_CLAIM`**. |
| `SEP-20-06` | Positivo | Unit | `opening` (`institutional`) con `transition` sin cifras. | Validar segmento. | **PASS**. |
| `SEP-20-07` | Negativo (H-10) | Unit / API | Bloque sin `blockKind` o valor inválido. | Validar con Zod estricto. | **422 `VALIDATION_ERROR`**; nunca asigna `'fact'` por defecto. |
| `SEP-20-08` | Positivo / Negativo (H-10) | Unit / API | Claim `pending_verification`. | Como `fact` → `422`; como `statement` sin `verificationCaveat` → `422`; con `attribution` + `verificationCaveat` → **PASS**. | Distinción inequívoca. |

### 3.9 Dominio 9 — Fuentes (`excerpt` F-01), afirmaciones y evidencias (`SRC-20`: 8 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `SRC-20-01` | Negativo | API | `sourceIds: ["uuid-inexistente"]`. | Guardar `ScriptBodyV1`. | **422 `UNKNOWN_SOURCE_REFERENCE`**. |
| `SRC-20-02` | Negativo | API | `sourceId` de `dossier_B` en segmento de `dossier_A`. | Guardar `ScriptBodyV1`. | **422 `CROSS_DOSSIER_SOURCE_MISMATCH`**. |
| `SRC-20-03` | Negativo | API | `claimId` o `evidenceId` inexistente o de otro expediente. | Guardar `ScriptBodyV1`. | **422 `CROSS_DOSSIER_CLAIM_OR_EVIDENCE_MISMATCH`**. |
| `SRC-20-04` | Negativo *(reforzado F-01)* | API | Cliente envía `segment.sources[].sourceUrl` **o `segment.sources[].excerpt`** alterado respecto a `editorial_dossier_sources` en BD (`0013:192`). | Guardar `ScriptBodyV1`. | **422 `SOURCE_EXCERPT_OR_URL_TAMPERED`** (impide falsificar citas textuales en `source_excerpt`). |
| `SRC-20-05` | Positivo | API | Generador determinista sobre 8 expedientes reales. | `generateDeterministicScriptDraft()` (`cost_usd = 0`). | Produce `ScriptBodyV1` válido hidratando `sources[].excerpt` y evidencias reales de BD. |
| `SRC-20-06` | Negativo (H-10) | Unit / API | `fact` con `evidenceIds = []` o evidencia con `review_status <> 'supports'`. | Validar `ScriptBodyV1`. | **422 `FACT_REQUIRES_SUPPORTED_EVIDENCE`**. |
| `SRC-20-07` | Positivo / Negativo *(reforzado F-01)* | Unit / API | Bloque `statement`: (1) `statementBasis = null` → `422`; (2) `evidence_ref` sin `evidenceIds` → `422`; (3) `evidence_ref` con evidencia `quote` (`supports`) → **PASS**; (4) `source_excerpt` con `sourceId` presente en `segment.sources[]` cuyo `excerpt` no vacío coincide con `editorial_dossier_sources.excerpt` en BD → **PASS**; (5) `source_excerpt` con `sources[].excerpt` vacío o no coincidente → `422`. | Validar ambos modos normativos de `statement`. | Coherencia exacta entre `RF-20-09`, `ScriptBodyV1` y `0013:192`. |
| `SRC-20-08` | Negativo (H-10) | API | Evidencia de `fact` con `source_id` ausente en `sourceIds` o `claim_id` desalineado con `claimIds`. | Validar `ScriptBodyV1`. | **422 `EVIDENCE_SOURCE_OR_CLAIM_MISMATCH`**. |

### 3.10 Dominio 10 — Versionado inmutable y creación concurrente (`VERN-20`: 8 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `VERN-20-01` | Positivo | API / SQL | Sin guiones previos. | `create_next_script_version(..., null)`. | `v1`, `awaiting_approval`, `approval_id = NULL`. |
| `VERN-20-02` | Positivo | API / SQL | Existe `v1`. | `create_next_script_version(..., v1.id)`. | `v2` en `awaiting_approval`; `v1` pasa a `'superseded'` inmutable. |
| `VERN-20-03` | Negativo | SQL | Existe `v1`. | `UPDATE script_versions SET script_body = ...`. | **42501**. |
| `VERN-20-04` | Negativo | SQL | Existe `v1`. | `DELETE FROM script_versions`. | **42501**. |
| `VERN-20-05` | Negativo | SQL | `v1_other` de `edition_B`. | `parent_version_id = v1_other.id` en `edition_A`. | **23514**. |
| `VERN-20-06` | Negativo (R-07) | API / SQL | `v1` (`superseded`) y `v2` (`awaiting_approval`). | Aprobar `v1`. | **409 / 23514 `SUPERSEDED_BY_NEW_VERSION`**. |
| `VERN-20-07` | Negativo (4.3) | API / SQL | Existen `v1` y `v2`; cliente envía `expectedParent = v1.id`. | `create_next_script_version()`. | **409 / 23514 `STALE_PARENT_SCRIPT_VERSION`**. |
| `VERN-20-08` | Negativo (4.3) | API / SQL | `v1` aprobada; se crea `v2`. | Verificar `v2` y handoff. | `v2.approval_id = NULL`; handoff `409`. |

### 3.11 Dominio 11 — Hashes deterministas, desacoplamiento y doble fingerprint (`HASH-20`: 8 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `HASH-20-01` | Positivo | Unit | Dos `ScriptBodyV1` iguales con orden de llaves distinto. | `computeCanonicalJsonSha256()`. | Hash 64 hex idéntico. |
| `HASH-20-02` | Positivo | Unit | Cambiar 1 carácter en `blocks[0].text` o `sources[0].excerpt`. | Recalcular hash. | `shaA !== shaB`. |
| `HASH-20-03` | Positivo | Unit | Permutar 2 segmentos o cambiar `target_duration_sec`. | Recalcular `rundownFingerprintSha256`. | Fingerprint cambia. |
| `HASH-20-04` | Positivo | Unit | Construir `EditionScriptHandoffV1` en dos `generatedAt` distintos. | Comparar `handoffSha256` y `segmentSha256`. | 100 % idénticos. |
| `HASH-20-05` | Negativo | SQL | `content_sha256 = 'not-a-sha'`. | `INSERT`. | **23514**. |
| `HASH-20-06` | Estructural (H-12) | Unit / Estático | `src/lib/scripts/*` y `src/lib/crypto/hash.ts`. | Auditar imports. | **0 imports** a `src/lib/storage/local-adapter.ts`. |
| `HASH-20-07` | Positivo (H-12) | Unit | UTF-8 con acentos/ñ/emojis y `undefined`. | `computeCanonicalJsonSha256()`. | Determinista; rechaza `NaN`/`Infinity`. |
| `HASH-20-08` | Positivo (4.4) | Unit / API | Cambia `is_tragic` o `current_version_sha256` sin cambiar `rundown_segments`. | Recalcular ambos fingerprints. | `rundownFingerprintSha256` igual; `editorialStateFingerprintSha256` cambia. |

### 3.12 Dominio 12 — Aprobaciones y revocaciones vía US-008 (`APP-20`: 10 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `APP-20-01` | Positivo | API / SQL | `daily_regular` válida. | Aprobar `edition_rundown` vía US-008. | `rundown_gate = 'approved'`, `audit_events`. |
| `APP-20-02` | Negativo | SQL | `rundown_gate = 'approved'`. | Invocar cualquiera de las 4 RPCs de `rundown_segments`. | **42501**. |
| `APP-20-03` | Positivo (R-01) | API / SQL | `rundown_gate = 'approved'`. | `revoke_editorial_approval(rundownApprovalId, rationale)`. | `rundown_gate = 'awaiting_approval'`, `rundown_approval_id = NULL`, escaleta desbloqueada. |
| `APP-20-04` | Positivo | API / SQL | Escaleta aprobada y `v1` consistente. | Aprobar `script_version` `v1`. | `approval_gate = 'approved'`, `lifecycle_status = 'approved'`. |
| `APP-20-05` | Negativo | API / SQL | `v1` existente. | Aprobar con versión o SHA-256 erróneos. | **409 / 23514**. |
| `APP-20-06` | Positivo (R-02) | API / SQL | `v1` aprobada. | `revoke_editorial_approval(scriptApprovalId, rationale)`. | `approval_gate = 'awaiting_approval'`, `approval_id = NULL`, **`lifecycle_status = 'awaiting_approval'`**. |
| `APP-20-07` | Negativo | API / SQL | `v1` aprobada; se crea `v2`. | Verificar `v2` e intentar handoff. | `v2` en `awaiting_approval`; handoff `409`. |
| `APP-20-08` | Negativo | API / SQL | `v1` rechazada. | Intentar aprobar `v1`. | **23514** (terminal). |
| `APP-20-09` | Positivo (R-01) | API / SQL | `festive_special` en `proposal_pending`. | Aprobar propuesta → `in_preparation`; revocar (sin `rundown_gate = 'approved'`) → `proposal_pending`. | Transiciones consistentes. |
| `APP-20-10` | Negativo (H-03) | API / SQL | `festive_special` con propuesta y rundown aprobados. | Revocar `edition_proposal` sin revocar `edition_rundown`. | **23514**. |

### 3.13 Dominio 13 — Concurrencia real en 2 sesiones `READ COMMITTED` (`CONC-20`: 21 casos — US-020)

| ID | Escenario concurrente (2 sesiones `READ COMMITTED`) | Secuencia exacta | Resultado obligatorio |
|---|---|---|---|
| `CONC-20-01` | Doble aprobación concurrente de `script_version` | `A` y `B` aprueban `sv.id`; `A` hace `COMMIT`. | `A` triunfa; `B` falla `23505`; **1** fila activa y **1** `audit_events`. |
| `CONC-20-02` | Aprobar vs rechazar en `script_version` | `A` aprueba; `B` rechaza. | `A` triunfa; `B` falla `23514`. |
| `CONC-20-03` | Aprobar `edition_rundown` vs `reorder_edition_rundown_segments` | `A` aprueba (`editions FOR UPDATE`); `B` reordena; `A` hace `COMMIT`. | `B` falla `42501`; 0 deadlocks. |
| `CONC-20-04` | Revocar `edition_rundown` vs aprobar `script_version` | `A` revoca (`editions FOR UPDATE`); `B` aprueba guion (`editions FOR SHARE`). | `B` falla `23514`; 0 deadlocks. |
| `CONC-20-05` | Revocación concurrente duplicada | `A` y `B` revocan mismo `approvalId`. | Solo 1 triunfa; la otra falla `23505`. |
| `CONC-20-06` | `edition_proposal`: aprobación simultánea por 2 admins | Admin `A` y `B` aprueban `edition_proposal`. | Solo `A` triunfa; `B` falla `23505`; **1** `audit_events`. |
| `CONC-20-07` | `edition_proposal`: aprobación vs rechazo | `A` aprueba; `B` rechaza. | `A` triunfa; `B` falla `23514`. |
| `CONC-20-08` | `edition_proposal`: aprobación vs revocación | `A` revoca propuesta vigente; `B` decide concurrentemente. | Serialización `editions FOR UPDATE`; 0 deadlocks. |
| `CONC-20-09` | `edition_proposal`: decisiones incompatibles + auditoría | `A` rechaza; `B` falla/rollback. | Transacción abortada escribe **0** `editorial_approvals` y **0** `audit_events`. |
| `CONC-20-10` | `revoke_editorial_approval` vs `record_editorial_decision` en `script_version` | `A` revoca (Paso 0 sin lock → Nivel 1→2→3); `B` decide. | 0 deadlocks `40P01`; serialización limpia. |
| `CONC-20-11` | Aprobación `edition_rundown` vs `create_edition_rundown_segment` | `A` aprueba; `B` inserta segmento vía RPC. | `B` espera `editions FOR UPDATE` y falla **`42501`**. |
| `CONC-20-12` | Aprobación `edition_rundown` vs `update_edition_rundown_segment` | `A` aprueba; `B` actualiza segmento vía RPC. | `B` falla **`42501`** sin deadlock. |
| `CONC-20-13` | Aprobación `edition_rundown` vs `delete_edition_rundown_segment` | `A` aprueba; `B` elimina segmento vía RPC. | `B` falla **`42501`** sin deadlock. |
| `CONC-20-14` | **Aprobación `edition_rundown` vs modificación de `editions.target_duration_sec` *(reforzado F-05)*** | **Orden 1:** `A` aprueba rundown de `900 s` (`editions FOR UPDATE`, sin `COMMIT`); `B` ejecuta `UPDATE editions SET target_duration_sec = 600`; `A` hace `COMMIT`.<br>**Orden 2 (edición especial):** `B` ejecuta `UPDATE editions SET target_duration_sec = 600` y hace `COMMIT`; `A` aprueba concurrentemente escaleta de `900 s`.<br>**Secuencial:** tras aprobar `900 s`, `UPDATE editions SET target_duration_sec = 600` (y también `daily_regular` con `target_duration_sec <> 900`). | **Orden 1:** `B` despierta tras `COMMIT` de `A`, trigger `guard_governable_approval_columns` ve `OLD.rundown_gate = 'approved'` vía EPQ y **falla `42501`** (`target_duration_sec` permanece `900`).<br>**Orden 2:** `A` lee `600 s`, `validate_edition_rundown_roster` detecta `900 != 600` y **falla `23514`** (`rundown_gate` permanece `'awaiting_approval'`).<br>**Secuencial:** rechazado `42501` hasta revocar `edition_rundown` vía US-008. Jamás queda aprobación incompatible. |
| `CONC-20-15` | `reorder_edition_rundown_segments` vs `update_edition_rundown_segment` | `A` reordena; `B` actualiza segmento vía RPC. | Serialización sobre `editions FOR UPDATE`; **0 deadlocks `40P01`**, sin pérdida de cambios. |
| `CONC-20-16` | Creación concurrente de `script_version vN+1` | `A` y `B` invocan `create_next_script_version(ed.id, v1.id, ...)`. | `A` crea `v2` y marca `v1` `'superseded'`; `B` falla **`23514` (`STALE_PARENT_SCRIPT_VERSION`)**. |
| `CONC-20-17` | `reorder_edition_rundown_segments` vs `delete_edition_rundown_segment` | `A` elimina `s3`; `B` reordena incluyendo `s3`. | `A` elimina; `B` despierta y falla **`23514`** con rollback total; 0 deadlocks. |
| `CONC-20-18` | Dos reordenamientos simultáneos (`reorder` vs `reorder`) | `A` aplica `orden_A`; `B` aplica `orden_B`. | Serialización `editions FOR UPDATE`; posiciones finales `1..N` válidas, 0 deadlocks. |
| `CONC-20-19` | Recuperación defensiva ante `40P01` / `55P03` | Simular aborto `40P01`/`55P03` en mutación de escaleta vs decisión de aprobación humana. | Rollback completo; `409 CONCURRENT_MODIFICATION_RETRY`; **jamás** reintento ciego en aprobaciones humanas. |
| `CONC-20-20` | Ausencia de cambios parciales e integridad de posiciones | Inspeccionar `rundown_segments` tras `CONC-20-11..13, 17, 19`. | 0 cambios parciales; 0 posiciones en rango temporal (`> N`); `UNIQUE` y `opening`/`closing` intactos. |
| `CONC-20-21` | Conservación de aprobaciones y `audit_events` 1:1 | Auditar `editions`, `editorial_approvals`, `audit_events` tras carreras. | Aprobaciones intactas; transacciones abortadas escriben **0** filas en `audit_events`. |

### 3.14 Dominio 14 — Seguridad: ACL, triggers, RLS, US-008 y rundown (`SEC-20`: 15 casos — US-020)

| ID | Tipo | Capa | Rol / Actor | Operación probada | Resultado exacto esperado |
|---|---|---|---|---|---|
| `SEC-20-01` | Negativo | SQL (Capas 1–2) | `anon` | Cualquier tabla y RPC de US-008/US-020. | **`42501` (`permission denied`)** por falta de privilegios/ACL. |
| `SEC-20-02` | Negativo | SQL (Capas 1, 3, 4) | `authenticated` sin `admin_profiles` | `SELECT` → **0 filas** (RLS `USING`); `UPDATE` columnas concedidas → **0 filas** (RLS `USING`); `INSERT` tablas concedidas → **`42501`** (RLS `WITH CHECK`); DML en tablas/columnas sin `GRANT` → **`42501`** (`permission denied`, Capa 1); RPCs → **`42501`** (`current_admin_profile_id()`, Capa 4). | Separación exacta sin mezclar capas. |
| `SEC-20-03` | Negativo | SQL (Capas 1, 3, 4) | `authenticated` con `is_active = false` | Mismas 5 categorías de `SEC-20-02`. | Separación idéntica a `SEC-20-02`. |
| `SEC-20-04` | Negativo (H-14) | SQL (Capa 2 ACL — RLS omitida por `BYPASSRLS`) | `service_role` (`BYPASSRLS`) | Invocar RPCs de US-008 y las 6 RPCs nuevas de US-020. | **`42501` (`permission denied for function`)** por falta de `GRANT EXECUTE` (Capa 2 ACL, independientemente de `BYPASSRLS`). |
| `SEC-20-05A` | Negativo (AG-03-02/H-14) | **SQL Capa 1 (ACL real sin grants temporales — RLS omitida por `BYPASSRLS`)** | `service_role` (`BYPASSRLS`) con JWT falsificado | `INSERT editorial_approvals`; `UPDATE editions (rundown_gate)`; `UPDATE script_versions (approval_gate)`. | **`42501` Y `SQLERRM ILIKE '%permission denied%'`** (bloqueo ACL Capa 1 sin depender de RLS y sin invocar trigger). |
| `SEC-20-05B` | Negativo *(AG-03-02/H-14/Bloque A)* | **SQL Capa 4 (Triggers independientes de RLS/BYPASSRLS e identidad real del principal)** | `service_role` (`BYPASSRLS`) inyectando GUCs `request.jwt.claim.role = 'authenticated'` y `request.jwt.claim.sub = <admin_user_id>` (y `request.jwt.claims`): B1 privilegios reales (`editions.status`, `audit_events`); B2 `BEGIN..ROLLBACK` con `GRANT` temporal revertido para alcanzar `guard_editorial_approval_insert` y `guard_governable_approval_columns` | Comprobar: (a) `is_active_admin() = false` y `current_admin_profile_id() IS NULL` porque `0012:19-66` verifica primero `session_user <> 'service_role'` y `current_setting('role', true) <> 'service_role'`; (b) `guard_audit_events_insert()` (`0012:89-112`) inspecciona `current_user = 'service_role'` y rechaza `actor_type = 'admin'`; (c) triggers rechazan suplantación sin confiar en claims JWT falsificables. | **`42501` Y `SQLERRM NOT ILIKE '%permission denied%'`** con mensaje exacto del trigger; 0 cambios persistidos y 0 `audit_events` falsificados *(documentando que para `authenticated` la frontera de firma JWT corresponde a PostgREST/Supabase Auth, `US-020-SQL-CHANGE-PROPOSAL.md` §6.1)*. |
| `SEC-20-06` | Negativo | API / SSR | Sin cookie o expirada | `/api/admin/editions/**` y `/admin/guiones`. | API **401/403** (`no-store`); página redirige a `/login`. |
| `SEC-20-07` | Auditoría estática | SQL / Vitest | `pg_policies` + `pg_proc` | 47/47 tablas RLS, **0 `FOR ALL`**, `SET search_path = pg_catalog, public` en `SECURITY DEFINER`. | **PASS**. |
| `SEC-20-08` | Negativo AUD-04 | SQL (`BEGIN..ROLLBACK`) | Harness `postgres` | Eliminar política RLS de `script_versions`. | Auditoría **DEBE fallar**. |
| `SEC-20-09` | Negativo AUD-04 | SQL (`BEGIN..ROLLBACK`) | Harness `postgres` | Otorgar `EXECUTE` de `reorder_edition_rundown_segments` a `service_role`. | Auditoría **DEBE fallar**. |
| `SEC-20-10` | Negativo AUD-04 | SQL (`BEGIN..ROLLBACK`) | Harness `postgres` | Deshabilitar RLS en `rundown_segments` o crear `FOR ALL`. | Auditoría **DEBE fallar**. |
| `SEC-20-11` | Positivo / Negativo | SQL (Capas 1 y 3) | `authenticated` admin activo | Operaciones permitidas + RPCs (**PASS**) vs `UPDATE (rundown_gate)` / `INSERT editorial_approvals` directos (**`42501`**). | Valida rol autorizado y barreras de columna. |
| `SEC-20-12` | Regresión (H-08) | SQL / API | Consumidores US-007, US-008, US-018 | Grants y flujos reales de `news_selection`, `deliverable_final`, `scenery_version`. | **100 % PASS**. |
| `SEC-20-13` | Negativo *(H-08 / Bloque A)* | SQL (Capa 2 ACL — privilegios efectivos, `PUBLIC` y herencia) | `PUBLIC`, `anon`, `service_role`, `authenticated` + `pg_auth_members` | Inspeccionar sobre las 6 nuevas RPCs de US-020: (1) `aclexplode(COALESCE(proacl, acldefault('f', proowner)))` verificando `0` entradas para `grantee = 0` (`PUBLIC`) y único grantee no propietario `authenticated` (`EXECUTE`); (2) `has_function_privilege` para `anon`, `service_role` (`false`) y `authenticated` (`true`); (3) `pg_auth_members` verificando que ni `anon` ni `service_role` heredan directa ni transitivamente de `authenticated`. | Privilegio efectivo `EXECUTE` **exclusivo** de `authenticated` (sin fugas vía `PUBLIC` ni herencia de roles; `US-020-SQL-CHANGE-PROPOSAL.md` §6.1). |
| `SEC-20-14` | Negativo / Positivo *(AG-03-01 / Bloque A)* | SQL (4 capas separadas por principal) | `PUBLIC`, `anon`, `service_role` (`BYPASSRLS`), `authenticated` (no-admin/inactivo vs admin activo) | Matriz explícita sobre `public.rundown_segments` y las 4 RPCs (`US-020-SQL-CHANGE-PROPOSAL.md` §6.2):<br>• **`PUBLIC`:** `0` entradas en `relacl`/`proacl`.<br>• **`anon`:** `SELECT`, DML directo y 4 RPCs → **`42501 permission denied`** (Capas 1–2 ACL + esquema).<br>• **`service_role` (`BYPASSRLS`):** `SELECT` → **PASS** (omite RLS por `BYPASSRLS` + `GRANT SELECT`); `INSERT`/`UPDATE`/`DELETE` directos → **`42501 permission denied`** (Capa 1 ACL); 4 RPCs → **`42501 permission denied for function`** (Capa 2 ACL).<br>• **`authenticated` no-admin/inactivo:** `SELECT` → **0 filas** (Capa 3 RLS `USING`); DML directo → **`42501 permission denied`** (Capa 1 ACL); 4 RPCs → **`42501`** por `current_admin_profile_id()` (Capa 4).<br>• **`authenticated` admin activo:** `SELECT` + 4 RPCs → **PASS**; DML directo → **`42501 permission denied`** (Capa 1 ACL). | Separación inequívoca de permisos y resultados por principal y por capa sin confundir RLS con ACL ni `BYPASSRLS`. |

### 3.15 Dominio 15 — Reordenamiento seguro y contratos de las 4 RPCs (`REORD-20`: 10 casos — US-020)

| ID | Tipo | Capa | Precondición | Entrada / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `REORD-20-01` | Positivo | API / SQL | 5 segmentos `[s1..s5]`. | `reorder_edition_rundown_segments(ed.id, [s1, s4, s2, s3, s5])`. | **PASS**; posiciones `[1..5]`; `audit_events`. |
| `REORD-20-02` | Negativo | API / SQL | Mismos 5 segmentos. | Mover `opening` a pos 2 o `closing` a pos 4. | **23514** y rollback. |
| `REORD-20-03` | Negativo | API / SQL | 5 segmentos. | Arreglo incompleto, duplicado o ajeno. | **23514** y rollback. |
| `REORD-20-04` | Negativo | API / SQL | `rundown_gate = 'approved'`. | `reorder_edition_rundown_segments`. | **42501**. |
| `REORD-20-05` | Negativo | API / SQL | `authenticated` inactivo o `service_role`. | `reorder_edition_rundown_segments`. | **42501**. |
| `REORD-20-06` | Positivo *(Bloque B)* | API / Unit | `v1` emitida con `v1.script_body.rundownFingerprintSha256 = H1` y `editorialStateFingerprintSha256 = E1`; tras revocar escaleta se reordenan segmentos sin alterar expedientes/DOC-06/escenarios. | Consultar `v1` y recomputar ambos fingerprints en servidor (`H2`, `E2`). | Compara explícitamente `H1 = v1.script_body.rundownFingerprintSha256` contra `H2 = currentRundownFingerprintSha256`: **`H2 !== H1`** marca `v1` obsoleta (`requiresNewScriptVersion = true`), mientras **`E2 === E1`** confirma que `editorialStateFingerprintSha256` permanece sin cambio. |
| `REORD-20-07` | Límite positivo (H-11) | SQL | Posiciones `[100000, 100001, 100002]`. | `reorder_edition_rundown_segments`. | `v_base = 100002` completa `[1..3]` sin `23505`. |
| `REORD-20-08` | Límite negativo (H-11) | SQL | Posición `2147483646`, `count = 3`. | `reorder_edition_rundown_segments`. | **`22003` (`numeric_value_out_of_range`)** y rollback. |
| `REORD-20-09` | Negativo *(H-11 / Bloque B)* | SQL | (1–3) Edición con `v_count > 0` segmentos; (4) edición sin segmentos (`v_count = 0`). | Invocar `reorder_edition_rundown_segments` con: (1) `p_ordered_segment_ids IS NULL`; (2) arreglo con elemento nulo `[s1, NULL, s2]`; (3) arreglo vacío `'{}'::uuid[]` sobre escaleta no vacía; (4) escaleta vacía `v_count = 0` (con `'{}'` o arreglo no vacío). | (1) **`22023`** (`invalid_parameter_value`); (2) **`22023`** (`invalid_parameter_value`); (3) **`23514`** (`check_violation` por conteo distinto); (4) **`23514`** (`RUNDOWN_EMPTY_CANNOT_REORDER`, una escaleta vacía no puede reordenarse); rollback total en los 4 casos (`US-020-SQL-CHANGE-PROPOSAL.md` §3.4). |
| `REORD-20-10` | Contrato RPC *(F-07 / H-15 / Bloque B — US-020)* | API / SQL | Edición editable con segmentos (y caso con cápsula referenciando segmento en `0007:7`). | Validar firmas definitivas, parámetros, permisos, idempotencia y SQLSTATE reales de las 4 RPCs: (1) `create_edition_rundown_segment`: posición duplicada → **`23505`**, edición inexistente → **`P0002`**, FK inválida (`character_version_id`/`news_item_id`) → **`23503`**; (2) `update_edition_rundown_segment`: `p_expected_updated_at` obsoleto → **`23514 STALE_SEGMENT_VERSION`**, segmento inexistente → **`P0002`**; (3) `delete_edition_rundown_segment`: eliminación repetida o segmento inexistente → **`P0002`** (`no_data_found`), mientras que eliminar segmento referenciado por `capsules.rundown_segment_id` (`ON DELETE RESTRICT`) → **`23503`** (`foreign_key_violation`); (4) `reorder_edition_rundown_segments`: orden idéntico repetido → **idempotente** (`1..N`), edición inexistente → **`P0002`**. | Todas las firmas, retornos, idempotencia y SQLSTATE coinciden exactamente con `US-020-SQL-CHANGE-PROPOSAL.md` Secciones 3.1 a 3.4. |

### 3.16 Dominio 16 — Handoff `EditionScriptHandoffV1` y contratos diferidos a US-021 / US-022+ (`HAND-20`: 23 casos — clasificación explícita F-06)

| ID | Propiedad / Cierre (F-06) | Tipo | Capa | Precondición / Acción | Resultado esperado |
|---|---|---|---|---|---|
| `HAND-20-01` | **US-020 (cierre)** | Positivo | Unit / API / SQL | `daily_regular` aprobada (900 s, 8/8 DOC-06, escenario aprobado) → `GET /api/admin/editions/[code]/handoff`. | **200 OK** (`no-store`), `EditionScriptHandoffV1` completo, `handoffSha256` válido. |
| `HAND-20-02` | **US-020 (cierre)** | Positivo | Unit / API | Segmento con `studio_scenery_versions` (`SV_ID`, `visual_ref_asset_id = MA_VISUAL`). | `sceneryVersionId === SV_ID`, `sceneVisualMediaAssetId === MA_VISUAL`, ambos separados. |
| `HAND-20-03` | **US-020 (cierre)** | Positivo | Unit / API | Personaje con `voice_ref_asset_id = MA_VOICE_REF`. | Expone `voiceReferenceAssetId` + `voiceProfileSpec`; sin `capsule_versions.voice_asset_id`. |
| `HAND-20-04` | **US-020 (cierre)** | Negativo | API | `rundown_gate` no aprobado o revocado. | **409 `RUNDOWN_NOT_APPROVED`**. |
| `HAND-20-05` | **US-020 (cierre)** | Negativo | API | Sin `script_version` vigente aprobada. | **409 `SCRIPT_NOT_APPROVED`**. |
| `HAND-20-06` | **US-020 (cierre)** | Negativo | API | `sceneryVersionId` con aprobación revocada. | **409 `SCENERY_APPROVAL_REVOKED`**. |
| `HAND-20-07` | **US-020 (cierre)** | Negativo | API | Personaje perdió DOC-06 tras aprobar guion. | **409 `CHARACTER_DOC06_INCOMPLETE`**. |
| `HAND-20-08` | **US-020 (cierre)** | Negativo | API | `editorial_update_proposals` crítica/alta en `'propuesta'`. | **409 `PENDING_CRITICAL_UPDATE_PROPOSAL`**. |
| `HAND-20-09` | **US-020 (cierre)** | Positivo | API / SQL | Invocar `/handoff` dos veces y contar tablas de US-021/US-022/publicación. | `idempotencyKey` y `handoffSha256` idénticos; **0 filas** creadas por US-020. |
| `HAND-20-10` | **US-020 (cierre)** | Positivo / Negativo (H-02) | API / SQL | Admin A aprueba propuesta, Admin B escaleta, Admin C guion; cliente envía cabeceras falsas. | `proposalApprovedByAdminId = A`, `rundownApprovedByAdminId = B`, `scriptApprovedByAdminId = C` (de `editorial_approvals.decided_by`). |
| `HAND-20-11` | **Cross-Story `US-020 ↔ US-021`** *(reclasificado F-06)* | Contrato | Unit (US-020) / Integración (US-021) | **Parte US-020 (cierre):** serialización canónica y recomputación determinista de `handoffSha256` sobre el payload serializado.<br>**Parte US-021 (diferida, NO bloquea US-020):** persistir `H1` y reintentar job leyendo `H1` sin consultar tablas editoriales vivas. | US-020 demuestra determinismo reproducible del payload; US-021 valida la persistencia y el reintento durable sin reconstrucción. |
| `HAND-20-12` | **US-020 (cierre)** | Concurrencia lectura *(4.1 / Bloque C)* | 2-Session PG 17 / API | `get_edition_handoff_consistent_snapshot()` (`STABLE`, CTE único) concurrente con revocación de aprobación en otra sesión `READ COMMITTED`. | Devuelve un único punto MVCC coherente (o pre-revocación completo o rechazo post-revocación); **0** estados mezclados (`US-020-SQL-CHANGE-PROPOSAL.md` §8.1). |
| `HAND-20-13` | **US-020 (cierre)** | Positivo / Negativo (4.5) | Unit / API | `voiceProfileSpec` válido vs secreto embebido o código fuera de enum. | Válido pasa; secreto/enum inválido falla **`422`**. |
| `HAND-20-14` | **US-020 (cierre)** | Negativo (H-04/4.4) | API / SQL | Cambia `is_tragic` o se revoca `news_selection` tras aprobar guion. | **409 `EDITORIAL_ELIGIBILITY_INVALIDATED`**. |
| `HAND-20-15` | **US-021 (diferida — NO criterio de cierre de US-020)** *(reclasificado F-06)* | Contrato multi-job | SQL / Integración US-021 | Múltiples jobs (`scene_generate`, `voice_synthesize`, `capsule_render`, `newscast_assemble`) y `targeted_fix` referenciando el mismo `handoff_snapshot_id` válido; intento de `UPDATE`/`DELETE` en `edition_handoff_snapshots`. | Todos consumen el mismo snapshot inmutable; `UPDATE`/`DELETE` falla `42501` (`enforce_append_only`). |
| `HAND-20-16` | **US-021 (diferida — NO criterio de cierre de US-020)** *(nuevo F-02/F-03)* | Negativo / Ciclo vida | SQL / Integración US-021 | Tras persistir snapshot `S1`, se revoca `script_version` (o `edition_rundown`/DOC-06); luego se re-aprueba `script_version` emitiendo `S2`. | `S1` permanece intacto (sin `UPDATE`/`DELETE`), se registra fila append-only en `edition_handoff_snapshot_invalidations`, jobs `queued`/`paused` se cancelan (`HANDOFF_SNAPSHOT_INVALIDATED`), se bloquean nuevos jobs/`targeted_fix` sobre `S1` y promoción de `running`, y la nueva aprobación permite persistir `S2` con nuevo `handoff_sha256`. |
| `HAND-20-17` | **US-021 (diferida — NO criterio de cierre de US-020)** *(F-02/F-04/H-14)* | Seguridad / Integridad | SQL / API US-021 | 1) **Capa 1/2 ACL (sin depender de RLS):** `service_role` (`BYPASSRLS`) y `anon` intentan `persist_edition_handoff_snapshot()` o `INSERT` directo en `edition_handoff_snapshots` → `42501 permission denied`; `service_role` SÍ puede `SELECT` vía `GRANT SELECT`. 2) **Capa 3 RLS (solo `authenticated`):** `authenticated` sin admin activo obtiene **0 filas** en `SELECT`. 3) **Capa 4 Triggers (`BEGIN..ROLLBACK`):** trigger `guard_edition_handoff_snapshots_integrity()` rechaza suplantación incluso si se otorga `INSERT` temporal a `service_role`. 4) Admin activo vía SSR ejecuta `persist_edition_handoff_snapshot()` dos veces sobre misma tupla aprobada → retorna idempotentemente el mismo `id`. 5) `production_jobs` intenta vincular snapshot de `edition_A` a `edition_B` o crear `capsule_render` con `handoff_snapshot_id IS NULL` → `23514`. | Confirma modelo exacto ACL/`BYPASSRLS`/RLS/`SECURITY DEFINER`/SSR (`US-020-SQL-CHANGE-PROPOSAL.md` Secciones 6 y 9.3), idempotencia por tupla e integridad referencial de `production_jobs`. |
| `HAND-20-18` | **US-020 (cierre)** *(nuevo H-18)* | Negativo multicapa | Unit / API / SQL US-020 | 1) Fuente con `excerpt` nulo/vacío en `get_edition_handoff_consistent_snapshot()` → `23514 INCOMPLETE_SOURCE_EXCERPT`. 2) `script_body.segments[].sources[].excerpt` omitido, `null`, `""` o `"   "` en `buildEditionScriptHandoffV1()` → `422 MISSING_SOURCE_EXCERPT` / `HANDOFF_INCOMPLETE_PAYLOAD`. 3) `script_body.segments[].sources[].excerpt` diverge del `editorial_dossier_sources.excerpt` real del snapshot MVCC → `409 HANDOFF_SOURCE_EXCERPT_INCONSISTENT`. | Demuestra en todas las capas de US-020 que jamás se emite un `EditionScriptHandoffV1` con `sources[].excerpt` nulo, vacío o inconsistente. |
| `HAND-20-19` | **US-021 (diferida — NO criterio de cierre de US-020)** *(H-16 / Bloque D)* | Negativo / Concurrencia 2 sesiones | SQL 2-Session US-021 | 1) Misma tupla `(edition_id, script_version_id, proposal_approval_id, rundown_approval_id, script_approval_id)` bajo **`UNIQUE NULLS NOT DISTINCT`** (sin UUID cero centinela) + mismo `handoff_sha256` devuelve idempotentemente el mismo `id` tanto en `daily_regular` (`proposal_approval_id IS NULL`) como en edición especial (`proposal_approval_id IS NOT NULL`). 2) Tras revocar e invalidar `S1`, una nueva aprobación permite crear `S2` **aunque contenido y `handoff_sha256` fueran idénticos**. 3) Repetir sobre un snapshot ya invalidado rechaza **`23514 HANDOFF_SNAPSHOT_ALREADY_INVALIDATED`** (nunca se devuelve como válido). 4) Misma tupla con distinto `handoff_sha256` falla **`23505 HANDOFF_PAYLOAD_CONFLICT`**. 5) FK compuesta `editions (active_handoff_snapshot_id, id) → edition_handoff_snapshots (id, edition_id)` rechaza con **`23503`** apuntar a un snapshot de otra edición; `guard_editions_active_handoff_snapshot()` y el constraint trigger diferible en `edition_handoff_snapshot_invalidations` rechazan con **`23514`** apuntar o mantener `active_handoff_snapshot_id` sobre un snapshot invalidado. 6) Dos sesiones simultáneas llamando `persist_edition_handoff_snapshot()` serializan en `editions FOR UPDATE` produciendo exactamente 1 snapshot válido y `active_handoff_snapshot_id` único. | Valida `UNIQUE NULLS NOT DISTINCT` PG 17, FK compuesta misma edición, prohibición de puntero a snapshot invalidado y nueva generación con igual hash tras nueva aprobación (`US-020-SQL-CHANGE-PROPOSAL.md` §9.1). |
| `HAND-20-20` | **US-021 (diferida — NO criterio de cierre de US-020)** *(H-17 / Bloque E)* | Transaccional / Fallos | SQL 2-Session US-021 | 1) `revoke_editorial_approval()` invoca internamente `invalidate_active_edition_handoff_snapshot()` respetando la jerarquía uniforme de 5 niveles (`editions FOR UPDATE` → entidad → `editorial_approvals` → snapshots/invalidaciones → `production_jobs ORDER BY id ASC FOR UPDATE`): en una sola transacción inserta `'revoked'`, inserta en `edition_handoff_snapshot_invalidations`, limpia `editions.active_handoff_snapshot_id = NULL`, cancela jobs `queued`/`paused` (`HANDOFF_SNAPSHOT_INVALIDATED`), señaliza jobs `running` y registra `audit_events`. 2) Inyectar fallo antes de finalizar la transacción → **rollback total** (0 invalidaciones parciales y 0 cancelaciones parciales). 3) Segunda revocación → **`23505`**; contención `40P01`/`55P03` → `409` sin reintento ciego. | Verifica atomicidad real, jerarquía uniforme de 5 niveles y manejo de fallos (`US-020-SQL-CHANGE-PROPOSAL.md` §9.2). |
| `HAND-20-21` | **US-021 / US-022+ (diferida — NO criterio de cierre de US-020)** *(H-19 / Bloque E)* | Concurrencia 2 sesiones / Promoción | SQL 2-Session US-021 y US-022+ | Carrera bajo `READ COMMITTED` entre invalidación (`editions FOR UPDATE`) y cada uno de los 6 puntos de control (`editions FOR SHARE` + validación de `execution_fencing_token`): (1) reclamo/reintento de worker en `production_jobs` [US-021], (2) `targeted_fix`/regeneración [US-021], (3) `INSERT capsule_versions` de worker `running` [US-021], (4) `UPDATE capsules.active_version_id` [US-021], (5) `INSERT deliverable_versions` / ensamblado final [US-022], (6) `create_and_seal_approval_package` / aprobación `deliverable_final` / despacho `publications` [US-022 / Distribución]. | Todo intento de promover, activar, ensamblar, aprobar o publicar artefactos de un snapshot invalidado es rechazado con **`23514` / `42501`** (`US-020-SQL-CHANGE-PROPOSAL.md` §9.4). |
| `HAND-20-22` | **US-020 (cierre)** *(nuevo Bloque C)* | Consistencia MVCC multi-eje | 2-Session PG 17 `READ COMMITTED` | Sesión `A` ejecuta `get_edition_handoff_consistent_snapshot()` (consulta única CTE `STABLE`) concurrentemente con commits de Sesión `B` sobre los 5 ejes editoriales: (1) reordenamiento/cambio en `rundown_segments` tras revocar escaleta; (2) creación/aprobación de nueva `script_versions`; (3) revocación en `editorial_approvals`; (4) revocación DOC-06 en `character_initial_approvals`; (5) actualización de `editorial_dossier_sources.excerpt` / `editorial_dossier_versions`. | La instantánea devuelta bajo `READ COMMITTED` en PostgreSQL 17 corresponde íntegramente al estado pre-commit O al estado post-commit (o falla limpiamente ante invalidación post-commit); **jamás** devuelve combinaciones mezcladas entre versiones, aprobaciones, personajes, fuentes y escaleta (`US-020-SQL-CHANGE-PROPOSAL.md` §8.1). |
| `HAND-20-23` | **US-021 / US-022+ (diferida — NO criterio de cierre de US-020)** *(nuevo Bloque E)* | Doble secuencia de locks + Fencing / Lease | 2-Session PG 17 `READ COMMITTED` US-021 y US-022+ | **1) Secuencia 1 (`Invalidación → Promoción`):** Sesión `A` toma `editions FOR UPDATE` e invalida `S1` (pendiente `COMMIT`); Sesión `B` solicita `editions FOR SHARE` en un punto de control → `B` espera, tras `COMMIT` de `A` falla **`23514`**, 0 deadlocks `40P01`.<br>**2) Secuencia 2 (`Promoción → Invalidación`):** Sesión `B` toma `editions FOR SHARE` en un punto de control válido (pendiente `COMMIT`); Sesión `A` solicita `editions FOR UPDATE` para invalidar → `A` espera (mismo orden jerárquico Nivel 1 → Nivel 2..5, **0 deadlocks `40P01`**); al completar `B`, `A` concluye la invalidación atómica y todo checkpoint posterior falla **`23514`**.<br>**3) Fencing, lease y acuse:** `claim_production_job()` emite `execution_fencing_token` monótono y `lease_expires_at`; worker obsoleto con token antiguo o lease expirado intentando persistir/promover es rechazado **`42501 STALE_FENCING_TOKEN`**; `renew_production_job_lease()` sobre snapshot invalidado devuelve `snapshot_invalidated = true` y registra `invalidation_acknowledged_at`, demostrando que aunque el procesamiento externo ya se hubiera lanzado, la persistencia/promoción en BD queda bloqueada determinísticamente (`US-020-SQL-CHANGE-PROPOSAL.md` §9.2 y §9.4). | Cierra formalmente ambas direcciones de concurrencia de locks sin deadlocks y el protocolo completo de fencing token y lease. |

---

## 4. Matriz maestra de trazabilidad: Requisito → Contrato → Prueba (partición primaria 1:1 de 158 IDs — Bloque F)

> **Regla normativa (Bloque F):** Cada uno de los **`158` identificadores únicos** pertenece a **exactamente una fila** en la columna de **Asignación primaria única** (`0` duplicados, `0` huérfanos). La columna de **Relaciones secundarias** es puramente informativa y no altera el conteo ni la propiedad primaria. En particular, `CONC-20-06`..`CONC-20-09` tienen como requisito primario exclusivo **`RF-20-13`** (gobierno de aprobaciones/revocaciones US-008) y solo se citan como relación secundaria informativa en `RF-20-01`.

| Requisito / Contrato | Artefacto SQL o TS | Asignación primaria única (partición exacta = 158) | N | Relaciones secundarias (informativas) | Historia de cierre |
|---|---|---|---|---|---|
| **RF-20-01 / F-05** (Ediciones regulares/especiales y bloqueo `target_duration_sec`) | `public.editions`, `guard_governable_approval_columns()` | `DUR-20-01`, `DUR-20-07`, `CONC-20-14` | 3 | `APP-20-09`, `APP-20-10`, `CONC-20-06`..`09` *(primarias en `RF-20-13`)* | **US-020** |
| **RF-20-02 / RF-20-03 / H-04** (Elegibilidad y revalidación en 4 momentos) | `validate_edition_rundown_roster()`, `record_editorial_decision()`, `get_edition_handoff_consistent_snapshot()` | `VER-20-01`..`10` | 10 | `HAND-20-08`, `HAND-20-14` *(primarias en `RF-20-14`)* | **US-020** |
| **RF-20-04 / H-09 / 4.6 / AG-03-01 / F-07 / Bloque B** (Rundown, `coverage_section_key`, 4 RPCs y concurrencia) | `rundown_segments.coverage_section_key`, `create/update/delete/reorder_edition_rundown_segments` | `MAT-20-01`..`03`, `MAT-20-07`, `MAT-20-08`, `REORD-20-01`..`05`, `REORD-20-07`..`10`, `CONC-20-11`..`13`, `CONC-20-15`, `CONC-20-17`..`21`, `SEC-20-14` | 24 | `REORD-20-06` *(primaria en `RF-20-12`)*; `CONC-20-03` *(primaria en `RF-20-13`)* | **US-020** |
| **RF-20-05** (Sin contenido de relleno vía US-013) | `rundown_coverage_proposals`, `detectUnsourcedFactualClaims()` | `MAT-20-04`..`06` | 3 | `SEP-20-05` *(primaria en `RF-20-08..10`)* | **US-020** |
| **RF-20-06** (8 personajes oficiales, `CAT-01` apertura/cierre, DOC-06 y trágicas) | `characters`, `character_versions`, `guard_rundown_segments_rules()` | `CAT01-20-01`..`05`, `CAST-20-01`..`06`, `TRAG-20-01`..`06` | 17 | — | **US-020** |
| **RF-20-07** (900 s exactos, presupuesto de locución, posiciones consecutivas y tiempos) | `editions.target_duration_sec`, `computeCumulativeTimeline()` | `DUR-20-02`..`06`, `POS-20-01`..`05` | 10 | `DUR-20-01`, `DUR-20-07` *(primarias en `RF-20-01`)* | **US-020** |
| **RF-20-08 / RF-20-09 / RF-20-10 / F-01 / H-10** (`ScriptBodyV1`, separación, `sources[].excerpt` y evidencias) | `ScriptBodyV1` (Zod estricto, `sources[].excerpt`, `statementBasis`, `blockKind` sin default) | `SEP-20-01`..`08`, `SRC-20-01`..`08` | 16 | `DUR-20-05`, `DUR-20-06` *(primarias en `RF-20-07`)* | **US-020** |
| **RF-20-11 / 4.3** (Versionado inmutable y creación concurrente `vN+1`) | `script_versions`, `create_next_script_version()` | `VERN-20-01`..`08`, `CONC-20-16` | 9 | — | **US-020** |
| **RF-20-12 / H-12 / 4.4 / Bloque B** (Hashing neutral y doble fingerprint) | `src/lib/crypto/hash.ts`, `rundownFingerprintSha256`, `editorialStateFingerprintSha256` | `HASH-20-01`..`08`, `REORD-20-06` | 9 | — | **US-020** |
| **RF-20-13 / H-03 / H-06..08 / AG-03-02 / Bloque A** (US-008, concurrencia aprobaciones/propuestas y seguridad 4 capas) | `editorial_approvals`, `record_editorial_decision()`, `revoke_editorial_approval()`, `is_active_admin()`, `current_admin_profile_id()`, `aclexplode`/`pg_auth_members` | `APP-20-01`..`10`, `CONC-20-01`..`10`, `SEC-20-01`..`04`, `SEC-20-05A`, `SEC-20-05B`, `SEC-20-06`..`13` | 34 | `SEC-20-14` *(primaria en `RF-20-04`)* | **US-020** |
| **RF-20-14 / H-02 / 4.1 / 4.5 / H-18 / Bloque C** (Construcción, consistencia MVCC PG 17 y `sources[].excerpt` de `EditionScriptHandoffV1`) | `EditionScriptHandoffV1`, `VoiceProfileSpec`, `get_edition_handoff_consistent_snapshot()`, `buildEditionScriptHandoffV1()` | `HAND-20-01`..`10`, `HAND-20-12`, `HAND-20-13`, `HAND-20-14`, `HAND-20-18`, `HAND-20-22` | 15 | — | **US-020** |
| **F-06 (Cross-Story `RF-20-14 ↔ US-021`)** (Determinismo contractual vs reintentos durables) | `EditionScriptHandoffV1.handoffSha256` | `HAND-20-11` | 1 | — | **Cross-Story** *(contrato US-020; reintento US-021)* |
| **F-02..F-04 / AG-03-03 / H-16..H-19 / Bloques D y E** (Identidad `UNIQUE NULLS NOT DISTINCT`, FK compuesta, invalidación atómica, doble secuencia de locks y fencing/lease) | `edition_handoff_snapshots`, `editions.active_handoff_snapshot_id`, `edition_handoff_snapshot_invalidations`, `persist_edition_handoff_snapshot()`, `invalidate_active_edition_handoff_snapshot()`, `claim_production_job()`, `renew_production_job_lease()`, 6 puntos de control | `HAND-20-15`, `HAND-20-16`, `HAND-20-17`, `HAND-20-19`, `HAND-20-20`, `HAND-20-21`, `HAND-20-23` | 7 | — | **US-021 / US-022+ (diferido)** |
| — | **TOTAL PARTICIÓN PRIMARIA ÚNICA** | **`150` US-020 + `1` Cross-Story + `7` US-021/US-022+** | **158** | **0 duplicados / 0 huérfanos** | — |

---

## 5. Suite de regresión obligatoria (módulos ya integrados en `main`)

- `npm run check`, `npm test`, `npm run build`
- `src/lib/security/rls-audit.test.ts` + `supabase/tests/us006_rls_security_audit.sql` *(actualizando fixtures DML de `rundown_segments` a las 4 RPCs al autorizarse `0020`)*
- `supabase/tests/phase_a_ring1.sql` + `supabase/tests/phase_b_ring2.sql` *(actualizando fixtures DML de `rundown_segments` a las 4 RPCs al autorizarse `0020`)*
- `supabase/tests/us007_editorial_dossier_audit.sql` + `src/lib/editorial/phase2-e2e-demo.test.ts`
- Suites US-011..US-014, `supabase/tests/phase3_b1_studio_audit.sql` y `supabase/tests/us018_scenery_audit.sql`

---

## 6. Declaración explícita de estado de pruebas (distinción documental vs técnica)

- **Catálogo:** 158 IDs únicos, desglosados en 150 de cierre US-020, un contrato Cross-Story (`HAND-20-11`) y siete diferidos a US-021/US-022+ (`HAND-20-15..17`, `HAND-20-19..21`, `HAND-20-23`).
- **Matriz ID → archivo → aserción:** `docs/evidence/etapa-1/test-matrix.md`; distingue `ejecutable`, `agrupado` y `diferido`. Generación reproducible: `node scripts/generate-us020-test-matrix.mjs`.
- **Seguridad:** `us020_scripts_rundown_audit.sql` ejecuta negativos como `authenticated` no-admin para las ocho RPC concedidas; exige rechazo de identidad `42501`, no un rechazo por ACL.
- **HAND-20-18:** la suite separa el CHECK de origen y la RPC. Relaja el CHECK, cambia una fuente referenciada y comprueba `INCOMPLETE_SOURCE_EXCERPT` (`23514`) antes de restaurar la restricción. Todo ocurre dentro de la transacción de la suite, que termina en `ROLLBACK`.
- **Mutaciones:** `node scripts/run-us020-mutations.mjs` prueba que la suite detecta la eliminación del CHECK de excerpt y la guarda de la RPC (2 mutaciones H-18, ambas deben ser eliminadas por la regresión y revertidas por cierre de sesión). Las otras tres mutaciones solicitadas para H-16/H-17 quedan **bloqueadas y reportadas como brechas**, porque sus tablas, funciones y jobs no existen en el alcance US-020; no se simulan controles en tablas temporales.
- **Suites SQL:** `node scripts/run-sql-suites.mjs` ejecuta todas las auditorías activas con `psql -v ON_ERROR_STOP=1`; solo excluye `phase_a_ring1.sql` y `phase_b_ring2.sql`. `us020_concurrency_2session.mjs` se ejecuta por separado.
- **Estado de hallazgos:** H-16, H-17 y H-19: **cerrados en diseño; implementación requerida antes de US-021/US-022+**. H-18: **cerrado con reserva** por la verificación adicional al persistir en US-021.
- **Atribución:** auditoría independiente **AG-020-AUD, Codex**; regularización y automatización **AG-020-REG**. No atribuir a AG-020-07 la ejecución de esta auditoría.
