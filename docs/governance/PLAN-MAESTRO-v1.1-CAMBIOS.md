# Plan Maestro de cierre — cambios de v1.0 a v1.1

- **Fecha:** 2026-12-16 · **Base:** Plan Maestro v1.0 (2026-12-15) · **Naturaleza:** planificación; no autoriza implementación, migraciones, merge ni despliegues.

## 1. Línea base (sustituye la tabla de la sección 3)
| Elemento | v1.0 | v1.1 (verificado) |
|---|---|---|
| `main` | `be34c59` (reportado) | `0de2082` (PR #38); verificado: sin PR abiertos ni ramas sin fusionar |
| Historias | US-001, 002, 003, 005–008, 010–018 | Además US-020 (PR #36, #38). **US-004 y US-009: descartadas.** US-019: definida (animación y sincronización labial, FR-06), 0 % implementada |
| US-020 | "diseño v5, H-16..H-19 abiertos" | Spec v7.1, migración `0020` en `main` y en remoto; H-18 cerrado e implementado; H-16/H-17/H-19 cerrados **en diseño** (requisitos de entrada de US-021) |
| Supabase remoto | sin verificar | Migraciones `0001`–`0020` = repo (20/20); catálogo `public` sin deriva (hash global `0afdfdd5…6b73`) |
| Vercel | sin verificar | Producción en `0de2082`; `SUPABASE_SERVICE_ROLE_KEY` eliminada y claves de IA solo en producción (efectivo con el siguiente despliegue) |
| Protección de `main` | sin verificar | PR + CI + `enforce_admins`, 0 aprobaciones; repo público |

## 2. Etapas
- **Etapa 0:** cerrada (evidencia en `docs/evidence/etapa-0/`).
- **Etapa 0.5 (nueva) — Endurecimiento de gobernanza:** revocar credenciales de los agentes; `Supabase Migration Validation` como check obligatorio; workflow de migraciones con aprobación; base separada para previews; ADR-0004.
- **Etapa 1:** **no cumple el criterio al 100 %**; ver `ETAPA-1-DICTAMEN.md` (faltan auditoría independiente, ADR aprobados y acta). Pasa a "regularización".
- **Etapa 2:** US-020 está implementada; su cierre queda condicionado a la regularización de la Etapa 1 (no se vuelve a implementar).
- **Etapa 3 (US-021):** prerrequisitos explícitos H-16, H-17 (snapshots/jobs) y H-19 con pruebas HAND-20-19..21 y 23.
- **Etapa 4:** incorpora **US-019** (adaptador de animación, sincronía labial, ADR del proveedor de animación) y el worker desacoplado fuera de Vercel, además de US-022.
- **Etapa 5:** el ADR de US-016 puede estar parcialmente resuelto (adaptador `MediaStorageAdapter` Opción B local); en el remoto hay 0 buckets de Storage. Verificar antes de dar por resuelto.
- **Etapas 6–8:** sin cambios. Nota: Vercel está en plan Hobby (límites de duración y uso no comercial): evaluar en el ADR de la Etapa 3/7/8.

## 3. Riesgos nuevos
G-1..G-7 (ver `docs/evidence/etapa-0/README.md` §4). Los agentes son efímeros: toda decisión y procedimiento debe quedar en el repositorio.

## 4. Registro de actualizaciones
| Versión | Fecha | Descripción |
|---|---|---|
| 1.1 | 2026-12-16 | Línea base verificada, Etapa 0 cerrada, Etapa 0.5 añadida, Etapa 1 reevaluada, US-019 incorporada |
