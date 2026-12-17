# ADR-0003 — Límite US-020 / US-021 y contrato de handoff

- **Estado:** Aceptado por el propietario · **Fecha de aprobación:** 2026-12-17 · **Fecha del ADR:** 2026-12-16
- **Relacionado:** H-16..H-19, DEC-020, PEND-20-02, `docs/governance/ETAPA-1-DICTAMEN.md`

## Contexto
US-020 prepara guion y escaleta para producción. La integridad del handoff (identidad, unicidad, invalidación, fencing) exige persistencia y workers, que no existen aún.

## Decisión
1. **US-020** construye y valida `EditionScriptHandoffV1` en un único snapshot consistente (`get_edition_handoff_consistent_snapshot`, `STABLE`, CTE único) con validación multicapa de `sources[].excerpt` (H-18). No persiste snapshots.
2. **US-021** persiste el snapshot (`edition_handoff_snapshots`, `UNIQUE NULLS NOT DISTINCT (edition_id, script_version_id, proposal_approval_id, rundown_approval_id, script_approval_id)`, `UNIQUE (id, edition_id)`, FK compuesta `editions(active_handoff_snapshot_id, id)`), invalida de forma atómica (`invalidate_active_edition_handoff_snapshot()`, orden uniforme de locks `editions` → entidad → aprobaciones → snapshots → `production_jobs`) y aplica fencing (`execution_fencing_token`, `lease_expires_at`, `invalidation_acknowledged_at`).
3. **Requisito bloqueante:** US-021 no inicia implementación de producción sin estos controles y las pruebas HAND-20-19..21 y 23 (hoy diferidas).
4. Los 6 puntos de control de vigencia antes de operaciones irreversibles se reparten entre US-021 y US-022+; US-020 no absorbe tablas ni responsabilidades de orquestación.

## Consecuencias
- (+) Frontera clara; H-16, H-17 (snapshots) y H-19 quedan trazados como requisitos de entrada.
- (−) Hasta US-021 no hay protección contra resultados obsoletos de workers (no hay workers).
