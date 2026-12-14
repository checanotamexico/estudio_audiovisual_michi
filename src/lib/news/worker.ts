import "server-only";
import type { TriggerResearchRunInput } from "@/lib/news/schema";
import {
  executeNewsResearchRun,
  type NewsServiceResult,
  type NewsSupabaseClient,
  type ResearchRunReport,
} from "@/lib/news/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Ejecuta una corrida programada de recopilación de noticias usando el cliente worker
 * (`service_role`), restringido en PostgreSQL para no poder aprobar ni publicar noticias.
 */
export async function executeScheduledNewsResearchRun(
  input: TriggerResearchRunInput,
): Promise<NewsServiceResult<ResearchRunReport>> {
  const adminClient = createSupabaseAdminClient() as unknown as NewsSupabaseClient;
  return executeNewsResearchRun(adminClient, input, {
    actorType: "worker",
    adminProfileId: null,
  });
}
