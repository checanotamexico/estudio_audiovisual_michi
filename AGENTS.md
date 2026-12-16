<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

---

## Gobernanza de Agentes — Estudio Audiovisual Michinoticiero (N0–N3)

Todo agente que opere en este repositorio debe ceñirse estrictamente al nivel de autonomía asignado en su ticket (`N0`, `N1`, `N2` o `N3`). Cuando un ticket no especifique nivel, aplica **N0 por defecto**.

### Matriz de niveles N0–N3

| Nivel | Nombre | Alcance permitido | Prohibiciones explícitas |
| :--- | :--- | :--- | :--- |
| **N0** | Solo lectura / Auditoría y diseño | Lectura del repositorio, documentación y planes; consultas `SELECT` únicamente sobre catálogos (`pg_catalog`, `information_schema`, `supabase_migrations.schema_migrations`), `list_migrations`, `get_issues`/`get_advisors` y lectura de estado/despliegues en Vercel. | Editar archivos, ejecutar DDL/DML, modificar variables de entorno, hacer `push`/PR, o ejecutar acciones de escritura locales o remotas. Nunca leer datos de negocio ni copiar secretos. |
| **N1** | Desarrollo y verificación local | Cambios de código, pruebas, documentación y migraciones en una rama o worktree local aislado; ejecución de `npm ci`, `npm run check`, `npm run build`, `supabase db reset`, suites SQL locales (`supabase/tests/*.sql`) y pruebas de concurrencia (`us020_concurrency_2session.mjs`) exclusivamente contra **Supabase local** (`supabase_db_estudio-audiovisual-michi`). | `git push`, abrir PR, fusionar a `main`, o tocar Supabase remoto, Vercel, variables de entorno o publicaciones. |
| **N2** | Integración controlada (Git: push y PR) | Commits en rama dedicada (`feature/*`, `fix/*`, `chore/*`), **`git push`** de la rama al remoto y **apertura/actualización de Pull Request** hacia `main`, esperando a que los checks de CI (`.github/workflows/ci.yml` y `.github/workflows/supabase-migrations.yml` cuando aplique) pasen en verde. | **No fusiona (`merge`) a `main`** y no ejecuta ninguna operación de nivel N3. |
| **N3** | Operaciones críticas / Producción | **Merge a `main`**, **migraciones remotas** (`apply_migration` en `wfohhnghckeddzcmshbe`), **despliegue/promoción/rollback a producción** en Vercel, **variables de entorno** (creación, edición o borrado), creación/pausa/eliminación de proyectos o ramas cloud, y **publicaciones** (editoriales y canales externos). | Prohibido sin ticket específico, aprobación humana explícita, validación N1 completa, PR con CI verde (N2) y plan de rollback. |

### Reglas obligatorias para cada tarea

6. Todo trabajo debe tener un ticket explícito y un nivel N0, N1, N2 o N3. Si falta cualquiera de los dos, aplica N0 y solicita aclaración antes de acciones de escritura.
7. Está prohibido leer archivos `.env*`, pedir credenciales o copiar secretos. Usa únicamente nombres de variables y valores ficticios en pruebas y documentación.
8. Quien implementa un cambio no realiza su revisión independiente; la revisión corresponde a otra persona o agente.
9. Ejecuta **todas las suites activas** indicadas en `supabase/README.md`; no asumas que una cantidad fija sigue vigente.

### Reglas transversales e invariantes de seguridad

1. **Bloques autogenerados de Next.js:** no eliminar ni alterar los bloques `BEGIN/END:nextjs-agent-rules` y `BEGIN/END:nextjs-agent-upgrade`. Mantener `AGENTS.md` versionado en Git para evitar archivos sin seguimiento generados por `next dev`.
2. **Recordatorios de upgrade (`nextjs-agent-upgrade`):** tratarlos como **N0 informativo** (reportar el aviso al usuario). No actualizar `next` ni otras dependencias sin autorización explícita en un ticket N1/N2.
3. **Secretos y datos de negocio:** nunca leer ni exponer datos de negocio en auditorías ni copiar secretos (`.env.local`, `SUPABASE_SERVICE_ROLE_KEY`, tokens, credenciales) en informes, logs, commits o PRs.
4. **Fronteras de seguridad de la aplicación:** prohibido importar `@/lib/supabase/admin` en código cliente o exponer `service_role` en variables `NEXT_PUBLIC_*`. Toda tabla en `public` debe mantener RLS activa con políticas explícitas (sin políticas `FOR ALL`).
5. **Validación local obligatoria de migraciones:** antes de cualquier aplicación remota (N3), toda migración en `supabase/migrations/` debe validarse en un worktree contra Supabase local ejecutando `supabase db reset`, todas las suites SQL activas en `HEAD` y `supabase/tests/us020_concurrency_2session.mjs`.
