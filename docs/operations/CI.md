# Integración Continua (CI) — US-002

- **Workflow único:** `.github/workflows/ci.yml` (`CI` / job `Quality & Build`)
- **Disparadores:** Pull Requests hacia `main` y commits en `main`.
- **Permisos:** mínimos (`contents: read`). No utiliza ni expone secretos.

## 1. Qué valida el pipeline

Cada Pull Request hacia `main` ejecuta automáticamente, en un entorno limpio de Ubuntu con la versión de Node.js declarada en `.nvmrc` (Node 22.x), los siguientes pasos en orden estricto:

1. **Instalación reproducible (`npm ci`)**
   - Instala exactamente las versiones fijadas en `package-lock.json`.
   - Falla de inmediato si `package.json` y `package-lock.json` están desincronizados.
2. **Comprobaciones de calidad (`npm run check`)**
   - Ejecuta secuencialmente:
     - `npm run lint` (`eslint .`) — reglas de Next.js, TypeScript y restricciones de importación de seguridad.
     - `npm run typecheck` (`tsc --noEmit`) — verificación estricta de tipos.
     - `npm run test` (`vitest run`) — pruebas unitarias y de frontera de seguridad.
3. **Compilación de producción (`npm run build`)**
   - Ejecuta `next build` verificando compilación de módulos, aislamiento `server-only`, tipos de Next.js y generación de rutas estáticas sin depender de secretos de entorno.
4. **Resumen de ejecución (`$GITHUB_STEP_SUMMARY`)**
   - Publica una tabla clara con el resultado individual (`success`, `failure`, `skipped`) de cada paso, incluso cuando el job falla.

## 2. Cómo interpretar el resultado en un Pull Request

- **Verde (`Quality & Build` — `success`):**
  - Los tres pasos (`npm ci`, `npm run check` y `npm run build`) pasaron sin errores.
  - El PR cumple las validaciones automáticas y puede pasar a revisión humana antes de integrarse en `main`.
- **Rojo (`Quality & Build` — `failure`):**
  - El PR **no está listo para integración**.
  - Abre la pestaña **Checks → Quality & Build** del PR:
    - Revisa el **Summary** para identificar al instante el paso fallido (`install`, `check` o `build`).
    - Abre el log del paso marcado en rojo para ver el archivo y línea exactos del error.
  - Reproduce localmente en tu rama antes de volver a subir cambios:
    ```bash
    npm ci
    npm run check
    npm run build
    ```
- **Cancelado (`cancelled`):**
  - Al subir un nuevo commit al mismo Pull Request, la ejecución anterior se cancela automáticamente (`concurrency.cancel-in-progress`) para evitar carreras y ahorrar minutos; espera al resultado del último commit.

## 3. Decisiones técnicas

1. **Workflow único consolidado:** se ajustó `.github/workflows/ci.yml` en lugar de crear un segundo archivo para evitar ejecuciones duplicadas en cada PR.
2. **`npm ci` en lugar de `npm install`:** garantiza instalaciones deterministas a partir de `package-lock.json` y evita derivas silenciosas de dependencias.
3. **Versión de Node desde `.nvmrc`:** usa `node-version-file: ".nvmrc"` para mantener una única fuente de verdad entre desarrollo local y CI.
4. **Uso directo de `npm run check`:** alinea CI con el script oficial de `package.json` (`lint` + `typecheck` + `test`) sin duplicar ni omitir comprobaciones.
5. **Cero secretos en CI:** `NEXT_TELEMETRY_DISABLED=1` y sin variables privadas de Supabase ni despliegue en Vercel desde GitHub Actions.

## 4. Limitaciones conocidas

- **Protección de rama en GitHub:** impedir técnicamente el botón *Merge* cuando `Quality & Build` falla requiere activar **Branch Protection Rules / Rulesets** sobre `main` en la configuración del repositorio en GitHub marcando `Quality & Build` como *required status check* (esta configuración vive en GitHub, no en el código del repositorio).
- **Pruebas E2E (`npm run test:e2e` / Playwright):** no se incluyen todavía en el workflow de PR porque no existen flujos autenticados ni backend operativo y la instalación de navegadores añadiría latencia innecesaria en esta etapa; se incorporarán en una historia posterior cuando existan flujos E2E representativos.
- **Sin acceso a servicios externos:** CI no se conecta a Supabase remoto ni ejecuta migraciones ni despliegues en Vercel.
