import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    ignores: ["src/app/api/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/supabase/admin",
              message:
                "No uses createSupabaseAdminClient en capas de UI; usa @/lib/supabase/server (con RLS) o muévelo a una ruta/proceso de backend autorizado.",
            },
            {
              name: "@/lib/env.server",
              message:
                "No importes variables privadas de servidor en capas de UI; usa @/lib/env o un servicio de backend dedicado.",
            },
          ],
          patterns: [
            {
              group: [
                "**/supabase/admin",
                "**/env.server",
              ],
              message:
                "No importes módulos privilegiados de servidor desde capas de UI.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/supabase/admin",
              message:
                "Los componentes de cliente no pueden importar el cliente admin.",
            },
            {
              name: "@/lib/supabase/server",
              message:
                "Los componentes de cliente no pueden importar el cliente SSR de servidor.",
            },
            {
              name: "@/lib/supabase/proxy",
              message:
                "Los componentes de cliente no pueden importar el proxy de servidor.",
            },
            {
              name: "@/lib/auth/server",
              message:
                "Los componentes de cliente no pueden importar utilidades server-only de autenticación.",
            },
            {
              name: "@/lib/studio/server",
              message:
                "Los componentes de cliente no pueden importar servicios server-only del estudio de personajes.",
            },
            {
              name: "@/lib/scenery/server",
              message:
                "Los componentes de cliente no pueden importar servicios server-only de escenarios y utilería.",
            },
            {
              name: "@/lib/storage/local-adapter",
              message:
                "Los componentes de cliente no pueden importar el adaptador de almacenamiento local.",
            },
            {
              name: "@/lib/dossier/server",
              message:
                "Los componentes de cliente no pueden importar servicios server-only del expediente editorial.",
            },
            {
              name: "@/lib/dossier/verification-server",
              message:
                "Los componentes de cliente no pueden importar el servicio server-only de verificación de fuentes.",
            },
            {
              name: "@/lib/dossier/updates-server",
              message:
                "Los componentes de cliente no pueden importar el servicio server-only de monitoreo de actualizaciones.",
            },
            {
              name: "@/lib/dossier/http",
              message:
                "Los componentes de cliente no pueden importar helpers server-only de API del expediente editorial.",
            },
            {
              name: "@/lib/editorial/server",
              message:
                "Los componentes de cliente no pueden importar servicios server-only editoriales.",
            },
            {
              name: "@/lib/editorial/http",
              message:
                "Los componentes de cliente no pueden importar helpers server-only de API editorial.",
            },
            {
              name: "@/lib/news/server",
              message:
                "Los componentes de cliente no pueden importar servicios server-only del Centro de Noticias.",
            },
            {
              name: "@/lib/news/evaluation-server",
              message:
                "Los componentes de cliente no pueden importar el servicio server-only de evaluación editorial.",
            },
            {
              name: "@/lib/news/http",
              message:
                "Los componentes de cliente no pueden importar helpers server-only de API del Centro de Noticias.",
            },
            {
              name: "@/lib/news/worker",
              message:
                "Los componentes de cliente no pueden importar el worker privilegiado del Centro de Noticias.",
            },
            {
              name: "@/lib/rundown/coverage-server",
              message:
                "Los componentes de cliente no pueden importar el servicio server-only de control de escaleta.",
            },
            {
              name: "@/lib/env.server",
              message:
                "Los componentes de cliente no pueden importar variables privadas de servidor.",
            },
          ],
          patterns: [
            {
              group: [
                "**/supabase/admin",
                "**/supabase/server",
                "**/supabase/proxy",
                "**/auth/server",
                "**/dossier/server",
                "**/dossier/verification-server",
                "**/dossier/updates-server",
                "**/dossier/http",
                "**/editorial/server",
                "**/editorial/http",
                "**/news/server",
                "**/news/evaluation-server",
                "**/news/http",
                "**/news/worker",
                "**/rundown/coverage-server",
                "**/studio/server",
                "**/scenery/server",
                "**/storage/local-adapter",
                "**/env.server",
              ],
              message:
                "Los componentes de cliente no pueden importar módulos exclusivos de servidor.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/lib/env.ts", "src/lib/supabase/client.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/lib/supabase/admin",
              message: "Los módulos de navegador nunca deben importar el cliente admin.",
            },
            {
              name: "@/lib/supabase/server",
              message: "Los módulos de navegador nunca deben importar el cliente SSR.",
            },
            {
              name: "@/lib/env.server",
              message: "Los módulos de navegador nunca deben importar variables privadas.",
            },
          ],
          patterns: [
            {
              group: [
                "./admin",
                "./server",
                "**/supabase/admin",
                "**/supabase/server",
                "**/env.server",
              ],
              message:
                "Los módulos aptos para navegador no pueden importar módulos exclusivos de servidor.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "coverage/**"]),
]);

export default eslintConfig;
