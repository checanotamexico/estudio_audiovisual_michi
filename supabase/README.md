# Supabase: punto de partida y clientes seguros

Proyecto asociado: `https://wfohhnghckeddzcmshbe.supabase.co`

## Esquema inicial y migraciones (US-005 congelado)

La especificación congelada del modelo de datos reside en `docs/architecture/US-005-data-model.md` (30 tablas MVP: 24 del Anillo 1 + 6 del Anillo 2; 111 FKs; RLS activo en las 30 tablas; `ALTER DEFAULT PRIVILEGES` deny-by-default; 8 personajes semilla `CAT-01`–`CAT-08` con gobernanza DOC-06 pendiente; 5 canales priorizados desactivados).

- **Anillo 1 (Núcleo editorial y audiovisual, 24 tablas / 99 FKs):** `supabase/migrations/0001_*.sql` a `0009_*.sql`.
- **Anillo 2 (Operación inteligente, 6 tablas / +12 FKs):** `supabase/migrations/0010_intelligent_operations_ring2.sql`.
- **Endurecimiento de funciones internas y RLS (US-006):** `supabase/migrations/0011_restrict_internal_function_execute.sql` y `supabase/migrations/0012_rls_security_hardening.sql`.
- **Evolución editorial y estudio (`0013`–`0023`):** expedientes (`0013`), recolección (`0014`), evaluación (`0015`), verificación (`0016`), control sin relleno (`0017`), escenarios y utilería (`0018`), actualizaciones y correcciones (`0019`), guiones/rundown editorial (`0020`, 0 tablas nuevas), retiro de tablas manuales de legado más metadatos de personajes (`0021`), retiro de trigger/tipos manuales de publicación (`0022`) y autorización de múltiples perfiles administradores activos (`0023`).

### Suites SQL locales (`supabase/tests/`)

- **Suites SQL activas (todas las auditorías acumulativas de `HEAD`):** los doce archivos `*.sql` ejecutados por `node scripts/run-sql-suites.mjs`. El runner excluye solamente `phase_a_ring1.sql` y `phase_b_ring2.sql`, aplica `psql -v ON_ERROR_STOP=1` en el contenedor local y devuelve código distinto de cero ante cualquier archivo fallido. Cada suite activa debe envolver todas sus mutaciones en `BEGIN` y terminar en `ROLLBACK`.
  - `agfix002_schema_contract.sql`, `agfix003_publication_legacy_cleanup.sql`, `us006_rls_security_audit.sql`, `us007_editorial_dossier_audit.sql`, `us010_news_research_audit.sql`, `us011_editorial_evaluation_audit.sql`, `us012_source_verification_audit.sql`, `us013_no_filler_control_audit.sql`, `us014_updates_corrections_audit.sql`, `us018_scenery_audit.sql`, `phase3_b1_studio_audit.sql` y `us020_scripts_rundown_audit.sql`.
- **Concurrencia activa:** `supabase/tests/us020_concurrency_2session.mjs` *(21 pruebas `CONC-20-01`..`21` + `HAND-20-12`/`22` en 2 sesiones PG 17 `READ COMMITTED`)*.
- **Suites históricas congeladas de baseline `US-005` (`0001`–`0010`, excluidas del runner):**
  - `supabase/tests/phase_a_ring1.sql` *(corte histórico 24/30 tablas Anillo 1–2)*.
  - `supabase/tests/phase_b_ring2.sql` *(corte histórico 30 tablas / 111 FKs Anillo 2)*.
  - Ningún workflow de `.github/workflows/` las invoca; se conservan exclusivamente como trazabilidad histórica del hito US-005.

Ejecución reproducible después de iniciar/resetear el stack local:

```sh
node scripts/run-sql-suites.mjs
node scripts/run-us020-mutations.mjs
node supabase/tests/us020_concurrency_2session.mjs
```

El runner SQL no usa `pg_prove`: estas suites de auditoría reportan mediante errores SQL y `NOTICE`, no mediante TAP. **Importante:** las migraciones se validan siempre en **Supabase local** (`npx supabase start` / `npx supabase db reset`) antes de cualquier aplicación remota autorizada.

El harness de mutación requiere una base local recién migrada y debe ejecutarse antes de la suite de concurrencia. Envuelve cada cambio de control y su suite de regresión en una transacción PostgreSQL local. Ejecuta cinco mutaciones: dos sobre H-18 (`CHECK` de origen y guarda RPC) y tres que eliminan guardas de identidad en RPC distintas de A-1. Las cinco deben ser detectadas por la regresión; al fallar la aserción esperada, la sesión se cierra y Postgres revierte la transacción. H-16/H-17 se mantienen como notas de diseño diferido a US-021 y no afectan el código de salida del harness.

## Variables de entorno

| Variable | Ámbito | Exposición al navegador | Uso |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Público | Sí | URL HTTPS del proyecto Supabase (o HTTP solo en `localhost`/`127.0.0.1` en desarrollo local). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Público | Sí | Clave pública (`anon` JWT o `sb_publishable_*`). Nunca debe recibir claves secretas ni `service_role`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Privado (solo servidor) | **Nunca** | Clave privilegiada (`service_role` JWT o `sb_secret_*`) que omite RLS. |

## Clientes disponibles en `src/lib/supabase/`

No existe un archivo barrel (`index.ts`) a propósito: importa siempre el módulo exacto según el entorno de ejecución para evitar arrastrar código de servidor al bundle del navegador.

- `src/lib/supabase/client.ts` (`createSupabaseBrowserClient`): cliente de navegador mediante `@supabase/ssr`. Usa solo variables públicas (`src/lib/env.ts`) y respeta RLS.
- `src/lib/supabase/server.ts` (`createSupabaseServerClient`): cliente SSR para Server Components, Server Actions y Route Handlers mediante `@supabase/ssr` y `next/headers`. Usa clave pública + cookies de la petición para mantener RLS activo.
- `src/lib/supabase/admin.ts` (`createSupabaseAdminClient`): cliente privilegiado de solo servidor mediante `@supabase/supabase-js` y `src/lib/env.server.ts`, con sesión no persistente (`autoRefreshToken: false`, `persistSession: false`, `detectSessionInUrl: false`). Omite RLS y rechaza ejecución en navegador.

## Reglas

- Toda tabla expuesta por la API deberá tener RLS habilitado y políticas explícitas.
- No usar `service_role` ni `sb_secret_*` en el navegador ni en variables `NEXT_PUBLIC_*`.
- Mantener migraciones versionadas en `supabase/migrations/`.
- No incluir `.env.local` ni `supabase/.temp/` en Git.
- No almacenar masters audiovisuales de gran tamaño en tablas PostgreSQL.
- La estrategia de almacenamiento, retención, copias y URLs firmadas se decide en el diseño de arquitectura.
