# US-001 · Configuración segura y clientes Supabase

- **Historia:** US-001 (EP-00 — Plataforma, seguridad y CI)
- **Trazabilidad:** FR-01 y requisitos no funcionales de seguridad de configuración
- **Rama:** `feature/us-001-supabase-config`
- **Base inspeccionada:** `origin/main` (`8e12c0e`)

## 1. Estructura inspeccionada en `origin/main`

Antes de aplicar cambios, el repositorio presentaba la siguiente estructura base en Next.js 16.5.1 (App Router) + TypeScript + Supabase (`@supabase/ssr` 0.7.0, `@supabase/supabase-js` 2.x) + Zod 4 + Vitest 5:

- Configuración y entorno: `.env.example`, `.gitignore`, `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `.github/workflows/ci.yml`.
- Código de entorno y clientes Supabase:
  - `src/lib/env.ts`: validaba `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` de forma ansiosa al importar el módulo, sin separación de variables privadas ni validación contra claves `service_role` o valores placeholder.
  - `src/lib/supabase/client.ts`: `createSupabaseBrowserClient()` apoyado en `publicEnv`.
  - `src/lib/supabase/server.ts`: `createSupabaseServerClient()` apoyado en `publicEnv` y `cookies()` de `next/headers`.
- Pruebas existentes: solo `src/lib/editorial/approval.test.ts` (y `tests/e2e/home.spec.ts`). `vitest.config.ts` no resolvía el alias `@/*`, impidiendo importar módulos con `@/lib/...` desde Vitest.
- Higiene local: `supabase/.temp/` no estaba listado en `.gitignore`.

## 2. Separación de variables públicas y privadas

- **`src/lib/env.ts` (público, apto para navegador y servidor):**
  - Lee exclusivamente `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` mediante accesos literales a `process.env.NEXT_PUBLIC_*` (compatible con inlining estático de Next.js).
  - Evaluación perezosa (`getPublicEnv`, `getRequiredSupabasePublicEnv`, `isPublicSupabaseConfigured` y objeto `publicEnv` con getters) para evitar fallos en tiempo de importación y facilitar pruebas deterministas.
  - Valida formato URL (HTTPS obligatorio; HTTP permitido únicamente en `localhost`, `127.0.0.1` o `[::1]`), rechaza credenciales embebidas en la URL, rechaza valores placeholder de `.env.example` y bloquea explícitamente claves privadas (`sb_secret_*` o JWT con `role: "service_role"`) si se colocaran por error en `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
  - Los mensajes de `EnvConfigurationError` nombran únicamente la variable y el motivo, sin exponer jamás el valor de la clave.

- **`src/lib/env.server.ts` (estrictamente solo servidor):**
  - Declara `import "server-only"` para bloquear en compilación (Next.js / Turbopack) cualquier importación directa o transitiva desde Client Components.
  - Aísla la lectura de `SUPABASE_SERVICE_ROLE_KEY`.
  - Ejecuta `assertServerEnvironment()` en todas sus funciones públicas (`parseServerEnv`, `getServerEnv`, `getRequiredSupabaseAdminEnv`, `isSupabaseAdminConfigured`) bloqueando tanto el hilo principal del navegador (`window` / `document`) como Web Workers (`WorkerGlobalScope`).
  - Rechaza valores placeholder, claves públicas/anon (`sb_publishable_*` o JWT `role: "anon"`) y valores idénticos a `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

## 3. Clientes Supabase

- **`src/lib/supabase/client.ts` (`createSupabaseBrowserClient`)**: usa `createBrowserClient` (`@supabase/ssr`) con `getRequiredSupabasePublicEnv()`. No importa código de servidor ni variables privadas.
- **`src/lib/supabase/server.ts` (`createSupabaseServerClient`)**: valida ejecución en servidor, lee credenciales públicas y cookies (`next/headers`), y usa `createServerClient` (`@supabase/ssr`) preservando RLS.
- **`src/lib/supabase/admin.ts` (`createSupabaseAdminClient`)**: valida ejecución en servidor, lee `getRequiredSupabaseAdminEnv()` y crea un cliente `@supabase/supabase-js` con `autoRefreshToken: false`, `persistSession: false` y `detectSessionInUrl: false` para operaciones privilegiadas de backend.

## 4. Decisiones técnicas

1. **Sin archivo barrel (`src/lib/supabase/index.ts`):** evita que un Client Component importe accidentalmente `next/headers` o `env.server.ts`.
2. **Protección en múltiples capas (`server-only` + runtime + ESLint + pruebas transitivas):** se agregó `server-only` en `env.server.ts`, `supabase/admin.ts` y `supabase/server.ts` para bloqueo en tiempo de compilación, complementado con guardas runtime (`window`, `document`, `WorkerGlobalScope`), reglas `no-restricted-imports` en `eslint.config.mjs` (impidiendo importar el cliente admin en capas de UI o módulos de navegador) y pruebas de grafo transitivo en `clients.test.ts`.
3. **Soporte dual de formatos de claves Supabase:** la validación contempla tanto claves JWT clásicas (`role: "anon"` / `role: "service_role"`) como el formato nuevo (`sb_publishable_*` / `sb_secret_*`) usando `globalThis.atob` compatible con navegador y Node 22+.
4. **Higiene de repositorio:** se agregó `supabase/.temp/` a `.gitignore` para impedir que archivos temporales del CLI de Supabase entren a Git.

## 5. Limitaciones y alcance diferido

- No se crean migraciones, tablas, tipos generados de base de datos ni políticas RLS (fuera de alcance de US-001).
- No se configura refresco de sesiones en `proxy.ts`/middleware ni autenticación de usuario administrador (diferido a historias posteriores tras revisión de US-001).
- No se modifica configuración de Vercel ni flujos ajenos a US-001.
- El cliente SSR (`createSupabaseServerClient`) usa `cookies()` de `next/headers` (apto para Server Components, Server Actions y Route Handlers); el refresco de sesiones en `proxy.ts` (Next.js 16) queda diferido a la historia de autenticación (US-002+).
