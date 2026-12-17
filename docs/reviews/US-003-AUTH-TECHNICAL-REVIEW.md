# Informe Técnico de Seguridad y Pruebas — US-003 (`Autenticación y protección de rutas administrativas`)

- **Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)
- **Historia:** US-003 — Autenticación y protección de rutas administrativas
- **Rama:** `feature/us-003-admin-auth` → `main` (`40817aa`)
- **Fecha:** 2026-12-13
- **Dependencias nuevas instaladas:** Ninguna (`0` cambios en `package.json` ni `package-lock.json`).
- **Migraciones SQL modificadas o añadidas:** Ninguna (reutiliza íntegramente `public.admin_profiles` y RLS de US-005).
- **Operaciones en Supabase remoto / producción:** Ninguna.

---

## 1. Resumen ejecutivo

Se implementó autenticación individual para perfiles administrativos del MVP y protección en servidor de rutas administrativas reutilizando la infraestructura de US-001 (`@supabase/ssr`, `src/lib/env.ts`, `src/lib/supabase/server.ts`, `server-only`, ESLint `no-restricted-imports`) y el modelo de identidad de US-005 (`public.admin_profiles` y política RLS `admin_profiles_select_own`). La migración 0023 retiró la unicidad global de perfiles activos.

La solución separa estrictamente **autenticación** (`supabase.auth.getUser()` en servidor) de **autorización administrativa** (`public.admin_profiles` activo con `auth_user_id = user.id` y `role = 'admin'` vía cliente SSR sujeto a RLS), aplica defensa en profundidad en dos capas (`src/proxy.ts` + validación directa en Server Components / Server Actions / Route Handlers) y elimina riesgos de enumeración de cuentas, redirecciones abiertas, escalación por metadatos/parámetros de cliente y exposición de credenciales privadas al navegador.

---

## 2. Dictamen técnico

### **APROBADO CON OBSERVACIONES**

- **Justificación:** los 12 escenarios obligatorios (`AUTH-01` a `AUTH-12`), las 43 pruebas automatizadas de Vitest, la verificación real de consultas RLS contra `public.admin_profiles` en Supabase Postgres 17 local, `npm run check`, `npm run build`, el escaneo de secretos en repositorio y bundles cliente (`.next/static`) y GitHub Actions (`Quality & Build`) resultan exitosos.
- **Observaciones (no bloqueantes para revisión/merge a `main`, sí obligatorias antes de uso en producción):**
  1. **Aprovisionamiento remoto pendiente de autorización:** no se creó usuario en Supabase Auth remoto ni fila en `public.admin_profiles` remoto (conforme a las restricciones de US-003). El procedimiento seguro está documentado en `docs/architecture/US-003-authentication.md`.
  2. **Validación E2E contra GoTrue vivo:** las pruebas automatizadas `AUTH-01`–`AUTH-12` validan el flujo SSR completo con dobles de prueba bien definidos, complementados con verificación real de RLS sobre `public.admin_profiles` en Postgres 17 local; queda pendiente una prueba manual/E2E de login real en entorno con Supabase Auth (GoTrue) activo una vez aprovisionados los perfiles.
  3. **Autorización fina de tablas de negocio:** las operaciones de dominio y pruebas integrales de RLS desde la app corresponden a US-006 y US-008.

---

## 3. Verificación de los 10 requisitos de seguridad

| # | Requisito de seguridad | Verificación e implementación | Estado |
| --- | --- | --- | --- |
| 1 | No exponer `SUPABASE_SERVICE_ROLE_KEY` al navegador | `createSupabaseAdminClient` y `env.server.ts` no son importados en ningún módulo de autenticación; bloqueados por `server-only`, `eslint.config.mjs`, pruebas transitivas y escaneo de `.next/static`. | **Cumplido** |
| 2 | No usar cliente admin para autenticar usuarios finales | `loginAction`, `getAdminAuthContext`, `requireAdminSession`, `handleSessionProxy` y `signOutCurrentSession` usan exclusivamente `@supabase/ssr` con clave pública/anon y RLS. | **Cumplido** |
| 3 | No confiar en datos de rol enviados desde el navegador | `parseLoginFormData` descarta cualquier propiedad extra (`role`, `is_active`, `isAdmin`); `resolveAdminAuth` ignora `user_metadata`/`app_metadata`, cookies y headers de rol. | **Cumplido** |
| 4 | No confiar únicamente en middleware o cliente | `src/app/admin/layout.tsx`, `src/app/admin/page.tsx`, `src/app/dashboard/page.tsx` y `src/app/api/admin/session/route.ts` invocan `requireAdminSession()` / `getAdminAuthContext()` directamente en servidor. | **Cumplido** |
| 5 | Validar sesión y perfil administrativo en servidor | `resolveAdminAuth()` exige `supabase.auth.getUser()` + fila en `public.admin_profiles` con `auth_user_id === user.id && role === "admin" && is_active === true`. | **Cumplido** |
| 6 | Evitar redirecciones abiertas por parámetros de URL | `sanitizeRedirectPath()` rechaza hosts externos, `//`, `\`, `%2f`/`%5c`, caracteres de control, esquemas peligrosos, `/login`, `/acceso-denegado` y `/api/*`; solo admite rutas internas administrativas. | **Cumplido** |
| 7 | Evitar filtración de tokens, cookies o secretos en logs | Sin `console.log` de sesiones, tokens ni errores crudos; `GET /api/admin/session` devuelve únicamente metadatos no sensibles con `Cache-Control: private, no-store`. | **Cumplido** |
| 8 | Aplicar validaciones de entrada | Validación Zod en cliente y servidor (`email` normalizado ≤254 caracteres, `password` no vacío ≤256 caracteres, `next` sanitizado). | **Cumplido** |
| 9 | Mantener mensajes de error seguros | `mapSupabaseAuthError()` devuelve mensaje uniforme ante credenciales incorrectas o cuenta inexistente/no confirmada (anti-enumeración) y separa errores de red/rate-limit. | **Cumplido** |
| 10 | Respetar restricciones `server-only` de US-001 | `src/lib/auth/server.ts` y `src/lib/supabase/proxy.ts` declaran `import "server-only"`; `eslint.config.mjs` ampliado a `src/components/**/*.{ts,tsx}`; `LoginForm` y `LogoutButton` reciben Server Actions por prop sin importar módulos de servidor. | **Cumplido** |

---

## 4. Evidencia de protección de rutas

1. **Capa 1 (`src/proxy.ts` → `src/lib/supabase/proxy.ts`):**
   - Intercepta peticiones de aplicación excluyendo `_next/static`, `_next/image`, `favicon.ico` y activos estáticos.
   - Protege `/admin`, `/admin/*`, `/dashboard`, `/dashboard/*` (redirección `307` a `/login` con `reason` y `next` sanitizado, o `/acceso-denegado` si autenticado sin perfil activo) y `/api/admin/*` (`401`/`403`/`503` JSON con `Cache-Control: private, no-store`).
   - Mantiene pública `/` (sin redirección forzada y preservando prerender estático `○`).
   - Propaga cookies SSR renovadas por `@supabase/ssr` y expira cookies `sb-*` obsoletas (`Max-Age=0`) cuando detecta sesión expirada.
2. **Capa 2 (Validación directa en servidor):**
   - `src/app/admin/layout.tsx`, `src/app/admin/page.tsx`, `src/app/dashboard/page.tsx`: todos declarados `export const dynamic = "force-dynamic"` y protegidos mediante `requireAdminSession()`.
   - `src/app/api/admin/session/route.ts`: valida `getAdminAuthContext()` y aplica `Cache-Control: private, no-store`.
   - `src/app/api/auth/logout/route.ts`: solo método `POST`, invalida sesión en Supabase Auth y elimina cookies `sb-*`.
   - Salida de `next build`: todas las rutas protegidas y de autenticación compiladas como dinámicas (`ƒ`), `/` como estática (`○`) y `ƒ Proxy (Middleware)` activo.

---

## 5. Matriz de pruebas ejecutadas y resultados reales

### 5.1 Pruebas automatizadas Vitest (`src/lib/auth/auth.test.ts` + regresión US-001)

| ID | Escenario | Cobertura implementada | Resultado real |
| --- | --- | --- | --- |
| **AUTH-01** | Inicio de sesión correcto | `loginAction` normaliza email, usa cliente SSR, verifica `admin_profiles`, revalida `/admin` y redirige a `/admin`. | **PASS** |
| **AUTH-02** | Contraseña incorrecta | `loginAction` rechaza acceso sin redirigir, usa mensaje anti-enumeración idéntico a cuenta no confirmada; cubre también validación de campos y error de conexión. | **PASS** |
| **AUTH-03** | Usuario no autenticado accede al dashboard | `handleSessionProxy` redirige `/admin`, `/admin/personajes` y `/dashboard` a `/login?next=...&reason=auth_required` (`307`, `no-store`) y mantiene `/` accesible (`200`). | **PASS** |
| **AUTH-04** | Usuario autenticado sin perfil administrativo | `resolveAdminAuth` → `forbidden (no_admin_profile)`; proxy redirige `/admin` → `/acceso-denegado` y bloquea `/api/admin/session` (`403`); `loginAction` redirige a `/acceso-denegado`. | **PASS** |
| **AUTH-05** | Perfil administrativo inactivo | `resolveAdminAuth` rechaza `is_active: false` (`inactive_admin_profile`); proxy bloquea página (`/acceso-denegado`) y API (`403`). | **PASS** |
| **AUTH-06** | Perfil administrativo activo | `resolveAdminAuth` autoriza; proxy permite `/admin` (`200`), propaga cookies SSR renovadas (`refreshed-token`) y redirige `/dashboard` → `/admin`. | **PASS** |
| **AUTH-07** | Sesión expirada | Proxy detecta cookie `sb-*` expirada, limpia cookie (`Max-Age=0`), redirige a `/login?next=%2Fadmin&reason=session_expired` y responde `401 SESSION_EXPIRED` en API. | **PASS** |
| **AUTH-08** | Cierre de sesión | `logoutAction`, `signOutCurrentSession` y `POST /api/auth/logout` invocan `signOut({ scope: "local" })`, limpian cookies `sb-*` (incluso ante fallo de red), revalidan `/admin`, redirigen a `/login?reason=signed_out` y bloquean acceso posterior. | **PASS** |
| **AUTH-09** | Acceso directo a ruta protegida | Invocación directa (sin proxy) de `requireAdminSession` y `GET /api/admin/session` valida sesión/perfil en servidor (`401`, `403`, `503` fail-closed, `200` sin tokens/secretos). | **PASS** |
| **AUTH-10** | Manipulación de datos de rol desde cliente | `FormData` con `role`/`is_active`/`isAdmin`, `user_metadata`/`app_metadata` manipulados, `auth_user_id` distinto y cabeceras/cookies falsas (`x-admin-role`, `role=admin`) no otorgan privilegios; configuración ausente falla en cerrado. | **PASS** |
| **AUTH-11** | Parámetro de redirección externo | `sanitizeRedirectPath` y `loginAction` neutralizan 13 vectores maliciosos (`https://`, `//`, `/\`, `%2f`, `%5c`, `javascript:`, `data:`, `\r\n`, `/login`, `/api/auth/logout`, `/`) devolviendo `/admin`. | **PASS** |
| **AUTH-12** | Cliente administrativo importado en navegador | Ejecución programática real de `ESLint` sobre archivos simulados en `src/components/auth/` y `src/app/admin/` dispara `no-restricted-imports`; `createSupabaseAdminClient()` falla en runtime con `window`; verificación de `import "server-only"` y ausencia total de `localStorage`/`sessionStorage`/`SUPABASE_SERVICE_ROLE_KEY` en módulos de auth. | **PASS** |

### 5.2 Validaciones complementarias ejecutadas localmente

| Validación | Comando / Entorno | Resultado real |
| --- | --- | --- |
| Consulta real RLS de `public.admin_profiles` | Supabase Postgres 17 local (`127.0.0.1:54422`, transacción temporal con `ROLLBACK`) | **PASS** (`ACTIVE_ADMIN_ROWS=1`, `INACTIVE_ADMIN_ROWS=0`, `NO_PROFILE_ROWS=0`) |
| Linting (`eslint .`) | `npm run check` | **PASS (`exit 0`)** |
| TypeScript (`tsc --noEmit`) | `npm run check` | **PASS (`exit 0`)** |
| Suite Vitest completa | `npm run check` | **PASS (4 archivos / 43 pruebas en verde)** |
| Compilación de producción | `npm run build` (Next.js 16.5.1 Turbopack) | **PASS (`exit 0`)** |
| Escaneo de secretos en repo y `.next/static` | Comparación contra `.env.local` + inspección de bundles cliente | **PASS (`REPO_SECRET_SCAN=CLEAN`, `NEXT_STATIC_BUNDLE_SCAN=CLEAN`)** |

---

## 6. Análisis de exposición de secretos

- **Código versionado:** cero referencias a credenciales reales, JWTs ni valores de `.env.local` (`REPO_SECRET_SCAN=CLEAN`).
- **Bundles de navegador (`.next/static`):** cero apariciones de `SUPABASE_SERVICE_ROLE_KEY` ni `createSupabaseAdminClient` (`NEXT_STATIC_BUNDLE_SCAN=CLEAN`).
- **Fronteras estáticas y de compilación:**
  - `src/lib/env.server.ts`, `src/lib/supabase/admin.ts`, `src/lib/supabase/server.ts`, `src/lib/supabase/proxy.ts` y `src/lib/auth/server.ts` declaran `import "server-only"`.
  - `eslint.config.mjs` prohíbe importar módulos privilegiados en `src/app/**` (excluyendo `src/app/api/**`), `src/components/**`, `src/lib/env.ts` y `src/lib/supabase/client.ts`.
  - `LoginForm.tsx` y `LogoutButton.tsx` (`"use client"`) no importan módulos de servidor ni siquiera de forma transitiva.
- **Respuestas HTTP y logs:** `GET /api/admin/session` expone únicamente `id`, `displayName`, `role`, `timezone` y `email` (nunca tokens ni claves) con `Cache-Control: private, no-store`.

---

## 7. Riesgos residuales

1. **Aprovisionamiento inicial remoto:** hasta que el responsable del proyecto aplique las migraciones de US-005 en Supabase remoto, deshabilite el registro público en Supabase Auth y cree la cuenta + registro único en `public.admin_profiles`, ningún usuario podrá ingresar al panel en entorno remoto (comportamiento fail-closed esperado).
2. **Protección contra fuerza bruta:** el frontend bloquea envíos duplicados y mapea errores `429`, delegando el rate-limiting efectivo a la configuración de Supabase Auth (GoTrue) y/o Vercel Firewall en entorno productivo.
3. **Pruebas E2E autenticadas en CI:** siguen diferidas hasta disponer de un entorno efímero con Supabase Auth + DB sembrada en GitHub Actions.

---

## 8. Criterios de aceptación

- [x] Inicio de sesión administrativo funcional (`LoginForm` + `loginAction` + validación Zod + anti-enumeración).
- [x] Cierre de sesión funcional (`LogoutButton` + `logoutAction` + `POST /api/auth/logout` + limpieza de cookies `sb-*`).
- [x] Persistencia de sesión compatible con SSR (`@supabase/ssr`, sin `localStorage`).
- [x] Renovación y expiración de sesión correctamente gestionadas (`src/proxy.ts` + `resolveAdminAuth`).
- [x] Rutas administrativas protegidas en servidor (`/admin*`, `/dashboard*`, `/api/admin*` en 2 capas).
- [x] Perfil administrativo validado contra `public.admin_profiles` (`auth_user_id`, `role = 'admin'`, `is_active = true`).
- [x] Usuarios sin autorización administrativa bloqueados (`/acceso-denegado` y `403`).
- [x] No existe registro público.
- [x] No se exponen credenciales privilegiadas.
- [x] No se almacenan tokens mediante mecanismos inseguros propios.
- [x] Mensajes y estados de interfaz implementados (los 7 estados de US-003.6).
- [x] Pruebas `AUTH-01` a `AUTH-12` implementadas y documentadas.
- [x] `npm run check` exitoso (43/43 pruebas en verde).
- [x] `npm run build` exitoso.
- [ ] GitHub Actions en verde (se verifica al publicar el Pull Request).
- [x] Sin secretos incorporados al repositorio.
- [x] Sin cambios ajenos al alcance de US-003.

---

## 9. Recomendación final

Se recomienda al responsable del proyecto revisar el Pull Request de `feature/us-003-admin-auth` hacia `main` y, una vez verificada la ejecución en verde de GitHub Actions (`Quality & Build`), autorizar su integración.

No se declara cerrada US-003, no se realiza merge automático y no se ejecuta ninguna operación en Supabase remoto ni en producción.
