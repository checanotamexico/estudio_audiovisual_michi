import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getRequiredSupabasePublicEnv } from "@/lib/env";
import { assertServerEnvironment } from "@/lib/env.server";

/**
 * Crea el cliente Supabase de servidor (Server Components, Server Actions y Route Handlers)
 * usando la clave pública/anon y las cookies de la petición para mantener RLS activo.
 */
export async function createSupabaseServerClient() {
  assertServerEnvironment("createSupabaseServerClient");

  const { url, anonKey } = getRequiredSupabasePublicEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot always write cookies; middleware/route handlers handle refresh.
        }
      },
    },
  });
}
