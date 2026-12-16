# Propuesta Técnica de Cambios SQL — US-020: Guiones y Rundown Editorial (v7.2 — AG-020-REG)

**Versión documental:** v7.2 (Regularización AG-020-REG, base v7.1)<br>
**Fecha:** 2026-12-16<br>
**Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)  
**Historia:** US-020 — Guiones y rundown editorial  
**Ruta en repositorio:** `docs/architecture/US-020-SQL-CHANGE-PROPOSAL.md`  
**Base de diseño original:** `be34c59e44ea69317723413f867e4ccb512ccd57` · **Integración (PR #36):** `9e972d55f86124e49a396b5929873d7c0a3898ab`  
**Migraciones actuales en `main` y Supabase remoto (`wfohhnghckeddzcmshbe`):** `0001` a `0020` (**47 tablas** en `public`, 47/47 con RLS, **0 tablas nuevas en US-020**)  
**Documentos hermanos sincronizados:**  
- `docs/product/US-020-SPECIFICATION.md` (v7.1)  
- `docs/product/US-020-ACCEPTANCE-TESTS.md` (v7.1)  

> [!NOTE]
> **Estado de ejecución (actualizado 2026-12-15):**  
> - El alcance de **US-020** (Secciones 1 a 8) fue autorizado, implementado en `supabase/migrations/0020_scripts_and_rundown_editorial.sql` (PR #36), validado en PostgreSQL 17 local (`us020_scripts_rundown_audit.sql`, `us020_concurrency_2session.mjs` 23/23 PASS con 0 *deadlocks*, y regresión `us006_rls_security_audit.sql`) y aplicado con autorización expresa en Supabase remoto (`wfohhnghckeddzcmshbe`, `0001`–`0020` 100% alineadas).  
> - **NO** se modificaron migraciones históricas (`0001`–`0019`) ni se crearon tablas nuevas dentro de US-020 (**47 tablas totales**).  
> - La **Sección 9** (`edition_handoff_snapshots`, `edition_handoff_snapshot_invalidations`, `active_handoff_snapshot_id` con FK compuesta y protocolo de fencing/lease) permanece exclusivamente como **propuesta arquitectónica diferida a futuras migraciones de US-021 y US-022+**.
> - Auditoría independiente **AG-020-AUD (Codex)**: **H-16, H-17 y H-19 cerrados en diseño; implementación requerida como entrada de US-021/US-022+. H-18 cerrado con reserva** por la revalidación que deberá efectuar la persistencia futura de US-021.
> - AG-020-REG añade negativos de identidad para las ocho RPC, una prueba SQL real de la guarda de excerpt, runner formal de las suites activas y CI de PostgreSQL local sin filtro por rutas. No se cambió la migración ni el esquema.

### Historial de cambios documentales

| Versión | Ticket | Fecha | Resumen de cambios |
|---|---|---|---|
| v1.0 | AG-020-01 | 2026-12-14 | Auditoría inicial de riesgos SQL R-01 a R-08 sobre `be34c59`. |
| v2.0 | AG-020-02 | 2026-12-14 | Secuencia de locks Top-Down (H-03/H-06), matriz US-008 (H-08), `coverage_section_key` (H-09), offset dinámico (H-11), MVCC y `vN+1` (4.1–4.3). |
| v3.0 | AG-020-03 | 2026-12-14 | Alternativa A (4 RPCs en `rundown_segments`), separación ACL vs triggers (`SEC-20-05A`/`05B`) y recomendación Opción B en US-021. |
| v4.0 | AG-020-04 | 2026-12-14 | Garantías F-02..F-05 (`target_duration_sec`, unicidad, invalidación durable, actor SSR/RPC) y firmas de 4 RPCs (F-07). |
| v5.0 | AG-020-05 | 2026-12-14 | Conciliación H-13/H-14/H-15: modelo explícito `BYPASSRLS`/ACL/RLS/`SECURITY DEFINER`/SSR, firma de `persist_edition_handoff_snapshot` y subsecciones `8.1`/`8.2`. |
| v6.0 | AG-020-06 | 2026-12-14 | Integridad del handoff H-16 a H-19: identidad de snapshots, invalidación transaccional, contrato multicapa de `sources[].excerpt` y 6 puntos de control. |
| **v7.0** | **AG-020-07** | **2026-12-15** | **Cierre documental bloques A–F:** auditoría de privilegios efectivos (`proacl`/`PUBLIC`/herencia) e identidad real del principal (`0012:19-66,89-112`); `SQLSTATE P0002` vs `23503` y separación `NULL`/vacío/0 segmentos en `reorder`; mecanismo MVCC de consulta CTE única en PG 17 `READ COMMITTED`; eliminación de UUID cero mediante `UNIQUE NULLS NOT DISTINCT` + FK compuesta `(active_handoff_snapshot_id, id)` + validación anti-invalidado; orden uniforme de locks y protocolo de fencing token + lease + reconocimiento para workers obsoletos. |
| **v7.2** | **AG-020-REG** | **2026-12-16** | Regularización de verificación local, clasificación de H-16..H-19 y sincronización documental tras auditoría independiente AG-020-AUD (Codex). |

---

## 1. Resumen consolidado de cambios SQL propuestos para futura migración `0020` (US-020)

| ID | Problema / Requisito verificado en `be34c59` | Severidad | ¿Requiere SQL futuro (`0020`)? | Cambio mínimo propuesto |
|---|---|---|---|---|
| **R-01** | `revoke_editorial_approval()` (`0018:956-1016`) omite `edition_rundown` y `edition_proposal`. | **ALTA** | **Sí** (bloqueante) | Añadir ramas `ELSIF` en `revoke_editorial_approval()` con secuencia Top-Down (Sección 5.1). |
| **R-02** | `revoke_editorial_approval()` (`0018:990-993`) deja `script_versions.lifecycle_status = 'approved'`. | **ALTA** | **Sí** (bloqueante) | Revertir `lifecycle_status = 'awaiting_approval'` preservando `'superseded'` (Sección 5.1). |
| **R-03 / H-03 / H-06** | `record_editorial_decision()` (`0018:602-848`) no adquiere locks ni valida decisiones duplicadas/contradictorias en `edition_proposal`, `edition_rundown` ni `script_version`. | **ALTA** | **Sí** (bloqueante) | Serialización Top-Down `editions → script_versions / rundown_segments → editorial_approvals` + guardias de decisiones incompatibles y duplicadas (Sección 5.1). |
| **R-04 / H-04** | `validate_edition_rundown_roster()` (`0006:210-295`) no valida `opening = 1`, `closing = N`, posiciones contiguas `1..N`, suma exacta = `target_duration_sec` ni revalidación de elegibilidad editorial de noticias. | **ALTA** | **Sí** (bloqueante) | Ampliar `validate_edition_rundown_roster()` para validar posiciones `1..N`, extremos `CAT-01`, suma exacta y elegibilidad vigente de cada `news_item_id` (Sección 5.1). |
| **R-05 / H-09** | `rundown_segments` (`0006:59-77`) no tiene `metadata jsonb` ni columna para persistir la sección US-013 durante el armado del rundown. | **ALTA** | **Sí** (1 columna aditiva nullable) | `ALTER TABLE public.rundown_segments ADD COLUMN coverage_section_key text NULL CHECK (...)` (Sección 7). |
| **R-06** | `guard_rundown_segments_rules()` (`0006:298-350`) no bloquea cameos en noticias trágicas ni valida `news_items.selection_gate = 'approved'` / `lifecycle_status <> 'discarded'`. | **MEDIA** | **Sí** (recomendado) | Añadir ambas validaciones en `guard_rundown_segments_rules()` (Sección 3.1). |
| **R-07** | `record_editorial_decision('script_version')` no impide aprobar una `script_version` `superseded` o superada por `vN+1`. | **MEDIA** | **Sí** (recomendado) + TS | Verificar bajo lock que `lifecycle_status <> 'superseded'` y que no exista `version_number` mayor en `edition_id` (Sección 5.1). |
| **R-08 / H-11 / AG-03-01 / F-07** | Reordenar `rundown_segments` choca con `UNIQUE (edition_id, position)`; escrituras DML directas en paralelo con `reorder` crean inversión de locks (`40P01`). | **ALTA** | **Sí** (4 RPCs definitivas + ACL) | **Alternativa A recomendada (Secciones 2 y 3):** centralizar todas las escrituras de `rundown_segments` en 4 RPCs definitivas (`P0002` para no encontrado, `23503` solo para FK) y revocar `INSERT/UPDATE/DELETE` directo para `PUBLIC`, `anon`, `authenticated` y `service_role`. |
| **F-05** | `guard_governable_approval_columns()` (`0008:753-808`) y `0009:61` permiten `UPDATE editions SET target_duration_sec = 600` estando `rundown_gate = 'approved'` con 900 s. | **ALTA** | **Sí** (bloqueante) | Bloquear modificación de `target_duration_sec`, `edition_type` y `approved_character_codes` mientras `rundown_gate = 'approved'` (`42501`), exigiendo revocación previa de `edition_rundown` (Sección 5.2). |
| **4.1 / H-18 / Bloque C** | Múltiples consultas HTTP PostgREST producen lecturas mezcladas; `sources[].excerpt` debe exigirse completo. | **ALTA** | **Sí** (RPC `STABLE` CTE único) | RPC `public.get_edition_handoff_consistent_snapshot(uuid)` con una única sentencia `SELECT` basada en CTEs (1 snapshot MVCC en PG 17 bajo `READ COMMITTED`) y validación `23514 INCOMPLETE_SOURCE_EXCERPT` (Sección 8.1). |
| **4.2** | `guard_rundown_segments_lock()` (`0006:358-379`) lee `editions` sin `FOR SHARE`. | **ALTA** | **Sí** (defensa en profundidad) | Cambiar a `SELECT ... FROM public.editions WHERE id = v_edition_id FOR SHARE` como segunda línea de defensa (Sección 5.1). |
| **4.3** | Creación concurrente de `script_versions vN+1` desde TypeScript expone a `23505`, pérdida de actualizaciones y desfase en `superseded`. | **MEDIA** | **Sí** (RPC recomendada) | RPC `public.create_next_script_version(uuid, uuid, jsonb, text, uuid)` con lock `editions FOR UPDATE` y control optimista (Sección 8.2). |

---

## 2. Política de concurrencia y prevención de deadlocks en `rundown_segments` (AG-03-01)

### 2.1 Comparación: Alternativa A (Recomendada) vs Alternativa B

| Criterio | **Alternativa A — 4 RPCs centralizadas + `REVOKE INSERT/UPDATE/DELETE` directo** *(RECOMENDADA)* | **Alternativa B — Escrituras directas conservadas + recuperación ante `40P01`** |
|---|---|---|
| **Seguridad transaccional y deadlock (`40P01`)** | **Elimina estructuralmente la inversión AB-BA** (`rundown_segments → editions`) para `authenticated` y `service_role` al imponer jerarquía única `editions FOR UPDATE → rundown_segments ORDER BY id ASC` *(sujeto a verificación técnica real en PG 17)*. | Conserva riesgo residual permanente de `40P01` mientras coexistan `UPDATE`/`DELETE` directos con `reorder`. |
| **Compatibilidad con `src/` (US-007, US-008, US-018)** | **100 % compatible:** `src/lib/dossier/server.ts:498,826` y `updates-server.ts:423` solo ejecutan `SELECT`; **0 módulos en `src/` escriben hoy en `rundown_segments`**. | 100 % compatible. |
| **Impacto en pruebas SQL existentes** | Impacto localizado en **3 archivos de pruebas** (`phase_a_ring1.sql:495-567`, `phase_b_ring2.sql:178-187`, `us006_rls_security_audit.sql:338-348`) que ejecutan `INSERT`/`DELETE` directo en sus fixtures y deberán migrar a las 4 RPCs al autorizarse `0020`. | Sin cambios en fixtures históricos. |
| **Impacto sobre privilegios y RLS** | `REVOKE INSERT, UPDATE, DELETE ON public.rundown_segments FROM PUBLIC, anon, authenticated, service_role;` + `GRANT SELECT` solo a `authenticated, service_role` (0 privilegios a `PUBLIC`/`anon`) + `GRANT EXECUTE` de las 4 RPCs solo a `authenticated`. `0012` no se modifica (`rls-audit.test.ts:185` sigue pasando). | Sin cambios en `GRANT` de `rundown_segments`. |
| **Observabilidad y recuperación** | Cada RPC registra `audit_events` atómicamente; `SET LOCAL lock_timeout = '5s'` + mapeo defensivo `40P01`/`55P03` → `409` se conserva como cinturón de seguridad. | Exige reintentos acotados con backoff e idempotencia en cliente/servidor (prohibidos en aprobaciones). |

---

## 3. Firmas completas y definitivas de las cuatro RPCs de `rundown_segments` (F-07 / H-15 / Bloque B)

Las cuatro RPCs propuestas para la futura migración `0020` comparten: `LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public`, validación interna `v_admin_id := public.current_admin_profile_id()` (`42501` si `NULL`), `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION ... TO authenticated;`, y registro atómico en `public.audit_events` dentro de la misma transacción.

**Convención estricta de SQLSTATE (Bloque B):**
- **`P0002` (`no_data_found`):** recurso objetivo inexistente (`p_edition_id` o `p_segment_id` no encontrado o ajeno a `p_edition_id`, incluyendo segunda llamada de `delete_edition_rundown_segment`).
- **`23503` (`foreign_key_violation`):** únicamente violación real de llave foránea de PostgreSQL (p. ej. `p_character_version_id` o `p_news_item_id` inexistente en `INSERT`/`UPDATE`, o `DELETE` bloqueado por `ON DELETE RESTRICT` desde `public.capsules(rundown_segment_id)` en `0007:7`).
- **`22023` (`invalid_parameter_value`):** parámetro nulo donde no se permite (p. ej. `p_ordered_segment_ids IS NULL` o elemento `NULL` interno).
- **`23514` (`check_violation`):** violación de regla de negocio/integridad (DOC-06, `CAT-01`, trágicas, permutación inválida, arreglo vacío, escaleta sin segmentos, `STALE_SEGMENT_VERSION`).
- **`23505` (`unique_violation`):** posición duplicada o segundo `opening`/`closing`.
- **`22003` (`numeric_value_out_of_range`):** desbordamiento `int4` en desplazamiento dinámico.
- **`42501` (`insufficient_privilege`):** ACL denegada, no admin activo o `rundown_gate = 'approved'`.

### 3.1 `public.create_edition_rundown_segment`

```sql
CREATE OR REPLACE FUNCTION public.create_edition_rundown_segment(
  p_edition_id uuid,
  p_position int,
  p_slot_role text,
  p_section_key text,
  p_character_version_id uuid,
  p_target_duration_sec int,
  p_coverage_mode text DEFAULT 'news',
  p_coverage_section_key text DEFAULT NULL,
  p_news_item_id uuid DEFAULT NULL,
  p_cameo_character_version_id uuid DEFAULT NULL,
  p_editorial_notes text DEFAULT NULL
)
RETURNS public.rundown_segments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public;
```

- **Parámetros obligatorios:** `p_edition_id`, `p_position` (`>= 1`), `p_slot_role` (`'opening'|'section'|'closing'`), `p_section_key` (`CanonicalCharacterSectionKey`), `p_character_version_id` (DOC-06 4/4), `p_target_duration_sec` (`> 0`). **Opcionales:** `p_coverage_mode` (`'news'`), `p_coverage_section_key` (obligatorio si `p_slot_role='section'` y `p_coverage_mode<>'institutional'`), `p_news_item_id` (obligatorio si `'news'`; exige `selection_gate='approved'` y `lifecycle_status<>'discarded'`), `p_cameo_character_version_id` (`NULL` obligatorio si `is_tragic=true`), `p_editorial_notes`.
- **Retorno:** fila insertada (`public.rundown_segments`). **SQLSTATE:** `42501`, `P0002` (edición inexistente), `23503` (FK personaje/noticia inexistente), `23505`, `23514`, `22023`, `55P03`/`40P01`.
- **Locks y repetibilidad:** Nivel 1 `editions FOR UPDATE` → `INSERT` → `audit_events`. Repetición con igual `(p_edition_id, p_position)` o segundo `opening`/`closing` rechaza con **`23505`**.

### 3.2 `public.update_edition_rundown_segment`

```sql
CREATE OR REPLACE FUNCTION public.update_edition_rundown_segment(
  p_edition_id uuid,
  p_segment_id uuid,
  p_expected_updated_at timestamptz,
  p_slot_role text,
  p_section_key text,
  p_character_version_id uuid,
  p_target_duration_sec int,
  p_coverage_mode text,
  p_coverage_section_key text DEFAULT NULL,
  p_news_item_id uuid DEFAULT NULL,
  p_cameo_character_version_id uuid DEFAULT NULL,
  p_editorial_notes text DEFAULT NULL
)
RETURNS public.rundown_segments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public;
```

- **Parámetros obligatorios:** `p_edition_id`, `p_segment_id`, `p_expected_updated_at` (`STALE_SEGMENT_VERSION`), `p_slot_role`, `p_section_key`, `p_character_version_id`, `p_target_duration_sec`, `p_coverage_mode`. **Opcionales:** `p_coverage_section_key`, `p_news_item_id`, `p_cameo_character_version_id`, `p_editorial_notes`. *(No acepta `p_position`.)*
- **Retorno:** fila actualizada (`public.rundown_segments`). **SQLSTATE:** `42501`, `P0002` (edición o segmento inexistente/ajeno), `23503` (FK personaje/noticia inexistente), `23505`, `23514`, `22023`, `55P03`/`40P01`.
- **Locks y repetibilidad:** Nivel 1 `editions FOR UPDATE` → Nivel 2 `rundown_segments FOR UPDATE` → valida `updated_at = p_expected_updated_at` → `UPDATE` → `audit_events`. Repetición con `p_expected_updated_at` antiguo rechaza con **`23514 STALE_SEGMENT_VERSION`**.

### 3.3 `public.delete_edition_rundown_segment`

```sql
CREATE OR REPLACE FUNCTION public.delete_edition_rundown_segment(
  p_edition_id uuid,
  p_segment_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public;
```

- **Retorno:** `uuid` eliminado (`p_segment_id`).
- **SQLSTATE exactos (Bloque B):**
  - `42501`: ACL denegada, no admin activo o `rundown_gate = 'approved'` / estado post-preparación.
  - **`P0002` (`no_data_found`):** edición inexistente, segmento inexistente, segmento perteneciente a otra edición o **segunda llamada repetida tras eliminación previa**.
  - **`23503` (`foreign_key_violation`):** **únicamente** cuando existe una fila en `public.capsules` referenciando `rundown_segment_id` (`ON DELETE RESTRICT`, `0007:7`).
  - `55P03`/`40P01`: contención de lock.
- **Locks y repetibilidad:** Nivel 1 `editions FOR UPDATE` → Nivel 2 `rundown_segments FOR UPDATE` → `DELETE` → `audit_events`.

### 3.4 `public.reorder_edition_rundown_segments` (H-11 / Bloque B)

```sql
CREATE OR REPLACE FUNCTION public.reorder_edition_rundown_segments(
  p_edition_id uuid,
  p_ordered_segment_ids uuid[]
)
RETURNS SETOF public.rundown_segments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public;
```

- **Regla sobre `NULL`, arreglo vacío y escaleta sin segmentos (Bloque B):**
  1. **Una escaleta sin segmentos (`v_count = 0`) NO puede reordenarse:** se rechaza siempre con **`23514` (`'No se puede reordenar una escaleta sin segmentos.'`)** para evitar no-ops silenciosos o validaciones ambiguas.
  2. **`p_ordered_segment_ids IS NULL`:** rechazado con **`22023` (`invalid_parameter_value`: `'p_ordered_segment_ids no puede ser NULL.'`)**.
  3. **Elemento `NULL` dentro del arreglo** (ej. `ARRAY[s1, NULL, s2]`): rechazado con **`22023` (`invalid_parameter_value`: `'p_ordered_segment_ids no admite elementos NULL.'`)**.
  4. **Arreglo vacío `p_ordered_segment_ids = '{}'::uuid[]`:** rechazado con **`23514` (`check_violation`)** tanto si `v_count = 0` (escaleta sin segmentos) como si `v_count > 0` (permutación incompleta `0 != v_count`).
- **Algoritmo 2 fases anti-overflow (preserva `UNIQUE (edition_id, position)` sin `DEFERRABLE`):** `v_base := GREATEST(v_max_pos, v_count)`; si `(v_base::bigint + v_count::bigint) > 2147483647` → **`22003`**; Fase 1 `position = v_base + i`; Fase 2 `position = i`. Valida permutación exacta, `opening` en `[1]` y `closing` en `[v_count]` (`23514`).
- **Retorno:** `SETOF public.rundown_segments` (`position ASC`). **SQLSTATE:** `42501`, `P0002` (edición inexistente), `22023` (`NULL`/elemento `NULL`), `23514` (arreglo vacío, escaleta sin segmentos, permutación inválida, `opening`/`closing`), `22003` (overflow `int4`), `55P03`/`40P01`.
- **Locks y repetibilidad:** Nivel 1 `editions FOR UPDATE` → Nivel 2 `rundown_segments ORDER BY id ASC FOR UPDATE` → Fase 1 + Fase 2 → `audit_events`. **Idempotente** ante misma permutación sobre una escaleta con `v_count >= 1`.

---

## 4. Matriz de permisos compartidos de US-008 y análisis de impacto (H-08)

| Función compartida | `PUBLIC` / `anon` / `service_role` | `authenticated` | Consumidores verificados en `be34c59` | Impacto `0020` |
|---|---|---|---|---|
| `public.record_editorial_decision(text, uuid, text, int, text, text)` | Revocado (0 entradas `PUBLIC` en `proacl`) | **`EXECUTE`** | US-008 (`src/lib/editorial/server.ts:828`, `/api/admin/approvals/decisions`, `aprobaciones/actions.ts`), US-018 (`src/lib/scenery/server.ts:1452`, `/api/admin/scenery/[code]/approvals`), US-007 (`news_selection`, `editorial_correction`) | **Sin ruptura:** se re-declara idéntica matriz de `0018:1114-1128`. Consumidores externos fuera del repo pendientes de verificación antes de despliegue remoto. |
| `public.revoke_editorial_approval(uuid, text)` | Revocado (0 entradas `PUBLIC` en `proacl`) | **`EXECUTE`** | US-008 (`src/lib/editorial/server.ts:884`, `/api/admin/approvals/revoke`, `aprobaciones/actions.ts`), US-018 (`src/lib/scenery/server.ts:1544`, `/api/admin/scenery/[code]/approvals/revoke`) | **Sin ruptura:** añade soporte para `edition_rundown`/`edition_proposal` y corrige `script_versions.lifecycle_status` (en US-021 invocará además `invalidate_active_edition_handoff_snapshot()`). |

---

## 5. Secuencia de locks y protección de `editions.target_duration_sec` (H-03, H-06, 4.2, F-05)

### 5.1 Jerarquía Top-Down en US-020

```mermaid
flowchart LR
  N1["Nivel 1: public.editions (FOR UPDATE / FOR SHARE)"] --> N2A["Nivel 2A: public.script_versions (FOR UPDATE)"]
  N1 --> N2B["Nivel 2B: public.rundown_segments (ORDER BY id ASC FOR UPDATE)"]
  N2A --> N3["Nivel 3: public.editorial_approvals (FOR UPDATE / INSERT)"]
  N1 --> N3
```

1. `record_editorial_decision` (`edition_proposal`, `edition_rundown`) y las 4 RPCs de `rundown_segments` adquieren Nivel 1 `editions FOR UPDATE`.
2. `record_editorial_decision('script_version')` hace Paso 0 sin lock (`script_versions.edition_id`, inmutable) → Nivel 1 `editions FOR SHARE` → Nivel 2 `script_versions FOR UPDATE` → Nivel 3 `INSERT editorial_approvals`.
3. `revoke_editorial_approval()` hace Paso 0 sin lock (`editorial_approvals` inmutable `append-only`) → Nivel 1 (`editions FOR UPDATE` para propuesta/rundown; `FOR SHARE` en US-020 para guion, **elevado a `editions FOR UPDATE` en US-021 — Sección 9.2**) → Nivel 2 (`script_versions FOR UPDATE` si aplica) → Nivel 3 (`editorial_approvals FOR UPDATE`).
4. `guard_rundown_segments_lock()` (4.2) usa `SELECT ... FROM public.editions WHERE id = v_edition_id FOR SHARE`.

### 5.2 Protección de `editions.target_duration_sec` mientras `rundown_gate = 'approved'` (F-05)

En `guard_governable_approval_columns()` para `TG_TABLE_NAME = 'editions'`:
1. Si `OLD.rundown_gate = 'approved'` y `NEW.rundown_gate = 'approved'`, **rechazar con `SQLSTATE 42501`** cualquier modificación de `target_duration_sec`, `edition_type` o `approved_character_codes` (exige revocar primero `edition_rundown` vía US-008).
2. Si `NEW.edition_type = 'daily_regular'` y `NEW.target_duration_sec <> 900`, **rechazar con `SQLSTATE 23514`**.
- **Bajo `READ COMMITTED` (`CONC-20-14`):** Orden 1 (`A` aprueba 900 s → `B` `UPDATE target_duration_sec = 600` falla `42501` vía EPQ); Orden 2 (`B` cambia a 600 s en especial → `A` aprueba 900 s falla `23514`).

---

## 6. Modelo unificado de seguridad: 4 capas, privilegios efectivos e identidad real del principal (H-07, AG-03-02, H-14, Bloque A)

### 6.1 Separación estricta de las 4 capas

| Capa | Mecanismo PostgreSQL | Qué protege y qué NO protege | Verificación exacta |
|---|---|---|---|
| **Capa 1 — ACL de esquema/tabla/columna** | `REVOKE`/`GRANT` sobre `SCHEMA`, `TABLE`, `COLUMN`, incluyendo `PUBLIC` (`grantee = 0`) y herencia de roles (`pg_auth_members`) | Aplica a **TODOS** los roles (`PUBLIC`, `anon`, `authenticated`, `service_role` con `BYPASSRLS`). Rechaza con `42501 permission denied` antes de RLS y triggers. | `aclexplode(COALESCE(relacl, acldefault('r', relowner)))` + `has_table_privilege` + `pg_auth_members`. |
| **Capa 2 — ACL de ejecución de funciones (`EXECUTE`)** | `REVOKE EXECUTE`/`GRANT EXECUTE` en `pg_proc.proacl` | Aplica a **TODOS** los roles, incluido `service_role` con `BYPASSRLS`. Rechaza con `42501 permission denied for function` antes de entrar al cuerpo. | `aclexplode(COALESCE(proacl, acldefault('f', proowner)))` verificando **0 entradas para `PUBLIC` (`grantee = 0`)**, único `grantee` no-owner = `authenticated` y ausencia de herencia en `pg_auth_members` hacia `anon`/`service_role` (`SEC-20-13`). |
| **Capa 3 — Políticas RLS (`USING` / `WITH CHECK`, 0 `FOR ALL`)** | `ENABLE ROW LEVEL SECURITY` + políticas explícitas por comando | Aplica **ÚNICAMENTE** a roles sin `BYPASSRLS` (`authenticated`, `anon` si tuviera ACL). **NO limita a `service_role` (`BYPASSRLS`).** `SELECT` sin permiso devuelve **0 filas** (`USING`); `INSERT` sin permiso lanza `42501` (`WITH CHECK`). | `pg_policies` (0 `FOR ALL`, 47/47 tablas en US-020) + pruebas `SEC-20-02`/`03`. |
| **Capa 4 — Triggers de integridad e identidad real del principal** | `is_active_admin()`, `current_admin_profile_id()`, `guard_audit_events_insert()`, `guard_editorial_approval_insert()`, `guard_governable_approval_columns()`, `enforce_append_only()` | Aplica a **TODOS** los roles, incluido `service_role` con `BYPASSRLS` e intentos de inyección de GUCs `request.jwt.claim.*`. | **Evidencia en `0012:19-66, 89-112`:** las funciones y triggers NO confían en claims JWT falsificables; comprueban primero la identidad real del principal PostgreSQL (`session_user <> 'service_role'`, `coalesce(current_setting('role', true), '') <> 'service_role'` y `current_user = 'service_role'`) antes de evaluar `auth.uid()` y `admin_profiles` (`SEC-20-05B`). |

### 6.2 Matriz de acceso por principal en `public.rundown_segments` (`SEC-20-14`)

| Principal | `SELECT` directo | `INSERT` / `UPDATE` / `DELETE` directo | `EXECUTE` en las 4 RPCs | Mecanismo determinante |
|---|---|---|---|---|
| **`PUBLIC`** | Sin entrada en `relacl` (`grantee = 0` = 0) | Sin entrada en `relacl` | Sin entrada en `proacl` | Capa 1 y Capa 2 ACL (`REVOKE ALL FROM PUBLIC`). |
| **`anon`** | **`42501`** (`permission denied for schema public`) | **`42501`** (`permission denied`) | **`42501`** (`permission denied`) | Capa 1 y Capa 2 ACL (`0012:82`). |
| **`service_role` (`BYPASSRLS`)** | **Permitido** vía `GRANT SELECT` (sin filtrado RLS por `BYPASSRLS`) | **`42501`** (`permission denied for table`) | **`42501`** (`permission denied for function`) | Capa 1 y Capa 2 ACL (RLS no aplica a `service_role`). |
| **`authenticated` sin admin activo / inactivo** | **0 filas** (Capa 3 RLS `USING`) | **`42501`** (`permission denied for table`, Capa 1 ACL) | **`42501`** (`current_admin_profile_id() IS NULL`, Capa 4) | Separación exacta Capas 1, 3 y 4. |
| **`authenticated` admin activo (SSR)** | **Permitido** (Capa 1 + Capa 3 RLS `is_active_admin() = true`) | **`42501`** (`permission denied for table`, Capa 1 ACL) | **Permitido** (Capa 2 + Capa 4 `current_admin_profile_id()`) | Escrituras 100 % centralizadas vía las 4 RPCs Top-Down. |

- **Frontera real de confianza de JWT en Supabase (`SEC-20-05B`):** sobre PostgREST, `request.jwt.claim.*` para `authenticated` solo es poblado por PostgREST tras validar la firma criptográfica del JWT; el riesgo real de falsificación de GUCs (`set_config('request.jwt.claim.*', ...)`) proviene de una conexión privilegiada con `service_role`, vector neutralizado determinísticamente por `session_user` / `current_user` / `current_setting('role', true)` en `0012:27-28, 50-51, 95`.

---

## 7. Columna aditiva `coverage_section_key` en `rundown_segments` (H-09)

```sql
ALTER TABLE public.rundown_segments
  ADD COLUMN coverage_section_key text
  CHECK (
    coverage_section_key IS NULL
    OR coverage_section_key IN (
      'nacional', 'queretaro', 'cdmx_edomex',
      'economia', 'internacional', 'sociedad_servicios'
    )
  );
```

---

## 8. RPCs de consistencia MVCC en PostgreSQL 17 y creación concurrente de guiones (4.1, 4.3, H-18, Bloque C)

### 8.1 `public.get_edition_handoff_consistent_snapshot` (4.1 / H-18 / Bloque C)

```sql
CREATE OR REPLACE FUNCTION public.get_edition_handoff_consistent_snapshot(
  p_edition_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public;
```

- **Mecanismo exacto de consistencia MVCC bajo PostgreSQL 17 y `READ COMMITTED` (Bloque C):**
  1. En PostgreSQL 17 bajo `ISOLATION LEVEL READ COMMITTED`, ejecutar múltiples sentencias `SELECT` independientes (tanto desde múltiples llamadas HTTP PostgREST como desde múltiples `SELECT` secuenciales dentro de una función `VOLATILE`) puede asignar snapshots MVCC distintos si otra transacción hace `COMMIT` entre una sentencia y la siguiente (*torn reads*).
  2. Por ello, `get_edition_handoff_consistent_snapshot(p_edition_id)` se diseña con **doble garantía estructural**:
     - Declarada **`STABLE`** (sin escrituras ni efectos secundarios), por lo que PostgreSQL 17 reutiliza el **único snapshot de la consulta invocadora** durante toda la ejecución de la función.
     - Tras la guarda de identidad (`IF public.current_admin_profile_id() IS NULL THEN RAISE EXCEPTION ... USING ERRCODE = '42501'; END IF;`), **toda la lectura multi-entidad** (`editions`, `rundown_segments`, `script_versions`, `editorial_approvals`, `characters`/`character_versions`/`character_initial_approvals`, `news_items`, `editorial_dossiers`/`versions`/`sources` con `excerpt`/`claims`/`evidences`, `dossier_verification_reports`, `editorial_update_proposals`, `editorial_corrections`, `studio_scenery_versions`) se ejecuta en **UNA ÚNICA sentencia `SELECT` basada en CTEs (`WITH ... SELECT jsonb_build_object(...)`)**.
  3. **Garantía exacta y límite honesto:** en PostgreSQL 17 bajo `READ COMMITTED`, una sola sentencia `SELECT` con CTEs lee todas las tablas contra **exactamente un (1) snapshot MVCC atómico**, haciendo imposible mezclar `rundown_segments` de `T1` con `editorial_approvals`, `script_versions`, DOC-06 o `editorial_dossier_sources` de `T2`. Si una revocación se confirma inmediatamente *después* de la lectura, el snapshot devuelto es internamente consistente en `T1`, y la compuerta de persistencia futura en US-021 (`persist_edition_handoff_snapshot()`, bajo `editions FOR UPDATE`) volverá a verificar la vigencia de las aprobaciones antes de persistir.
- **Validación SQL de `sources[].excerpt` (H-18):** dentro del mismo snapshot, si cualquier fuente referenciada tiene `excerpt IS NULL OR length(trim(excerpt)) = 0`, la función aborta con **`23514 INCOMPLETE_SOURCE_EXCERPT`**.
- **ACL:** `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ... TO authenticated;`.

### 8.2 `public.create_next_script_version` (4.3)

```sql
CREATE OR REPLACE FUNCTION public.create_next_script_version(
  p_edition_id uuid,
  p_expected_parent_version_id uuid,
  p_script_body jsonb,
  p_content_sha256 text,
  p_produced_by_job_id uuid DEFAULT NULL
)
RETURNS public.script_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public;
```

- **ACL:** `EXECUTE` exclusivo para `authenticated`; valida `current_admin_profile_id()` (`42501`).
- **Locks y comportamiento:** Nivel 1 `editions FOR UPDATE` → última versión `FOR UPDATE` → exige `v_latest.id IS NOT DISTINCT FROM p_expected_parent_version_id` (`23514 STALE_PARENT_SCRIPT_VERSION`) → marca previas `'superseded'` → inserta `vN+1` en `'awaiting_approval'` sin `approval_id` → `audit_events`.

---

## 9. Arquitectura propuesta de integridad del handoff en **US-021** y controles posteriores (H-16, H-17, H-19, Bloques D y E)

> [!IMPORTANT]
> **Delimitación estricta (Sección 3 / F-06):** toda esta Sección 9 queda **fuera de la futura migración `0020` de US-020**. Las tablas `edition_handoff_snapshots` y `edition_handoff_snapshot_invalidations`, el puntero `editions.active_handoff_snapshot_id` y el fencing/lease de `production_jobs` pertenecen a la **futura migración de US-021**; los puntos de control de entregables, paquetes y distribución pertenecen a **US-022 y posteriores**. US-020 conserva **47 tablas** (`0` tablas nuevas).

### 9.1 Identidad e integridad de `public.edition_handoff_snapshots` sin UUID cero (H-16 / Bloque D)

- **Esquema propuesto (append-only, `enforce_append_only()`):**
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `edition_id uuid NOT NULL REFERENCES public.editions(id) ON DELETE RESTRICT`
  - `script_version_id uuid NOT NULL REFERENCES public.script_versions(id) ON DELETE RESTRICT`
  - `proposal_approval_id uuid REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT`
  - `rundown_approval_id uuid NOT NULL REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT`
  - `script_approval_id uuid NOT NULL REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT`
  - `contract_version text NOT NULL CHECK (contract_version = 'EditionScriptHandoffV1')`
  - `handoff_sha256 text NOT NULL CHECK (public.is_valid_sha256(handoff_sha256))`
  - `payload jsonb NOT NULL`
  - `created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - **`CONSTRAINT uq_handoff_snapshots_id_edition UNIQUE (id, edition_id)`** *(habilita FK compuesta desde `editions` garantizando pertenencia a la misma edición)*
- **Eliminación definitiva del UUID cero (`00000000-...`) mediante `UNIQUE NULLS NOT DISTINCT` nativo de PostgreSQL 17:**
  ```sql
  CONSTRAINT uq_handoff_snapshots_approval_tuple
    UNIQUE NULLS NOT DISTINCT (
      edition_id,
      script_version_id,
      proposal_approval_id,
      rundown_approval_id,
      script_approval_id
    )
  ```
  - En PostgreSQL 17 (soportado nativamente desde PostgreSQL 15+), `UNIQUE NULLS NOT DISTINCT` trata dos tuplas con `proposal_approval_id IS NULL` (`daily_regular`) como idénticas sin ningún UUID centinela, mientras distingue propuestas distintas (`pa1` vs `pa2`) en ediciones especiales y permite crear una nueva generación `S2` tras una nueva aprobación **aunque contenido y `handoff_sha256` sean idénticos** (`UNIQUE (edition_id, handoff_sha256)` eliminada). *(Nota de portabilidad: solo si alguna vez se requiriera PG < 15, dos índices únicos parciales `WHERE proposal_approval_id IS NULL` y `WHERE proposal_approval_id IS NOT NULL` ofrecen la misma semántica sin UUID cero.)*
- **Garantías estructurales sobre `editions.active_handoff_snapshot_id` (Bloque D):**
  1. **Misma edición garantizada por FK compuesta en BD:**
     ```sql
     ALTER TABLE public.editions
       ADD COLUMN active_handoff_snapshot_id uuid NULL UNIQUE,
       ADD CONSTRAINT fk_editions_active_handoff_same_edition
         FOREIGN KEY (active_handoff_snapshot_id, id)
         REFERENCES public.edition_handoff_snapshots (id, edition_id)
         ON DELETE RESTRICT
         DEFERRABLE INITIALLY DEFERRED;
     ```
     *(Con `MATCH SIMPLE` por defecto, `active_handoff_snapshot_id IS NULL` es válido; cuando no es `NULL`, PostgreSQL impide a nivel de motor que apunte a un snapshot de otra edición.)*
  2. **Imposibilidad de apuntar a un snapshot invalidado:**
     - Trigger `guard_editions_active_handoff_snapshot()` (`BEFORE INSERT OR UPDATE OF active_handoff_snapshot_id ON public.editions`): si `NEW.active_handoff_snapshot_id IS NOT NULL` y `NOT public.is_handoff_snapshot_valid(NEW.active_handoff_snapshot_id)`, rechaza con **`23514 HANDOFF_SNAPSHOT_INVALIDATED`**.
     - Constraint trigger diferido (`AFTER INSERT ON public.edition_handoff_snapshot_invalidations DEFERRABLE INITIALLY DEFERRED`): verifica al `COMMIT` que `NOT EXISTS (SELECT 1 FROM public.editions WHERE active_handoff_snapshot_id = NEW.handoff_snapshot_id)` (`23514`), garantizando que ninguna invalidación deje vivo el puntero activo.
- **Algoritmo idempotente en `persist_edition_handoff_snapshot(...)` (bajo Nivel 1 `editions FOR UPDATE`):** busca por tupla `(edition_id, script_version_id, proposal_approval_id IS NOT DISTINCT FROM p_proposal_approval_id, rundown_approval_id, script_approval_id)`: (A) hallado, válido, igual hash y puntero activo coincidente → retorna `existing` idempotentemente; (B) hallado e invalidado → rechaza `23514 HANDOFF_SNAPSHOT_ALREADY_INVALIDATED`; (C) hallado con distinto hash → rechaza `23505 HANDOFF_PAYLOAD_CONFLICT`; (D) no hallado → exige `active_handoff_snapshot_id IS NULL` (`23514 ACTIVE_HANDOFF_SNAPSHOT_EXISTS`), inserta `S_new`, asigna `editions.active_handoff_snapshot_id = S_new.id` y registra `audit_events`.

### 9.2 Orden uniforme de locks e invalidación transaccional atómica (H-17 / Bloque E)

**Jerarquía uniforme obligatoria para TODOS los actores (invalidación, persistencia, reclamo de workers, `targeted_fix`, activación y promoción):**

```mermaid
flowchart LR
  L1["Nivel 1: public.editions (FOR UPDATE en persist/invalidate/revoke; FOR SHARE en workers/promoción)"] --> L2["Nivel 2: Entidad editorial/producción (script_versions | capsules | deliverable_versions — ORDER BY id ASC)"]
  L2 --> L3["Nivel 3: public.editorial_approvals (FOR UPDATE / INSERT)"]
  L3 --> L4["Nivel 4: edition_handoff_snapshots / invalidations"]
  L4 --> L5["Nivel 5: public.production_jobs (ORDER BY id ASC FOR UPDATE)"]
```

- **Función privada interna de invalidación (`US-021`):**
  ```sql
  CREATE OR REPLACE FUNCTION public.invalidate_active_edition_handoff_snapshot(
    p_edition_id uuid,
    p_revocation_approval_id uuid,
    p_reason_code text,
    p_reason text,
    p_actor_admin_id uuid
  )
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public;
  ```
  `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role;` (invocable únicamente desde `revoke_editorial_approval()`, `revoke_character_initial_approval()` y la RPC administrativa `halt_edition_handoff_snapshot()`).
- **Ejecución atómica en una sola transacción PL/pgSQL:** Nivel 0 (lookup inmutable `ORDER BY edition_id ASC`) → Nivel 1 `editions FOR UPDATE` → Nivel 2 entidad → Nivel 3 `editorial_approvals FOR UPDATE` + `'revoked'` → Nivel 4 `INSERT edition_handoff_snapshot_invalidations` + `UPDATE editions SET active_handoff_snapshot_id = NULL` → Nivel 5 `production_jobs ORDER BY id ASC FOR UPDATE` (cancela `queued`/`paused` con `HANDOFF_SNAPSHOT_INVALIDATED`; señaliza `running` en `error_code`/`checkpoint_payload`) → `audit_events`. Cualquier error (`42501`, `23503`, `23505`, `23514`, `40P01`, `55P03`) provoca **rollback completo**.

### 9.3 Actor responsable y firma completa de `persist_edition_handoff_snapshot` (F-04 / H-14)

- **Endpoint SSR:** `POST /api/admin/editions/[code]/production/start` (`authenticated` admin activo).
- **Firma completa (US-021):** `public.persist_edition_handoff_snapshot(p_edition_id uuid, p_script_version_id uuid, p_proposal_approval_id uuid, p_rundown_approval_id uuid, p_script_approval_id uuid, p_contract_version text, p_handoff_sha256 text, p_payload jsonb) RETURNS public.edition_handoff_snapshots` (`SECURITY DEFINER SET search_path = pg_catalog, public`).
- **Modelo sin contradicción `BYPASSRLS` (Sección 6):** `REVOKE ALL` en tablas + `GRANT SELECT` a `authenticated, service_role`; `GRANT EXECUTE` **solo** a `authenticated` (0 entradas `PUBLIC`); RLS `FOR SELECT TO authenticated USING (public.is_active_admin())` (solo aplica a `authenticated`, no a `service_role`); triggers `enforce_append_only()` y `guard_edition_handoff_snapshots_integrity()` aplican a todos los roles incluido `service_role`.

### 9.4 Protocolo de Fencing Token, Lease y 6 puntos de control contra promoción de workers obsoletos (H-19 / Bloque E)

- **Columnas aditivas de fencing y lease en `public.production_jobs` (propuesta US-021, análogo a `dispatch_fencing_token` de `0008`):**
  - `execution_fencing_token bigint NOT NULL DEFAULT 0` (monotónico por job; incrementado en cada reclamo).
  - `lease_expires_at timestamptz NULL` (renovado mediante heartbeat cooperativo).
  - `invalidation_acknowledged_at timestamptz NULL` (registrado cuando el worker detecta y reconoce la invalidación).
- **Flujo de fencing, lease, señalización, reconocimiento y rechazo:**
  1. **Reclamo (`claim_production_job` en US-021):** adquiere Nivel 1 `editions FOR SHARE` → verifica `is_handoff_snapshot_valid()` y `editions.active_handoff_snapshot_id = job.handoff_snapshot_id` → Nivel 5 `production_jobs FOR UPDATE` → incrementa `execution_fencing_token = execution_fencing_token + 1`, fija `worker_id`, `locked_at = now()`, `lease_expires_at = now() + p_lease_ttl`, `status = 'running'`.
  2. **Heartbeat / reconocimiento (`renew_production_job_lease` en US-021):** comprueba `execution_fencing_token = p_token` y `is_handoff_snapshot_valid()`. Si el token quedó obsoleto (`42501 STALE_FENCING_TOKEN`) o el snapshot fue invalidado, marca `invalidation_acknowledged_at = now()`, devuelve `cancel_required = true` y el worker descarta el trabajo local.
  3. **Distinción honesta (externo vs persistencia):**
     - *Procesamiento externo ya enviado (GPU/TTS/API de render):* **no puede detenerse físicamente desde PostgreSQL**; puede consumir cómputo descartable hasta cancelación cooperativa.
     - *Toda persistencia y promoción en BD:* **bloqueada determinísticamente en PostgreSQL** mediante **Nivel 1 `editions FOR SHARE`** + verificación de `execution_fencing_token` + `is_handoff_snapshot_valid()` + `editions.active_handoff_snapshot_id = v_snap_id` en los **6 puntos de control**:
       - **US-021:** (1) reclamo/reintento `production_jobs`, (2) `targeted_fix`/regeneración, (3) `guard_capsule_versions_insert()` en `capsule_versions`, (4) `guard_capsules_active_version()` en `capsules`.
       - **US-022 / Distribución:** (5) `guard_deliverable_versions_insert()` / ensamblado final en `deliverable_versions`, (6) `create_and_seal_approval_package()`, `guard_editorial_approval_insert()` y `guard_publications_rules()` en `approval_packages`, `deliverable_final` y `publications`.

---

## 10. Compuerta de validación obligatoria antes de aceptar cualquier futura migración `0020` (US-020)

1. Base vacía `0001..0020` en PostgreSQL 17 local sin errores ni warnings (47 tablas).
2. Auditoría SQL de US-020 (`us020_scripts_rundown_audit.sql`) en verde, incluyendo `SEC-20-05A`/`05B`, `SEC-20-13`/`14`, `REORD-20-09`/`10`, `HAND-20-18`/`22` y pruebas negativas AUD-04.
3. Las 21 pruebas de concurrencia real en 2 sesiones (`CONC-20-01`..`21`) + `HAND-20-12`/`22` en PostgreSQL 17 `READ COMMITTED`.
4. Actualización controlada de fixtures DML de `rundown_segments` en `phase_a_ring1.sql`, `phase_b_ring2.sql` y `us006_rls_security_audit.sql`, y regresión 100 % verde (`us006`, `us007`, `phase3_b1`, `us018`, `rls-audit.test.ts`, `npm run check`, `npm test`, `npm run build`).
5. Autorización expresa antes de cualquier cambio en Supabase remoto.
