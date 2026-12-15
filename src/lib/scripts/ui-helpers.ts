import type {
  CoverageMode,
  OfficialCharacterCode,
  ScriptBlockKind,
  ScriptEditionType,
  ScriptSegmentV1,
  ScriptVersionRecord,
  SlotRole,
  ToneDirective,
} from "@/lib/scripts/types";

export function formatSecondsAsMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function reorderIdsByDirection(
  ids: readonly string[],
  index: number,
  direction: "up" | "down",
): string[] {
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (
    index < 0 ||
    index >= ids.length ||
    targetIndex < 0 ||
    targetIndex >= ids.length
  ) {
    return [...ids];
  }
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

export const EDITION_TYPE_LABELS: Record<ScriptEditionType, string> = {
  daily_regular: "Diaria regular (900 s)",
  festive_special: "Especial festiva",
  extraordinary_special: "Especial extraordinaria",
};

export const SLOT_ROLE_LABELS: Record<SlotRole, string> = {
  opening: "Apertura (CAT-01)",
  section: "Sección",
  closing: "Cierre (CAT-01)",
};

export const COVERAGE_MODE_LABELS: Record<CoverageMode, string> = {
  news: "Noticia",
  context: "Contexto (US-013)",
  follow_up: "Seguimiento (US-013)",
  public_service: "Servicio público (US-013)",
  institutional: "Institucional",
};

export const SCRIPT_BLOCK_KIND_LABELS: Record<ScriptBlockKind, string> = {
  fact: "Hecho verificado",
  statement: "Declaración atribuida",
  context: "Contexto",
  opinion: "Opinión / análisis",
  transition: "Transición",
  public_service: "Servicio público",
};

export const TONE_DIRECTIVE_LABELS: Record<ToneDirective, string> = {
  serious_sober: "Serio y sobrio",
  informative: "Informativo",
  analytical: "Analítico",
  warm_local: "Cercano / local",
  dynamic: "Dinámico",
};

export const GATE_STATUS_LABELS: Record<string, string> = {
  not_required: "No requerida",
  awaiting_approval: "Pendiente de aprobación",
  approved: "Aprobada",
  rejected: "Rechazada",
  correction_requested: "Corrección solicitada",
  revoked: "Revocada",
  draft: "Borrador",
  superseded: "Sustituida",
  in_preparation: "En preparación",
  proposal_pending: "Propuesta pendiente",
};

export function formatGateLabel(value: string): string {
  return GATE_STATUS_LABELS[value] ?? value;
}

export function getGateBadgeClass(value: string): string {
  switch (value) {
    case "approved":
      return "border-emerald-400/35 bg-emerald-400/15 text-emerald-200";
    case "awaiting_approval":
    case "proposal_pending":
    case "in_preparation":
    case "draft":
      return "border-amber-300/35 bg-amber-300/15 text-amber-200";
    case "rejected":
    case "revoked":
    case "correction_requested":
      return "border-rose-400/35 bg-rose-500/15 text-rose-200";
    case "superseded":
      return "border-slate-500/35 bg-slate-500/15 text-slate-300";
    default:
      return "border-white/15 bg-white/5 text-slate-300";
  }
}

export function getDefaultEditionCode(dateIso?: string): string {
  const iso = (dateIso ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
  return `MN-${iso}`;
}

export function getDefaultTargetPublishAt(broadcastDate: string): string {
  // 08:00 hora del centro de México (UTC-6 estándar)
  return `${broadcastDate}T08:00:00-06:00`;
}

export interface ScriptSegmentDiffSummary {
  rundownSegmentId: string;
  position: number;
  headlineBefore: string | null;
  headlineAfter: string | null;
  status: "added" | "removed" | "modified" | "unchanged";
  changes: string[];
}

export interface ScriptVersionDiffResult {
  fromVersionNumber: number;
  toVersionNumber: number;
  rundownFingerprintChanged: boolean;
  editorialStateFingerprintChanged: boolean;
  contentShaChanged: boolean;
  segments: ScriptSegmentDiffSummary[];
}

function summarizeSegmentChanges(
  before: ScriptSegmentV1,
  after: ScriptSegmentV1,
): string[] {
  const changes: string[] = [];
  if (before.position !== after.position) {
    changes.push(`Posición: ${before.position} → ${after.position}`);
  }
  if (before.headline !== after.headline) {
    changes.push(`Titular actualizado`);
  }
  if (before.toneDirective !== after.toneDirective) {
    changes.push(`Tono: ${before.toneDirective} → ${after.toneDirective}`);
  }
  if (before.characterCode !== after.characterCode) {
    changes.push(`Personaje: ${before.characterCode} → ${after.characterCode}`);
  }
  if (
    before.timing.segmentAudiovisualDurationSec !==
    after.timing.segmentAudiovisualDurationSec
  ) {
    changes.push(
      `Duración: ${before.timing.segmentAudiovisualDurationSec}s → ${after.timing.segmentAudiovisualDurationSec}s`,
    );
  }
  if (before.blocks.length !== after.blocks.length) {
    changes.push(`Bloques: ${before.blocks.length} → ${after.blocks.length}`);
  } else {
    let editedBlocks = 0;
    for (let i = 0; i < before.blocks.length; i++) {
      const b1 = before.blocks[i];
      const b2 = after.blocks[i];
      if (
        b1.blockKind !== b2.blockKind ||
        b1.text !== b2.text ||
        b1.attribution !== b2.attribution ||
        b1.verificationCaveat !== b2.verificationCaveat ||
        b1.statementBasis !== b2.statementBasis
      ) {
        editedBlocks++;
      }
    }
    if (editedBlocks > 0) {
      changes.push(
        `${editedBlocks} ${editedBlocks === 1 ? "bloque editado" : "bloques editados"}`,
      );
    }
  }
  if (
    before.productionNotes.lowerThirdText !==
      after.productionNotes.lowerThirdText ||
    before.productionNotes.cameraFramingHint !==
      after.productionNotes.cameraFramingHint
  ) {
    changes.push("Notas de producción actualizadas");
  }
  return changes;
}

export function diffScriptVersions(
  older: ScriptVersionRecord,
  newer: ScriptVersionRecord,
): ScriptVersionDiffResult {
  const beforeMap = new Map(
    (older.scriptBody?.segments ?? []).map((s) => [s.rundownSegmentId, s]),
  );
  const afterMap = new Map(
    (newer.scriptBody?.segments ?? []).map((s) => [s.rundownSegmentId, s]),
  );

  const allIds = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()]));
  const segments: ScriptSegmentDiffSummary[] = allIds.map((segId) => {
    const before = beforeMap.get(segId) ?? null;
    const after = afterMap.get(segId) ?? null;
    if (!before && after) {
      return {
        rundownSegmentId: segId,
        position: after.position,
        headlineBefore: null,
        headlineAfter: after.headline,
        status: "added",
        changes: [`Segmento agregado en posición ${after.position}`],
      };
    }
    if (before && !after) {
      return {
        rundownSegmentId: segId,
        position: before.position,
        headlineBefore: before.headline,
        headlineAfter: null,
        status: "removed",
        changes: [`Segmento eliminado (antes en posición ${before.position})`],
      };
    }
    const changes = summarizeSegmentChanges(before!, after!);
    return {
      rundownSegmentId: segId,
      position: after!.position,
      headlineBefore: before!.headline,
      headlineAfter: after!.headline,
      status: changes.length > 0 ? "modified" : "unchanged",
      changes,
    };
  });

  segments.sort((a, b) => a.position - b.position);

  return {
    fromVersionNumber: older.versionNumber,
    toVersionNumber: newer.versionNumber,
    rundownFingerprintChanged:
      older.scriptBody?.rundownFingerprintSha256 !==
      newer.scriptBody?.rundownFingerprintSha256,
    editorialStateFingerprintChanged:
      older.scriptBody?.editorialStateFingerprintSha256 !==
      newer.scriptBody?.editorialStateFingerprintSha256,
    contentShaChanged: older.contentSha256 !== newer.contentSha256,
    segments,
  };
}

export function getMissingOfficialCharacters(
  presentCodes: readonly OfficialCharacterCode[],
  requiredCodes: readonly OfficialCharacterCode[],
): OfficialCharacterCode[] {
  const set = new Set(presentCodes);
  return requiredCodes.filter((code) => !set.has(code));
}
