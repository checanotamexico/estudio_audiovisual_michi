import { createBrowserClient } from "@supabase/ssr";
import { getRequiredSupabasePublicEnv } from "@/lib/env";

/**
 * Crea el cliente Supabase para el navegador usando exclusivamente credenciales públicas
 * (`NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`).
 * Respeta siempre las políticas RLS del proyecto.
 */
export function createSupabaseBrowserClient() {
  const { url, anonKey } = getRequiredSupabasePublicEnv();
  return createBrowserClient(url, anonKey);
}
