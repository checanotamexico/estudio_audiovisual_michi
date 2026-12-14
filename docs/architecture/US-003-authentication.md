# US-003 · Autenticación administrativa y protección de rutas

- **Historia:** US-003 — Autenticación y protección de rutas administrativas
- **Proyecto:** Estudio Audiovisual Michinoticiero (`checanotamexico/estudio_audiovisual_michi`)
- **Rama:** `feature/us-003-admin-auth`
- **Base:** `main` (`40817aa`, integrando US-001, US-002 y US-005)
- **Alcance:** autenticación individual de administrador único (MVP), gestión SSR de sesión, protección de rutas administrativas en servidor y validación de perfil en `public.admin_profiles`.

---

## 1. Decisiones de arquitectura y producto

1. **Administrador único en MVP sin registro público:** no existe pantalla ni endpoint de alta/registro abierto. Solo puede ingresar una cuenta autenticada en Supabase Auth que además posea un registro activo (`role = 'admin'` e `is_active = true`) en `public.admin_profiles`.
2. **Separación estricta entre autenticación y autorización:** poseer una sesión válida en Supabase Auth (`auth.users`) **no** otorga acceso al panel. La autorización administrativa exige verificación independiente en servidor contra `public.admin_profiles`.
3. **Reutilización exclusiva de clientes seguros de US-001:** todo el flujo de autenticación, verificación de sesión y consulta de `admin_profiles` utiliza el cliente SSR (`@supabase/ssr` con clave pública/anon y cookies de petición, respetando RLS). **Nunca** se usa `createSupabaseAdminClient()` (`SUPABASE_SERVICE_ROLE_KEY`) para autenticar usuarios finales ni validar sesiones.
4. **Sin almacenamiento propio de tokens en navegador:** no se utiliza `localStorage` ni `sessionStorage` para guardar JWTs o refresh tokens; la persistencia y renovación se manejan mediante cookies SSR administradas por `@supabase/ssr`.
5. **Defensa en profundidad en dos capas de servidor:**
   - **Capa 1 (`src/proxy.ts` → `src/lib/supabase/proxy.ts`):** convención nativa de Next.js 16 (`proxy()`), refresca cookies de sesión y aplica redirección/bloqueo temprano sobre `/admin*`, `/dashboard*` y `/api/admin*`.
   - **Capa 2 (Server Components, Layouts, Server Actions y Route Handlers → `src/lib/auth/server.ts`):** revalida independientemente la sesión con `supabase.auth.getUser()` y `public.admin_profiles` en cada acceso directo, sin confiar únicamente en `proxy.ts` ni en datos del cliente.
6. **Sin acciones editoriales automáticas al iniciar sesión:** autenticar al administrador solo habilita la navegación del panel; no dispara producción, aprobaciones ni publicaciones.
7. **Sin cambios a migraciones de US-005:** la tabla `public.admin_profiles`, su índice único de administrador activo (`uq_admin_profiles_single_active_admin`) y su política RLS (`admin_profiles_select_own`) definidas en `0002` y `0009` soportan íntegramente el flujo sin requerir nuevas migraciones.

---

## 2. Mapa de rutas y política de protección

| Ruta | Clasificación | Renderizado | Comportamiento de seguridad |
| --- | --- | --- | --- |
| `/` | Pública | Estática (`○`) | Pantalla pública de presentación del estudio; incluye enlace de entrada hacia `/admin`. |
| `/login` | Pública de acceso | Dinámica (`ƒ`) | Pantalla de inicio de sesión individual. Si ya existe administrador activo, redirige a `next` sanitizado (`/admin`); si existe usuario autenticado sin perfil administrativo, redirige a `/acceso-denegado`. |
| `/acceso-denegado` | Semiprotegida (autenticado sin permiso) | Dinámica (`ƒ`) | Muestra estado claro de acceso denegado con acción de cierre de sesión. Si no hay sesión, redirige a `/login`; si es administrador activo, redirige a `/admin`. |
| `/admin` y `/admin/*` | **Administrativa protegida** | Dinámica (`ƒ`, `no-store`) | Protegida por `src/proxy.ts`, `src/app/admin/layout.tsx` y `src/app/admin/page.tsx` mediante `requireAdminSession()`. |
| `/dashboard` | **Alias administrativo protegido** | Dinámica (`ƒ`, `no-store`) | Protegida por `src/proxy.ts` y `src/app/dashboard/page.tsx`. Redirige a `/login?next=%2Fadmin` sin sesión, a `/acceso-denegado` sin perfil activo, o a `/admin` si es administrador activo. |
| `/api/admin/session` | **API administrativa protegida** | Dinámica (`ƒ`, `no-store`) | Valida sesión y perfil activo en servidor (`GET`). Responde `401` (sin sesión / expirada), `403` (sin perfil activo), `503` (error de conexión/configuración) o `200` con metadatos no sensibles del perfil. |
| `/api/auth/logout` | Endpoint de cierre de sesión (`POST`) | Dinámica (`ƒ`, `no-store`) | Invalida sesión en Supabase Auth y limpia cookies `sb-*`. Solo acepta `POST` para mitigar logout vía CSRF/GET. |
| Activos estáticos (`/_next/static/*`, `/_next/image/*`, `/favicon.ico`, imágenes/CSS/JS) | Públicos | Excluidos del `matcher` | No son interceptados ni bloqueados por `src/proxy.ts`. |

---

## 3. Componentes implementados

### Dominio de autenticación (puro y sin secretos)
- `src/lib/auth/routes.ts`: constantes y matchers de segmentos exactos para rutas protegidas (`/admin`, `/dashboard`, `/api/admin`) y rutas públicas de acceso.
- `src/lib/auth/redirects.ts`: `sanitizeRedirectPath()` y `buildLoginRedirectUrl()` con defensa contra redirecciones abiertas (rechaza hosts externos, `//`, `\`, caracteres de control, `%2f`/`%5c`, esquemas `javascript:`/`data:`, `/login`, `/acceso-denegado` y `/api/*`; solo admite rutas internas administrativas).
- `src/lib/auth/validation.ts`: esquema Zod `loginInputSchema` (acepta únicamente `email`, `password` y `next`, descartando cualquier campo extra como `role` o `is_active`) y `mapSupabaseAuthError()` con mensajes seguros anti-enumeración y detección de errores de red/sesión expirada.
- `src/lib/auth/resolver.ts`: `resolveAdminAuth()` ejecuta la verificación en dos pasos:
  1. `supabase.auth.getUser()` (verificación de JWT en servidor de Supabase Auth, nunca `getSession()` aislado).
  2. Consulta `public.admin_profiles` filtrando `auth_user_id = user.id` bajo RLS (`admin_profiles_select_own`) y revalidando explícitamente `auth_user_id === user.id`, `role === "admin"` e `is_active === true`.

### Capas exclusivas de servidor (`import "server-only"`)
- `src/lib/auth/server.ts`: `getAdminAuthContext()`, `requireAdminSession()`, `clearSupabaseAuthCookies()` y `signOutCurrentSession()`.
- `src/lib/supabase/proxy.ts` y `src/proxy.ts`: manejo SSR de renovación de cookies con `@supabase/ssr`, detección de sesión expirada mediante cookies `sb-*-auth-token*`, limpieza de cookies obsoletas y aplicación de `Cache-Control: private, no-store`.
- `src/app/login/actions.ts`: Server Action `loginAction` ejecutada en servidor con `createSupabaseServerClient()`.
- `src/app/actions/auth.ts`: Server Action `logoutAction` con invalidación de sesión, limpieza de cookies y `revalidatePath("/admin", "layout")`.

### Interfaz de usuario (`src/components/auth/*` y páginas)
- `src/components/auth/LoginForm.tsx` (`"use client"`): formulario responsive y accesible (`aria-invalid`, `aria-describedby`, `role="alert"`, `aria-busy`), validación de campos, estado `Autenticando…` y bloqueo de envíos duplicados. Recibe `action` como prop desde el Server Component para mantener su grafo de importaciones 100% libre de módulos de servidor.
- `src/components/auth/LogoutButton.tsx` (`"use client"`): botón accesible de cierre de sesión con estado `Cerrando sesión…` usando `useFormStatus()`.
- `src/app/login/page.tsx`, `src/app/acceso-denegado/page.tsx`, `src/app/admin/layout.tsx`, `src/app/admin/page.tsx`, `src/app/dashboard/page.tsx`.

---

## 4. Estados de interfaz soportados (US-003.6)

| Estado | Ubicación y comportamiento |
| --- | --- |
| **Sesión no iniciada** | `/login` (con aviso opcional `auth_required` cuando proviene de una ruta protegida). |
| **Autenticando** | `LoginForm` deshabilita campos/botón, activa `aria-busy="true"` y muestra indicador `Autenticando…`. |
| **Sesión activa** | `AdminLayout` muestra insignia `Sesión activa`, nombre de perfil, correo, rol `Administrador`, zona horaria y acción `Cerrar sesión`. |
| **Sesión expirada** | `proxy.ts` / `requireAdminSession` limpian cookies obsoletas y redirigen a `/login?reason=session_expired` mostrando alerta clara. |
| **Acceso denegado** | `/acceso-denegado` muestra alerta explícita indicando que la cuenta autenticada no cuenta con perfil administrativo activo y ofrece cierre de sesión inmediato. |
| **Error de autenticación** | `LoginForm` muestra alerta segura y uniforme (`Credenciales inválidas. Verifica tu correo y contraseña.`) sin enumeración de usuarios. |
| **Error de conexión** | `LoginForm` y `/login?reason=connection_error` distinguen visualmente errores de red/disponibilidad con mensaje accionable (comportamiento fail-closed). |

---

## 5. Procedimiento seguro de aprovisionamiento inicial del administrador único

> **Restricción:** este procedimiento **no ha sido ejecutado** en Supabase remoto. Debe ser autorizado y ejecutado explícitamente por el responsable del proyecto en el entorno correspondiente una vez aplicadas las migraciones de US-005.

1. **Deshabilitar registro público en Supabase Auth:**
   - En el proyecto Supabase (`Authentication → Providers → Email`), asegurar que el registro abierto (`Enable Signups`) permanezca deshabilitado o restringido a creación administrativa.
2. **Crear la identidad única del administrador en Supabase Auth:**
   - Crear el usuario manualmente desde el Dashboard de Supabase (`Authentication → Users → Add user`) o mediante proceso administrativo controlado con correo y contraseña robusta, marcando el correo como verificado.
   - Registrar el UUID asignado (`<ADMIN_AUTH_USER_UUID>`).
3. **Vincular el perfil administrativo en `public.admin_profiles` (solo desde SQL privilegiado / migración operativa autorizada):**
   ```sql
   INSERT INTO public.admin_profiles (
     auth_user_id,
     role,
     display_name,
     timezone,
     is_active
   )
   VALUES (
     '<ADMIN_AUTH_USER_UUID>',
     'admin',
     '<NOMBRE_VISIBLE_ADMIN>',
     'America/Mexico_City',
     true
   );
   ```
   - La restricción `uq_admin_profiles_single_active_admin` garantiza a nivel de base de datos que solo puede existir **un** perfil con `role = 'admin'` e `is_active = true`.
4. **Verificación posterior:**
   - Confirmar que el registro existe con `is_active = true`.
   - Probar el inicio de sesión en `/login` y verificar que `/admin` y `GET /api/admin/session` muestran el perfil correcto y que el cierre de sesión invalida el acceso posterior.

---

## 6. Alcance diferido fuera de US-003

- **US-006:** auditoría integral y pruebas de autorización fina / RLS sobre las tablas de negocio desde la capa aplicativa.
- **US-008:** operaciones editoriales y flujos de aprobación autenticados sobre dominio.
- **Multi-usuario, registro público y recuperación/gestión de roles múltiples:** fuera del MVP.
