import "server-only";
import { createClient } from "@supabase/supabase-js";
import {
  assertServerEnvironment,
  getRequiredSupabaseAdminEnv,
} from "@/lib/env.server";

/**
 * Crea el cliente Supabase privilegiado de solo servidor usando `SUPABASE_SERVICE_ROLE_KEY`.
 *
 * ADVERTENCIA: este cliente omite RLS. Úsalo únicamente en procesos confiables de servidor
 * y nunca lo importes en Client Components ni lo expongas al navegador.
 */
export function createSupabaseAdminClient() {
  assertServerEnvironment("createSupabaseAdminClient");

  const { url, serviceRoleKey } = getRequiredSupabaseAdminEnv();

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
