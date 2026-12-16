# Dictamen de la ETAPA 1 — Cierre de diseño US-020

- **Fecha:** 2026-12-16
- **Emitido por:** arquitecto/coordinador del proyecto (revisión estática del repositorio en `main` = `0de2082`; migración `0020_scripts_and_rundown_editorial.sql`; `US-020-SPECIFICATION.md` v7.1; `US-020-ACCEPTANCE-TESTS.md`; `US-020-SQL-CHANGE-PROPOSAL.md`).
- **Alcance y límites de esta revisión:** lectura del código y de la documentación. **No ejecuté pruebas SQL ni de concurrencia**; me apoyo en los resultados reportados por los agentes y en el CI (ver `docs/evidence/etapa-0/README.md`). La auditoría independiente solicitada a Antigravity/Codex **no se obtuvo** (los agentes finalizaron antes de ejecutarla; el ticket queda en el Anexo A).
- **Estado de este documento:** propuesta; no vale como aprobación hasta que el propietario del producto lo firme (§5).

## 1. Veredicto frente al criterio de salida

> Criterio: *paquete v6 coherente; catálogo de pruebas sin duplicados ni referencias rotas; H-16..H-19 cerrados; aprobación de arquitectura.*

| Criterio | Resultado | Evidencia |
|---|---|---|
| Paquete coherente | **Cumple con correcciones documentales pendientes** | Versiones, tickets y referencias cruzadas coinciden entre spec, pruebas y SQL (ahora v7.1, base v7.0). Ver inconsistencias en §4. |
| Catálogo sin duplicados ni referencias rotas | **Cumple** | 158 IDs únicos (153 + 5 `CAT01-20`), 0 duplicados; la suma de los 16 dominios es 158; ningún ID citado en spec o SQL falta en el catálogo. |
| H-16..H-19 cerrados | **Cumple parcialmente** | H-18 cerrado e implementado. H-16, H-17 (parte de snapshots) y H-19 **cerrados solo en diseño** (§2). |
| Aprobación de arquitectura | **No cumple** | DEC-020-01..10 y PEND-20-01..03 siguen "pendiente de aprobación"; no hay ADR de US-020 ni acta. |
| Auditoría independiente (Antigravity/Codex) | **No cumple** | No se obtuvo informe. |

**Conclusión: la Etapa 1 NO cumple el criterio de salida al 100 %.** El diseño es sólido y coherente, pero faltan la aprobación formal, los ADR y la auditoría independiente, y tres de los cuatro hallazgos H están resueltos únicamente en el papel.

## 2. Hallazgos H-16..H-19

| ID | Estado real | Evidencia (archivo / método) |
|---|---|---|
| **H-18** `sources[].excerpt` | **Cerrado e implementado en US-020** | Tres capas: `CHECK (length(trim(excerpt)) > 0)` en `editorial_dossier_sources` (`0013`); `get_edition_handoff_consistent_snapshot` aborta con `INCOMPLETE_SOURCE_EXCERPT` (presente en `0020`); validador de `ScriptBodyV1` en `src/lib/scripts` con igualdad exacta contra BD. |
| **H-16** identidad, unicidad e idempotencia de snapshots | **Cerrado en diseño; no implementado** | `edition_handoff_snapshots`, `UNIQUE NULLS NOT DISTINCT`, FK compuesta y `persist_edition_handoff_snapshot()` aparecen **solo en `docs/`** (0 coincidencias en `0020`, `supabase/` y `src/`). Se persisten en US-021 según la spec. |
| **H-17** invalidación y revocación atómica | **Parcial** | `revoke_editorial_approval` revierte compuertas en una transacción con bloqueos por niveles (`editions` → `script_versions` → `editorial_approvals`; las ramas de escenario/guion son alternativas de un `IF`, sin bloqueos cruzados). No existen invalidación de snapshots ni cancelación/señalización de workers: no hay snapshots ni workers todavía. |
| **H-19** puntos de control y fencing | **Cerrado en diseño; no implementado** | `execution_fencing_token`, `lease_expires_at`, `invalidation_acknowledged_at`, `is_handoff_snapshot_valid`, `active_handoff_snapshot_id`: 0 coincidencias en `0020`. Los 6 puntos de control pertenecen a US-021 y US-022+. |

**Riesgo operativo actual: bajo.** Hoy ningún worker publica resultados; el riesgo se materializa cuando se construya la producción (US-021/US-022).

**Reclasificación propuesta:** H-16, H-17 (snapshots/jobs) y H-19 pasan a **"cerrado en diseño; requisito bloqueante de entrada de US-021"**: no se podrá iniciar la implementación de producción/handoff persistido sin esos controles y sus pruebas (HAND-20-19..21 y 23, hoy diferidas).

## 3. Controles de seguridad verificados en `0020`

- 13 funciones; las 11 `SECURITY DEFINER` expuestas como RPC fijan `search_path` y validan identidad (`is_active_admin()` o `current_admin_profile_id()`). Catálogo remoto: `FORCE RLS = false` en las 47 tablas, por lo que **cada RPC debe validar identidad y permisos por sí mismo** (lo hace).
- `EXECUTE` de las 22 funciones `SECURITY DEFINER`: ninguna para `PUBLIC` ni `anon`; 3 solo `postgres`; 10 `postgres`+`authenticated`; 9 además `service_role`.
- Sin políticas `FOR ALL`; RLS activa en las 47 tablas de `public`.
- Concurrencia reportada: 23/23 escenarios (`CONC-20-01..21`, `HAND-20-12`, `HAND-20-22`), 0 deadlocks (reproducido en local por el Agente A; **no reproducido por el arquitecto**).

## 4. Inconsistencias documentales a corregir

1. `US-020-SPECIFICATION.md`: `PEND-20-05` (autorizar implementación) figura "**NO autorizada**" y las DEC/`PEND-20-01..03` "Pendiente de aprobación", mientras el encabezado v7.1 dice "Implementada y validada" y la migración está en `main` y en el remoto.
2. `US-020-ACCEPTANCE-TESTS.md` §6: "pruebas técnicas implementadas: 0 / ejecutadas: 0", frente al encabezado v7.1 (suites en verde).
3. La auditoría externa se atribuye a "ChatGPT" en los documentos, pero el plan exige Antigravity/Codex.
4. El Plan Maestro v1.0 parte de una línea base obsoleta (SHA `be34c59`, "v5/v6, ejecución pendiente"); ver `PLAN-MAESTRO-v1.1-CAMBIOS.md`.
5. La implementación de US-020 (migración `0020`, UI, endpoints) se integró y aplicó en remoto estando la autorización AG-020-06 limitada a lectura/documentación. Regularizar con el acta de §5.

## 5. Acciones para cerrar la Etapa 1 al 100 %

| # | Acción | Responsable | Nivel |
|---|---|---|---|
| 1 | Auditoría independiente de `0020`/spec/RPC (Anexo A), por un agente distinto del que implementó (Codex u otro) | Propietario → agente revisor | N0/N1 |
| 2 | Aprobar o rechazar DEC-020-01..10 y PEND-20-01..03 (ADR-0002..0004 propuestos en `docs/architecture/`) | Propietario | — |
| 3 | Ratificar formalmente (acta) lo ya implementado y aplicado en remoto, o decidir reversa | Propietario | N3 |
| 4 | Corregir las inconsistencias de §4 | Arquitecto → PR | N2 |
| 5 | Registrar la reclasificación de H-16/H-17/H-19 como requisitos bloqueantes de entrada de US-021 | Arquitecto | N2 |

## 6. Firma de aprobación (propietario del producto)

| Decisión | Aprobado / Rechazado | Fecha | Observaciones |
|---|---|---|---|
| Reclasificación H-16/H-17/H-19 | | | |
| ADR-0002 (RPC de rundown) | | | |
| ADR-0003 (límite US-020/US-021 y handoff) | | | |
| ADR-0004 (gobernanza de agentes y migraciones) | | | |
| Ratificación de US-020 implementada | | | |

---

## Anexo A — Ticket de auditoría independiente (autocontenido; N0 + N1 solo local)

```
Alcance: auditoría INDEPENDIENTE y adversarial de US-020. Lectura del repo y
ejecución SOLO contra Supabase local. Prohibido: modificar archivos del repo,
tocar el remoto, commit/push. Toda prueba destructiva va dentro de
BEGIN ... ROLLBACK.

Material: docs/product/US-020-SPECIFICATION.md, US-020-ACCEPTANCE-TESTS.md,
docs/architecture/US-020-SQL-CHANGE-PROPOSAL.md,
supabase/migrations/0020_scripts_and_rundown_editorial.sql,
supabase/tests/us020_*, src/lib/scripts/**, rutas API de US-020.

Para H-16..H-19 emite veredicto CERRADO / CERRADO CON RESERVAS / ABIERTO con
evidencia (archivo:línea, consulta y resultado). Contrasta con la tabla del §2
de este dictamen y discrepa si procede.
Además: (1) revisa los 11 RPC SECURITY DEFINER: identidad, search_path, GRANTs y
qué ocurre si un usuario autenticado NO admin los invoca; (2) prueba de
mutación: para 5 pruebas críticas del catálogo, quita el control que protegen
dentro de una transacción con rollback y confirma que la prueba FALLA, y
reporta falsos verdes; (3) compara los 158 IDs del catálogo con las suites
reales (IDs declarados sin prueba ejecutable).
Entrega: tabla de hallazgos (severidad, evidencia, propuesta), sin corregir
nada y sin secretos ni rutas locales de usuario.
```
