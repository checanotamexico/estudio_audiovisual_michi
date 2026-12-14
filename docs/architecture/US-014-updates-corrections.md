# US-014 — Actualizaciones y correcciones (+ Cierre técnico de Fase 2)

- **Historia:** US-014 — Actualizaciones y correcciones (Fase 2: Redacción digital semiautomatizada)
- **Módulo:** Expediente editorial / Actualizaciones (`/admin/expedientes/[id]`)
- **Referencias PRD:** FR-22, FR-15, FR-21
- **Rama:** `feature/us-014-updates-corrections`
- **Versión de prompt / motor:** `us014-updates-v1.0.0` / `update-monitor-v1.0.0`

---

## 1. Principios rectores y límites de alcance

1. **Monitoreo sin auto-aplicación:** cuando aparece información nueva relevante sobre una noticia monitoreada (`selected_approved`, `scripted`, `produced`, `published`), el agente genera una `PropuestaCorreccion` con evidencia (fuente, URL, `hora_consulta`), diff comparativo e impacto sobre publicaciones/versiones, pero **nunca aplica el cambio sin aprobación expresa del administrador**.
2. **Versionado inmutable (FR-15):** al aprobarse la corrección, se crea una nueva versión (`v(N+1)`) en `editorial_dossier_versions` conservando intactas todas las versiones anteriores y las evidencias originales, y se vincula a `editorial_corrections` y `audit_events` con el actor humano que aprobó.
3. **Descarte trazable de cambios irrelevantes:** si la actualización cae por debajo del umbral de relevancia configurable (`min_relevance_score = 45` en política `v1`), se registra como `descartada_irrelevante` con `dismissal_reason` explícito.
4. **Fuera de alcance respetado:** **no** republica automáticamente en plataformas externas (sujeta a aprobación final US-008 / FR-17/FR-19) y **no** responde a comentarios de audiencia (FR-23).

---

## 2. Modelo de datos incremental (`0019_editorial_updates_and_corrections.sql`)

Sin modificar migraciones históricas `0001`–`0018`:

1. **`public.editorial_update_monitor_policies`**: umbral configurable versionado e inmutable (`min_relevance_score`, `monitored_lifecycle_statuses`, `auto_flag_source_corrections`, `change_reason`, `created_by`, semilla `v1` activa).
2. **`public.editorial_update_proposals`**: registro trazable de `PropuestaCorreccion` vinculada al expediente y a la noticia, con `before_snapshot`, `proposed_after_snapshot`, `diff_entries`, `affected_publications`, `affected_versions_summary`, proveedor/modelo/costo (FR-29) y cierre único de decisión (`decided_by_admin_id`, `decided_at`, `applied_version_id`, `editorial_correction_id`).
   - Trigger `trg_editorial_update_proposals_guard`:
     - Bloquea `DELETE`.
     - Bloquea insertar una propuesta ya `'aprobada_y_aplicada'` o `'rechazada'`.
     - Bloquea `UPDATE` desde `service_role` (un worker/IA nunca aprueba ni aplica correcciones).
     - Impide alterar evidencias, diff o snapshots originales tras la detección.
     - Exige transición única desde `'propuesta'` por administrador humano activo.

### Seguridad y RLS (US-006)
- `ENABLE ROW LEVEL SECURITY` en ambas tablas (**47/47 tablas** en `public` con RLS).
- Cero políticas `FOR ALL`, cero políticas `DELETE`, cero permisos a `anon`/`PUBLIC` (**48/48 SELECT `anon` denegados con `42501`**).
- Triggers con `SET search_path = pg_catalog, public` y `REVOKE ALL ON FUNCTION`.
- Cero uso de `createSupabaseAdminClient` o `SUPABASE_SERVICE_ROLE_KEY`.

---

## 3. Rutas, acciones y UI (`/admin/expedientes/[id]`)

- **Motor y contrato JSON `PropuestaCorreccion`:** `src/lib/dossier/updates.ts`
- **Servicio servidor (SSR + RLS):** `src/lib/dossier/updates-server.ts`
- **APIs protegidas:**
  - `POST /api/admin/dossiers/[id]/updates`: evalúa actualización, calcula diff, lista publicaciones multicanal afectadas y registra `propuesta` o `descartada_irrelevante`.
  - `POST /api/admin/dossiers/[id]/updates/[proposalId]/decide`: aprueba (crea `v(N+1)` + `editorial_corrections`) o rechaza (conserva versión previa).
  - `GET/POST /api/admin/dossiers/update-policy`: consulta y versiona el umbral de relevancia.
- **UI (`/admin/expedientes/[id]` → pestaña *Versiones, Actualizaciones y Correcciones*):**
  - Panel US-014 con evaluación de actualizaciones entrantes, configurador versionado de umbral, tarjetas con **comparativo Antes / Después** por campo, lista de **publicaciones afectadas por canal** (YouTube, TikTok, Instagram, etc.), y botones de aprobación/rechazo humano con registro visible del aprobador.

---

## 4. Cierre de Fase 2 — Redacción digital semiautomatizada

| Historia | Estado | Evidencia principal |
| --- | --- | --- |
| **US-010** Investigación y recopilación | Completada (PR #22, migración `0014`) | 5 coberturas, `NoticiaRaw`, deduplicación, `hora_consulta`, tolerancia a fallos y reanudación |
| **US-011** Evaluación editorial | Completada (PR #32, migración `0015`) | 7 dimensiones, pesos versionados, benchmark `>= 80%`, `baja_confiabilidad`, bandeja priorizada |
| **US-012** Verificación de fuentes | Completada (PR #33, migración `0016`) | `ReporteVerificacion`, `>= 2` fuentes independientes, validación de enlaces, inconsistencias por severidad |
| **US-013** Control sin relleno | Completada (PR #34, migración `0017`) | Alerta `cobertura insuficiente`, `contexto`/`seguimiento`/`servicio_publico`, reducción/redistribución sujeta a aprobación |
| **US-014** Actualizaciones y correcciones | Completada (migración `0019`) | `PropuestaCorreccion`, comparativo Antes/Después, publicaciones multicanal afectadas, aprobación → nueva versión |

- **Demo automatizada end-to-end de Fase 2:** [phase2-e2e-demo.test.ts](file:///c:/estudio_audiovisual_michi/src/lib/editorial/phase2-e2e-demo.test.ts) cubre las 5 coberturas y 3 expedientes completos (verificada, con inconsistencia, publicada en múltiples canales con actualización posterior) más sección vacía sin relleno, verificando que ninguna decisión se ejecuta sin aprobación expresa del administrador.
