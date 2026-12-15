# Supabase: punto de partida y clientes seguros

Proyecto asociado: `https://wfohhnghckeddzcmshbe.supabase.co`

## Esquema inicial y migraciones (US-005 congelado)

La especificación congelada del modelo de datos reside en `docs/architecture/US-005-data-model.md` (30 tablas MVP: 24 del Anillo 1 + 6 del Anillo 2; 111 FKs; RLS activo en las 30 tablas; `ALTER DEFAULT PRIVILEGES` deny-by-default; 8 personajes semilla `CAT-01`–`CAT-08` con gobernanza DOC-06 pendiente; 5 canales priorizados desactivados).

- **Anillo 1 (Núcleo editorial y audiovisual, 24 tablas / 99 FKs):** `supabase/migrations/0001_*.sql` a `0009_*.sql`.
- **Anillo 2 (Operación inteligente, 6 tablas / +12 FKs):** `supabase/migrations/0010_intelligent_operations_ring2.sql`.
- **Endurecimiento de funciones internas y RLS (US-006):** `supabase/migrations/0011_restrict_internal_function_execute.sql` y `supabase/migrations/0012_rls_security_hardening.sql`.
- **Evolución editorial y estudio (`0013`–`0020`):** expedientes (`0013`), recolección (`0014`), evaluación (`0015`), verificación (`0016`), control sin relleno (`0017`), escenarios y utilería (`0018`), actualizaciones y correcciones (`0019`), y guiones/rundown editorial (`0020`, 0 tablas nuevas — 47 tablas totales en `public`).

### Clasificación de suites SQL locales (`supabase/tests/`)

- **Suites activas de regresión acumulativa sobre `HEAD` (`0001`–`0020`):**
  - `supabase/tests/us006_rls_security_audit.sql` *(fixtures de `rundown_segments` migrados a las 4 RPCs oficiales de `0020`, sin `GRANT` temporal)*.
  - `supabase/tests/us007_editorial_dossier_audit.sql`
  - `supabase/tests/phase3_b1_studio_audit.sql`
  - `supabase/tests/us018_scenery_audit.sql`
  - `supabase/tests/us020_scripts_rundown_audit.sql` *(auditoría integral US-020, 4 capas de seguridad, RPCs, AUD-04)*.
  - `supabase/tests/us020_concurrency_2session.mjs` *(21 pruebas de concurrencia `CONC-20-01`..`21` + `HAND-20-12`/`22` en 2 sesiones PG 17 `READ COMMITTED`)*.
- **Suites históricas congeladas de baseline `US-005` (`0001`–`0010`, excluidas de CI activo):**
  - `supabase/tests/phase_a_ring1.sql` *(corte histórico 24/30 tablas Anillo 1–2)*.
  - `supabase/tests/phase_b_ring2.sql` *(corte histórico 30 tablas / 111 FKs Anillo 2)*.
  - Ningún workflow de `.github/workflows/` las invoca; se conservan exclusivamente como trazabilidad histórica del hito US-005.

> **Importante:** Las migraciones se validan siempre en **Supabase local** (`npx supabase start` / `npx supabase db reset`) antes de cualquier aplicación remota autorizada.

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
