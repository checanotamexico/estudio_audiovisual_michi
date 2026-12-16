import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface ChannelPublishConfirmation {
  externalPostId: string;
  externalUrl?: string;
}

export type ChannelPublisher = (input: {
  platform: string;
  deliverableVersionId: string;
  idempotencyKey: string;
  publicWebBaseUrl?: string;
}) => Promise<ChannelPublishConfirmation>;

export function areAllPublicationsConfirmed(
  publications: Array<{ status: string; external_post_id: string | null }>,
): boolean {
  return publications.length > 0 && publications.every(
    (publication) => publication.status === "published" && Boolean(publication.external_post_id),
  );
}

/**
 * Dispatches authorized publications only through a configured channel adapter.
 * A database row is marked published only after the adapter returns the remote
 * post ID; editions become published only after every publication is confirmed.
 */
export async function executeAuthorizedDistribution(
  editionId: string,
  publishToChannel?: ChannelPublisher,
) {
  if (!publishToChannel) {
    throw new Error("No hay adaptador de publicación de canal configurado.");
  }

  const supabase = await createSupabaseServerClient();
  const { data: edition, error: editionError } = await supabase
    .from("editions")
    .select("id, status, approved_final_version_id")
    .eq("id", editionId)
    .single();
  if (editionError || !edition || edition.status !== "approved" || !edition.approved_final_version_id) {
    throw new Error("El episodio/edición no tiene aprobación final vigente.");
  }

  const { data: pubs, error: publicationsError } = await supabase
    .from("publications")
    .select("id, deliverable_version_id, target_id, idempotency_key, status, external_post_id, publication_targets!inner(platform, integration_stage, is_active), deliverable_versions!inner(edition_id)")
    .eq("deliverable_version_id", edition.approved_final_version_id)
    .eq("deliverable_versions.edition_id", edition.id)
    .in("status", ["authorized", "retrying"]);
  if (publicationsError) throw new Error(`No se pudieron cargar los envíos autorizados: ${publicationsError.message}`);

  let failed = false;
  for (const publication of pubs ?? []) {
    if (publication.external_post_id) continue;
    const target = publication.publication_targets as unknown as {
      platform: string;
      integration_stage: string;
      is_active: boolean;
    };

    try {
      if (!target.is_active || target.integration_stage !== "production") {
        throw new Error(`El canal ${target.platform} no está habilitado para producción.`);
      }
      const confirmation = await publishToChannel({
        platform: target.platform,
        deliverableVersionId: publication.deliverable_version_id,
        idempotencyKey: publication.idempotency_key,
        ...(target.platform === "web"
          ? { publicWebBaseUrl: requirePublicWebBaseUrl() }
          : {}),
      });
      if (!confirmation?.externalPostId?.trim()) {
        throw new Error(`El canal ${target.platform} no confirmó un identificador remoto.`);
      }

      const { error } = await supabase
        .from("publications")
        .update({
          status: "published",
          external_post_id: confirmation.externalPostId,
          external_url: confirmation.externalUrl ?? null,
          published_at: new Date().toISOString(),
        })
        .eq("id", publication.id);
      if (error) throw new Error(`No se pudo guardar la confirmación de ${target.platform}: ${error.message}`);
    } catch (error) {
      failed = true;
      const message = error instanceof Error ? error.message : "Error desconocido al publicar.";
      const { error: updateError } = await supabase
        .from("publications")
        .update({ status: "error", last_error: message })
        .eq("id", publication.id);
      if (updateError) throw new Error(`Falló el envío y no se pudo registrar el error: ${updateError.message}`);
    }
  }

  const { data: allPublications, error: allError } = await supabase
    .from("publications")
    .select("id, status, external_post_id")
    .eq("deliverable_version_id", edition.approved_final_version_id);
  if (allError) throw new Error(`No se pudo confirmar el estado de todos los canales: ${allError.message}`);

  const allConfirmed = areAllPublicationsConfirmed(allPublications ?? []);
  if (failed || !allConfirmed) {
    await supabase.from("editions").update({ status: "partial_publication" }).eq("id", edition.id);
    throw new Error("La edición no se marcó como publicada: uno o más canales fallaron o carecen de confirmación remota.");
  }

  const { error: updateEditionError } = await supabase
    .from("editions")
    .update({ status: "published" })
    .eq("id", edition.id);
  if (updateEditionError) throw new Error(`Los canales confirmaron, pero no se pudo actualizar la edición: ${updateEditionError.message}`);
}

function requirePublicWebBaseUrl(): string {
  const value = process.env.PUBLIC_WEB_BASE_URL?.trim();
  if (!value) throw new Error("Falta la variable obligatoria PUBLIC_WEB_BASE_URL.");
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("PUBLIC_WEB_BASE_URL debe ser una URL HTTPS válida.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("PUBLIC_WEB_BASE_URL debe usar HTTPS.");
  }
  return parsed.origin;
}
