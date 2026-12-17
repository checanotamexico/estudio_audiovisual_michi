# Evidencia de la ETAPA 0 — Revalidación de línea base

- **Fecha:** 2026-12-15/16 · **Línea base:** `main` = `origin/main` = `0de2082ecfbc59f69a3f2bc2bae09c0bc5fefed5` (PR #38).
- **Naturaleza:** solo lectura (N0), reproducción local (N1) y un PR de gobernanza sin fusionar (N2). Ningún cambio remoto.
- **Regla del repositorio público:** este directorio no contiene secretos, valores de variables, tokens, rutas locales de usuario ni identificadores internos de equipo.
- **Ejecutores:** agentes Antigravity (Gemini) A y B. **Coordinación, verificación cruzada y recálculo independiente:** arquitecto/coordinador (otro modelo). Los agentes ya no están disponibles.

## 1. Resultado por ticket

| Ticket | Agente | Nivel | Resultado | Verificación del arquitecto |
|---|---|---|---|---|
| AG-000-01 Git/GitHub | A | N0 | 38 PR fusionados, 0 abiertos; sin ramas ni worktrees sin fusionar; CI de `main` en verde | Coherente con el log del repo clonado |
| AG-000-02 Supabase/Vercel | B | N0 | 47 tablas `public` con RLS; 0 políticas `FOR ALL`; 22 funciones `SECURITY DEFINER`; asesores sin hallazgos críticos | Conteos internos corregidos (9+15+23=47) |
| AG-000-03 Migraciones por contenido | B | N0 | 20/20 migraciones remotas = repo (SHA-256 normalizado) | **Recalculado por el arquitecto: 20/20** (ver `docs/ops/migrations-log.md`) |
| AG-000-04 Reproducción local | A | N1 | `npm run check`: 25/25 archivos, 177/177 pruebas; 10 suites SQL y concurrencia 23/23 | Logs no archivados (ver §4) |
| AG-000-05 `AGENTS.md` | A | N0 | Resumen y propuesta de matriz N0–N3 | Matriz corregida (merge a `main` y despliegue = N3) |
| AG-000-06 PR de gobernanza | A | N1/N2 | PR #39 abierto, CI verde, sin fusionar; `supabase db reset` + 10 suites OK | Contenido revisado por el arquitecto |
| AG-000-07 Catálogo remoto | B | N0 | 2.004 objetos hasheados (esquema `public`) | Informe narrativo con un error de `FORCE RLS` (corregido en 09) |
| AG-000-08 Catálogo local | A | N1 | **Sin deriva**: 9/9 hashes idénticos al remoto | Comparación hecha por el arquitecto |
| AG-000-09 / 09b | B | N0 | `FORCE RLS` = `false` en las 47 tablas; `schema_migrations` sin autor/fecha; 6→5 variables de Vercel | — |
| AG-000-11 GitHub | A | N0 | Protección de `main`: PR + CI + `enforce_admins`, **0 aprobaciones**; Actions sin secretos ni entornos | — |
| AG-000-12 Vercel | B | N0 | `SUPABASE_SERVICE_ROLE_KEY` eliminada; claves de IA solo en producción; cambio aún no desplegado | — |

## 2. Hashes del catálogo del esquema `public` (remoto = local)

Consulta reproducible: `catalog-hash-query.sql` (Parte 1). PostgreSQL 17.

| Categoría | Objetos | SHA-256 agregado |
|---|---:|---|
| `1_tables_views` | 48 | `2917a616d26f9f50d9529585177d750cc7a3bc10f0469aed39bbab062c5fbfc6` |
| `2_columns` | 737 | `0d7ab7c16d94bfcd3b4742571e5049f9662cd78940b068c9bf1d80e99da6de77` |
| `3_constraints` | 595 | `d7303ac0fc87407162ac76f992d5d13b900a52acc31b025a1360b52da96cde46` |
| `4_indexes` | 147 | `74edf4ff31f1062b08d074794bc6337629f9e1a4c3220e964e7870e6070fea9f` |
| `5_functions` | 71 | `518c875c878c1e10bf7aa625bc31b695928a086e6f8029f495af5201bf6ff73a` |
| `6_triggers` | 84 | `979c0170eebee2b3720597a8dbdc1eaad6d8cd591aa5a27ce9aa9511c343e54b` |
| `7_policies` | 108 | `ef1a4f2d647e9fd36fa4d833e9f02a02520c1d7aef7d886c0318584aa26e4319` |
| `8_grants` | 214 | `d4eb157c9a6fb876126a64a360b6e78418933349d5ded034e81a7dfb299e9373` |
| **`9_GLOBAL_CATALOG`** | **2.004** | **`0afdfdd5309f1c342e5852bd02be2f3c9f17a84ca49fe4ef8f47eb5305546b73`** |

**Alcance de la prueba:** solo el esquema `public`. No cubre tipos/enums, secuencias, propietarios, comentarios, objetos de `storage`/`auth`, ni grants a roles distintos de `PUBLIC`, `anon`, `authenticated` y `service_role`.

El volcado por objeto (TSV, 2.004 líneas) de la ejecución local tiene SHA-256 `c0cf1c6c37225d86b0d7b7620046050130ad16615081895e752e6440961b748c`. Si se conserva, guardarlo aquí como `AG-000-08-local-catalog-hashes.tsv` (y el remoto como `AG-000-07-remote-catalog-hashes.tsv`).

## 3. Matriz historia → PR (línea base)

| Historia | PR principal | Observación |
|---|---|---|
| US-001 | #1 (re-sync #7) | |
| US-002 | #2 (re-sync #8) | |
| US-003 | #10 (re-sync #12) | |
| US-004 | — | **Descartada** (decisión del propietario) |
| US-005 | #3 (re-sync #9) | |
| US-006 | #14 (re-sync #18; endurecimiento #13/#16) | |
| US-007 | #21 (re-sync #26) | |
| US-008 | #19 (re-sync #28) | |
| US-009 | — | **Descartada** (decisión del propietario) |
| US-010 | #22 | |
| US-011 | #32 | |
| US-012 | #33 | |
| US-013 | #34 | |
| US-014 | #35 | |
| US-015, US-016, US-017 | #20 (re-sync #24) | `MediaStorageAdapter` Opción B local; ver ADR US-016 pendiente |
| US-018 | #31 | |
| US-019 | — | Definida en Fase 3 (animación y sincronización labial, FR-06 del PRD); **0 % implementada** |
| US-020 | #36 + #38 (gobernanza #37) | Migración `0020`; ver `docs/governance/ETAPA-1-DICTAMEN.md` |

## 4. Hallazgos de gobernanza abiertos (registro)

| ID | Severidad | Hallazgo | Estado |
|---|---|---|---|
| G-1 | Alta | Repositorio público | Decisión del propietario: se mantiene público. Regla en `AGENTS.md` |
| G-2 | Alta | `SUPABASE_SERVICE_ROLE_KEY` y claves de IA en el entorno *preview* de Vercel | **Corregido** por el propietario; entra en vigor con el siguiente despliegue |
| G-3 | Alta | `main` exige PR y CI pero 0 aprobaciones; agentes operaban con la identidad del propietario | Mitigado: los agentes ya no operan. Pendiente: revocar sus credenciales |
| G-4 | Media | `Supabase Migration Validation` no es check obligatorio | Abierto |
| G-5 | Media | Sin trazabilidad de quién/cuándo aplicó las migraciones | Registrado en `docs/ops/migrations-log.md` |
| G-6 | Media | Un agente usó la credencial de Git (permisos de administrador) para consultas de lectura | Abierto hasta revocar credenciales |
| G-7 | Baja | Actions sin secretos ni entornos | Informativo |
| — | Baja | 149 FK sin índice, 46 índices sin uso, 2 políticas `admin_profiles` sin `(select auth.*)`, protección de contraseñas filtradas desactivada, 19 RPC `SECURITY DEFINER` expuestas a `authenticated` (validan identidad internamente) | Backlog |

## 5. Evidencia que no quedó archivada

Los agentes finalizaron antes de archivar los logs completos de AG-000-04/06/08 (`npm run check`, suites SQL, `db reset`) y los TSV por objeto. Los resultados constan en los informes de cada ticket; los archivos originales, si existen, están en las carpetas locales del propietario.
