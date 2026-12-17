# Dictamen de la ETAPA 1 — Cierre de diseño US-020 (v2)

- **Fecha:** 2026-12-16 · **Versión:** 2 (sustituye a la v1; incorpora la auditoría independiente de Codex).
- **Emitido por:** arquitecto/coordinador del proyecto.
- **Fuentes:** revisión estática propia (`main`, migración `0020`, `US-020-SPECIFICATION.md` v7.1, catálogo de pruebas, propuesta SQL) + **auditoría independiente AG-020-AUD de Codex** (agente distinto del implementador; ejecución local en PostgreSQL 17) + evidencia de la Etapa 0.
- **Estado:** el propietario registró en §7 sus aprobaciones del 2026-12-17. Este cambio actualiza el registro del dictamen v2; no constituye ni emite un dictamen v3. La ratificación de US-020 conserva una condición post-0021 pendiente.
- **Guardar el informe completo de Codex** como `docs/evidence/etapa-1/AG-020-AUD-codex.md` (sustituir sus rutas locales por rutas relativas al repo antes de commitear).

## 1. Veredicto frente al criterio de salida

> Criterio: *paquete v6 coherente; catálogo de pruebas sin duplicados ni referencias rotas; H-16..H-19 cerrados; aprobación de arquitectura* (+ auditoría independiente solicitada en la etapa).

| Criterio | Resultado | Evidencia |
|---|---|---|
| Paquete coherente | **Cumple con correcciones documentales pendientes** | Referencias cruzadas coherentes; contradicciones de estado en §5 (confirmadas por ambos revisores). |
| Catálogo sin duplicados ni referencias rotas | **Cumple** | 158 IDs únicos (arquitecto y Codex coinciden). **Matiz:** solo 48 IDs figuran literalmente en suites ejecutables; el resto se agrupa en rangos o pruebas agregadas y 7 están diferidos (`HAND-20-15..17`, `19..21`, `23`). |
| H-16..H-19 cerrados | **No cumple como "cerrados e implementados"** | La clasificación aprobada en §7 es H-16/H-17/H-19 cerrados en diseño (implementación requisito de entrada US-021); H-18 cerrado en US-020 con HAND-20-18b (PR #44). |
| Auditoría independiente | **Obtenida, con límites** | Codex coincide en lo esencial. No completó las pruebas de mutación ni las pruebas negativas por RPC (§6). |
| Aprobación de arquitectura | **Aprobada con condición pendiente** | El propietario aprobó DEC-020-01..10, PEND-20-01/03 y ADR-0002..0004 el 2026-12-17. PEND-20-05 conserva la comparación post-0021 pendiente; ver §7. |

**Conclusión: la Etapa 1 NO cumple el criterio de salida al 100 %.** El diseño es coherente y el alcance efectivamente implementado de US-020 tiene evidencia técnica local (`npm run check` 25 archivos/177 pruebas; concurrencia 23/23; suites SQL con avisos de éxito). La aprobación formal se registró en §7; la comparación post-0021 sigue pendiente y esta actualización no vuelve a emitir el dictamen ni declara cumplido el criterio global de salida.

## 2. Hallazgos H-16..H-19 (contraste de ambas revisiones)

| ID | Arquitecto (v1) | Codex | **Veredicto final** |
|---|---|---|---|
| H-16 identidad/unicidad/idempotencia de snapshots | Cerrado solo en diseño | Cerrado solo en diseño | **CERRADO SOLO EN DISEÑO.** `edition_handoff_snapshots`, `UNIQUE NULLS NOT DISTINCT` y `persist_edition_handoff_snapshot()` no existen en `0020`; solo en la propuesta §9.1. Abierto técnicamente hasta US-021 (`HAND-20-19` diferido). |
| H-17 invalidación/revocación atómica | Parcial | Cerrado solo en diseño | **CERRADO SOLO EN DISEÑO** (adopto el criterio de Codex). Existe reversión transaccional de compuertas en `revoke_editorial_approval`, pero **no** la invalidación de snapshots ni la cancelación de jobs que define H-17 (`edition_handoff_snapshot_invalidations`, `invalidate_active_edition_handoff_snapshot()` ausentes). `HAND-20-20` diferido. |
| H-18 `sources[].excerpt` | Cerrado e implementado | Parcial | **CERRADO para US-020** según aprobación del propietario (2026-12-17). La prueba SQL `HAND-20-18b` relaja el CHECK dentro de la transacción, fuerza el excerpt inválido y confirma que `get_edition_handoff_consistent_snapshot()` rechaza con `INCOMPLETE_SOURCE_EXCERPT` (`23514`) (`supabase/tests/us020_scripts_rundown_audit.sql`, PR #44). US-021 debe revalidar al persistir el snapshot. |
| H-19 puntos de control y fencing | Cerrado solo en diseño | Cerrado solo en diseño | **CERRADO SOLO EN DISEÑO.** Sin `execution_fencing_token`, `lease_expires_at`, `invalidation_acknowledged_at` ni puntos de control en `0020`/código. `HAND-20-21` y `23` diferidos. |

**Reclasificación aprobada el 2026-12-17:** H-16, H-17 y H-19 → *"cerrado en diseño; requisito de entrada de US-021"*; H-18 → *"cerrado para US-020"* con evidencia HAND-20-18b. Riesgo operativo hoy: bajo (no hay workers que publiquen).

## 3. Controles de seguridad

- `0020` revoca `EXECUTE` a `PUBLIC`, `anon`, `authenticated` y `service_role` y concede a `authenticated` exactamente **8 RPC**: `record_editorial_decision`, `revoke_editorial_approval`, `create_edition_rundown_segment`, `update_edition_rundown_segment`, `delete_edition_rundown_segment`, `reorder_edition_rundown_segments`, `get_edition_handoff_consistent_snapshot` y `create_next_script_version` (verificado por el arquitecto en `0020` l. 2548–2577). *Corrección:* mi v1 hablaba de "11 RPC"; incluía funciones auxiliares y de guarda.
- Todas con `SECURITY DEFINER` y `search_path` fijo; las administrativas validan `current_admin_profile_id()`. Con `FORCE RLS = false`, **la validación de identidad dentro de cada RPC es la única barrera** y debe probarse.
- **Brecha (A-1):** la suite invoca con usuario no admin solo `delete_edition_rundown_segment` y `get_edition_handoff_consistent_snapshot`; faltan las otras 6.
- Sin políticas `FOR ALL`; RLS en las 47 tablas de `public`; catálogo remoto = local (sin deriva).

## 4. Concurrencia y locks

Sin inversión de bloqueos en las rutas de `0020`: edición (`editions` → `rundown_segments`/`script_versions`) y `revoke_editorial_approval` con ramas alternativas (escenario, edición, guion). 21 pruebas `CONC-20-01..21` sin deadlocks. El orden uniforme extendido de la sección 9 de la propuesta (snapshots, `production_jobs`) **no existe aún** y deberá revalidarse en US-021.

## 5. Hallazgos nuevos y correcciones

| ID | Sev. | Hallazgo | Acción propuesta |
|---|---|---|---|
| A-1 | Alta | Faltan pruebas negativas con claims no-admin para 6 de las 8 RPC | Añadirlas (`SET LOCAL ROLE authenticated` + claims no-admin), separadas de las de ACL |
| A-2 | Media | `HAND-20-18` etiquetada "capa BD/RPC" prueba solo el CHECK | Separar la prueba del CHECK de la de la RPC y corregir la afirmación de cobertura |
| A-3 | Media | `supabase test db`/`pg_prove` falla ("No plan found") porque las suites son scripts con `NOTICE`, no TAP | Definir un runner con resultado formal (`psql -v ON_ERROR_STOP=1`, código de salida) y documentarlo |
| A-4 | **Alta** | **El CI no ejecuta las suites SQL ni la prueba de concurrencia.** `ci.yml` corre lint, typecheck, Vitest y build; `supabase-migrations.yml` solo aplica migraciones (`supabase db reset`) y únicamente en PR que tocan `supabase/**`. Las pruebas de RLS/ACL/RPC/concurrencia son hoy **manuales** (hallazgo del arquitecto; refuerza G-4) | Añadir un job de CI que levante Supabase local, aplique migraciones y ejecute todas las suites con el runner de A-3 y la concurrencia; hacerlo check obligatorio |
| A-5 | Media | Matriz ID → archivo → aserción inexistente; 48/158 IDs literales; cobertura "agregada" no documentada | Crear la matriz y distinguir "agrupado" de "diferido" |
| A-6 | Media | No se ejecutaron pruebas de mutación (no hay harness) | Diseñar el harness (transacción con rollback) y ejecutar al menos 5 mutaciones sobre H-16/H-17/H-18 |
| D-1 | Alta | Contradicciones documentales: encabezado v7.1 "Implementada y validada" vs DEC/`PEND-20-01/02/05` pendientes ("NO autorizada", l. 63–70 y 407–411); la §6 del catálogo dice que AG-020-07 fue solo documental (l. 352) mientras el encabezado afirma validación técnica; auditoría externa atribuida a "ChatGPT" | Sincronizar los tres documentos y registrar esta auditoría como la independiente |
| D-2 | Baja | `AGENTS.md` en `main` sin los ajustes del paquete; archivos temporales y rutas locales con usuario en el repo público | PR de corrección (ya entregado al propietario) |

## 6. Limitaciones de la evidencia

- Codex no ejecutó `supabase db reset` (habría destruido el estado de una base local activa; decisión correcta) ni las pruebas de mutación, ni las pruebas negativas por RPC. Trabajó en la rama `docs/etapa-0-1-gobernanza`, no en `main`.
- El arquitecto no ejecutó pruebas; verificó por lectura de código, y comprobó en el repo las afirmaciones de Codex sobre `HAND-20-18`, los `GRANT` de `0020` y el contenido de los workflows.
- Ningún revisor validó H-16/H-17/H-19 en ejecución: no están implementados.

## 7. Plan de cierre y firma del propietario

**Acciones (cierre al 100 %):**
1. Ticket de regularización de US-020 (N1/N2, lo implementa **Codex**; lo revisa el arquitecto, porque quien implementa no revisa): A-1, A-2, A-3, A-4, A-5, A-6 y D-1.
2. **Registrado el 2026-12-17:** aprobación de ADR-0002..0004, DEC-020-01..10, PEND-20-01 y PEND-20-03 en la tabla de §7. La revocación de credenciales indicada por ADR-0004 queda como acción N3 pendiente del propietario.
3. **Registrado con condición:** ratificación retroactiva de US-020; repetir la comparación del esquema remoto contra el repo tras 0021. La condición sigue pendiente.
4. La emisión de un dictamen v3 queda fuera de esta actualización y no se realiza aquí.

| Decisión | Aprobado / Rechazado | Fecha | Observaciones |
|---|---|---|---|
| H-16/H-17/H-19 cerrados en diseño como requisito de entrada de US-021; H-18 cerrado para US-020 | Aprobado | 2026-12-17 | H-18: HAND-20-18b (`supabase/tests/us020_scripts_rundown_audit.sql`, PR #44) comprueba que la RPC rechaza el excerpt inválido con `INCOMPLETE_SOURCE_EXCERPT` (23514). La revalidación al persistir sigue correspondiendo a US-021. |
| ADR-0002 (RPC de rundown) | Aprobado | 2026-12-17 | Estado actualizado a Aceptado en el ADR. |
| ADR-0003 (límite US-020/US-021 y handoff) | Aprobado | 2026-12-17 | Estado actualizado a Aceptado en el ADR. |
| ADR-0004 (gobernanza de agentes y migraciones) | Aprobado | 2026-12-17 | Estado actualizado a Aceptado. La revocación efectiva de credenciales de agentes concluidos queda como acción operativa pendiente del propietario; este PR N2 no la ejecuta ni la acredita. |
| DEC-020-01..10, PEND-20-01 y PEND-20-03 | Aprobados | 2026-12-17 | Los estados técnicos se conservan. PEND-20-03 mantiene la revisión obligatoria de consumidores externos antes de cualquier cambio remoto. |
| Ratificación retroactiva de US-020 (PEND-20-05) | Aprobada con condición | 2026-12-17 | Repetir la comparación del esquema remoto contra el repo tras 0021. **Condición pendiente; no se declara cumplida.** |

La aprobación de diseño y la ratificación condicionada no declaran cumplido el criterio de salida de Etapa 1 ni sustituyen la verificación post-0021. La siguiente emisión del dictamen queda fuera de este cambio.
