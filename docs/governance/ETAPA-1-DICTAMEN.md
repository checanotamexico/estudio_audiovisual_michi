# Dictamen de la ETAPA 1 — Cierre de diseño US-020 (v3)

- **Fecha:** 2026-12-17 · **Versión:** 3 (sustituye a la v2, que queda en el historial de Git).
- **Emitido por:** arquitecto/coordinador del proyecto.
- **Base:** `main` en `c7c70f9`; migraciones `0001`–`0022`.

## 1. Veredicto

**La Etapa 1 CUMPLE su criterio de salida**, con el alcance y la reclasificación aprobados por el propietario el 2026-12-17.

Este dictamen no autoriza nuevas operaciones N3 ni declara operativas las funciones diferidas.

| Criterio | Resultado | Sustento |
|---|---|---|
| Paquete coherente | Cumple | Estados de ADR, DEC y PEND actualizados (PR #44 y #54). |
| Catálogo sin duplicados ni referencias rotas | Cumple | 158 IDs: 121 ejecutables, 30 agrupados y 7 diferidos (`docs/evidence/etapa-1/test-matrix.md`). |
| H-16..H-19 | Cumple según reclasificación | H-16, H-17 y H-19: cerrados en diseño; requisito de entrada de US-021. H-18: cerrado para US-020 (`HAND-20-18b`). |
| Aprobación de arquitectura | Otorgada | ADR-0002..0004, DEC-020-01..10, PEND-20-01 y PEND-20-03 aprobados. |
| Auditoría independiente | Obtenida, con límites | AG-020-AUD (Codex), anterior a las correcciones del PR #44. |

## 2. Condición de la ratificación de US-020 (PEND-20-05): CUMPLIDA

La comparación posterior a `0021` encontró objetos creados a mano que no estaban en el repositorio. Se corrigieron con `0021` y `0022`.

Verificación final del 2026-12-17, ejecutada por el propietario contra el proyecto remoto:

- **Funciones de `public`:** 71 en remoto y 71 calculadas desde `main`. Coinciden nombre, número de argumentos, cuerpo (ignorando espacios y saltos de línea) y modo `SECURITY DEFINER`/`INVOKER`.
- **`supabase db diff --schema public`:** tras `0022`, el filtro por sentencias `CREATE`, `DROP`, `ALTER`, `GRANT` y `REVOKE` no mostró ninguna distinta de `CREATE OR REPLACE FUNCTION`.
- **`publications`:** disparadores `trg_publications_rules` y `trg_publications_updated_at`; sin la función ni el tipo manuales consultados.

## 3. Límites de la verificación

- La comparación cubre el esquema `public`. No cubre `auth`, `storage` ni la configuración del proyecto.
- En esta ronda no se repitió la comparación completa de privilegios de la Etapa 0; `db diff` puede no detectar todas las diferencias de permisos.
- Las 12 suites SQL y la concurrencia (23/23) se ejecutaron en local y las reportó Codex; el arquitecto no las volvió a ejecutar.
- Las mutaciones sobre H-16 y H-17 no son posibles hasta que existan sus controles en US-021.
- `0021` se aplicó sin respaldo previo. Antes de `0022` se generaron respaldos de esquema y datos fuera del repositorio; no se probó su restauración.

## 4. Pendientes que no bloquean este cierre

| Pendiente | Responsable |
|---|---|
| Confirmar `Local PostgreSQL migration validation` como check obligatorio de `main` (no verificado). | Propietario |
| Revocar las credenciales de agentes que ya terminaron (ADR-0004). | Propietario |
| Restringir la sesión del CLI de Supabase al trabajo del propietario. | Propietario |
| Revisar consumidores externos antes de cambios remotos (PEND-20-03). | Propietario / arquitecto |
| Segundo administrador (AG-ADM-001). | Codex / propietario |
| Renderizado, publicación, alertas y registro de costos (FR-29), desactivados. | Tickets posteriores |

## 5. Decisiones del propietario (2026-12-17)

| Decisión | Resultado |
|---|---|
| Reclasificación H-16..H-19 | Aprobada |
| ADR-0002, ADR-0003 y ADR-0004 | Aprobados |
| DEC-020-01..10, PEND-20-01 y PEND-20-03 | Aprobados |
| Ratificación retroactiva de US-020 | Aprobada con condición; condición cumplida (§2) |
