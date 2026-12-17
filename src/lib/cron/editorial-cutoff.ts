import "server-only";
import {
  createValidatedScriptVersion,
  generateScriptDraftForEdition,
  type ScriptsSupabaseClient,
} from "@/lib/scripts/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface EditorialCutoffOptions {
  client?: ScriptsSupabaseClient;
  broadcastDate?: string;
  useGemini?: boolean;
  now?: () => Date;
}

export interface EditorialCutoffReport {
  status: "executed" | "no_active_edition" | "already_has_script";
  broadcastDate: string;
  editionId: string | null;
  editionCode: string | null;
  assignedNewsIds: string[];
  scriptGenerated: boolean;
  scriptPersisted: boolean;
  scriptVersionId: string | null;
  costUsd: number;
  tokensUsed: number;
  note?: string;
}

export type EditorialCutoffResult =
  | { ok: true; data: EditorialCutoffReport }
  | { ok: false; statusCode: number; code: string; message: string };

function getMexicoCityDateIso(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * Ejecuta el corte editorial automático de las 04:30 AM CST (30 10 * * * UTC):
 * en ausencia de avance humano, asigna las notas evaluadas de mayor puntaje
 * (`ai_priority DESC`) a los segmentos disponibles de la edición activa y
 * genera/avanza el borrador de guion sin bloquear si falta aprobación humana.
 */
export async function executeEditorialCutoffRun(
  options?: EditorialCutoffOptions,
): Promise<EditorialCutoffResult> {
  const now = options?.now ? options.now() : new Date();
  const broadcastDate = options?.broadcastDate ?? getMexicoCityDateIso(now);
  const client =
    options?.client ??
    (createSupabaseAdminClient() as unknown as ScriptsSupabaseClient);

  const editionRes = await client
    .from("editions")
    .select("id, code, title, broadcast_date, status, target_duration_sec")
    .eq("status", "in_preparation")
    .order("broadcast_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1);

  if (editionRes.error) {
    return {
      ok: false,
      statusCode: 500,
      code: "CUTOFF_EDITION_QUERY_FAILED",
      message:
        editionRes.error.message ??
        "No fue posible consultar la edición activa para el corte editorial.",
    };
  }

  const edition = (editionRes.data?.[0] ?? null) as {
    id: string;
    code: string;
    title: string;
    broadcast_date: string;
    status: string;
    target_duration_sec: number;
  } | null;

  if (!edition) {
    return {
      ok: true,
      data: {
        status: "no_active_edition",
        broadcastDate,
        editionId: null,
        editionCode: null,
        assignedNewsIds: [],
        scriptGenerated: false,
        scriptPersisted: false,
        scriptVersionId: null,
        costUsd: 0,
        tokensUsed: 0,
        note: "No existe ninguna edición en estado 'in_preparation' para avanzar.",
      },
    };
  }

  const [segmentsRes, scriptsRes, topNewsRes] = await Promise.all([
    client
      .from("rundown_segments")
      .select(
        "id, position, slot_role, section_key, news_item_id, character_version_id, target_duration_sec",
      )
      .eq("edition_id", edition.id)
      .order("position", { ascending: true }),
    client
      .from("script_versions")
      .select("id, version_number")
      .eq("edition_id", edition.id)
      .order("version_number", { ascending: false })
      .limit(1),
    client
      .from("news_items")
      .select(
        "id, title, ai_priority, is_tragic, selection_gate, lifecycle_status, duplicate_of_news_item_id",
      )
      .is("duplicate_of_news_item_id", null)
      .order("ai_priority", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  if (segmentsRes.error || scriptsRes.error || topNewsRes.error) {
    const err = segmentsRes.error ?? scriptsRes.error ?? topNewsRes.error;
    return {
      ok: false,
      statusCode: 500,
      code: "CUTOFF_CONTEXT_FAILED",
      message:
        err?.message ??
        "No fue posible cargar escaleta, guiones o notas para el corte editorial.",
    };
  }

  const existingScripts = (scriptsRes.data ?? []) as Array<{
    id: string;
    version_number: number;
  }>;
  if (existingScripts.length > 0) {
    return {
      ok: true,
      data: {
        status: "already_has_script",
        broadcastDate,
        editionId: edition.id,
        editionCode: edition.code,
        assignedNewsIds: [],
        scriptGenerated: false,
        scriptPersisted: false,
        scriptVersionId: existingScripts[0].id,
        costUsd: 0,
        tokensUsed: 0,
        note: `La edición ya cuenta con guion humano/previo (v${existingScripts[0].version_number}); no se sobrescribe.`,
      },
    };
  }

  const segments = (segmentsRes.data ?? []) as Array<{
    id: string;
    position: number;
    slot_role: string;
    section_key: string;
    news_item_id: string | null;
    character_version_id: string;
    target_duration_sec: number;
  }>;

  const alreadyAssigned = new Set(
    segments
      .map((s) => s.news_item_id)
      .filter((id): id is string => Boolean(id)),
  );

  const candidates = (
    (topNewsRes.data ?? []) as Array<{
      id: string;
      title: string;
      ai_priority: number | null;
      is_tragic: boolean;
      selection_gate: string;
      lifecycle_status: string;
    }>
  ).filter((n) => !alreadyAssigned.has(n.id));

  const assignedNewsIds: string[] = [];
  const openSectionSlots = segments.filter(
    (s) => s.slot_role === "section" && !s.news_item_id,
  );

  for (const slot of openSectionSlots) {
    const candidateIdx = candidates.findIndex((c) => {
      if (alreadyAssigned.has(c.id)) return false;
      // Regla trágica: solo asignar notas trágicas a conducción central (CAT-01)
      if (c.is_tragic && slot.section_key !== "conduccion_central") {
        return false;
      }
      return true;
    });

    if (candidateIdx === -1) break;
    const chosen = candidates.splice(candidateIdx, 1)[0];
    alreadyAssigned.add(chosen.id);

    const upd = await client
      .from("rundown_segments")
      .update({
        news_item_id: chosen.id,
        editorial_notes: `Asignación automática por corte 04:30 AM CST (puntaje ${chosen.ai_priority ?? 0}).`,
      })
      .eq("id", slot.id);

    if (!upd.error) {
      assignedNewsIds.push(chosen.id);
    }
  }

  let scriptGenerated = false;
  let scriptPersisted = false;
  let scriptVersionId: string | null = null;
  let costUsd = 0;
  let tokensUsed = 0;
  let note: string | undefined;

  if (segments.length > 0) {
    const draftRes = await generateScriptDraftForEdition(client, edition.code, {
      useGemini: options?.useGemini ?? true,
      actorType: "worker",
      changeReason:
        "Corte editorial automático 04:30 AM CST: avance de guion con notas de mayor puntaje en ausencia humana.",
    });

    if (draftRes.ok) {
      scriptGenerated = true;
      costUsd = draftRes.data.costUsd;
      tokensUsed = draftRes.data.tokensUsed;

      const saveRes = await createValidatedScriptVersion(
        client,
        edition.code,
        null,
        draftRes.data.scriptBody,
      );
      if (saveRes.ok) {
        scriptPersisted = true;
        scriptVersionId = saveRes.data.id;
      } else {
        note = `Borrador generado sin persistir versión final: ${saveRes.message}`;
      }
    } else {
      note = draftRes.message;
    }
  } else {
    note = "La edición activa no tiene segmentos en escaleta para generar guion.";
  }

  try {
    await client.from("audit_events").insert({
      actor_type: "worker",
      actor_id: null,
      action: "editorial.cutoff_0430_executed",
      entity_type: "editions",
      entity_id: edition.id,
      version_ref: edition.code,
      after_state: {
        broadcastDate,
        assignedNewsIds,
        scriptGenerated,
        scriptPersisted,
        scriptVersionId,
        costUsd,
        tokensUsed,
      },
      reason:
        "Corte editorial automático 04:30 AM CST en ausencia humana.",
    });
  } catch {
    // Auditoría best-effort.
  }

  return {
    ok: true,
    data: {
      status: "executed",
      broadcastDate,
      editionId: edition.id,
      editionCode: edition.code,
      assignedNewsIds,
      scriptGenerated,
      scriptPersisted,
      scriptVersionId,
      costUsd,
      tokensUsed,
      note,
    },
  };
}
