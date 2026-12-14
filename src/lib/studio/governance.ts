import {
  DOC06_REVIEW_AREAS,
  OFFICIAL_CHARACTER_CODES,
  type CharacterApprovalGate,
  type Doc06ApprovalRecord,
  type Doc06AreaStatus,
  type Doc06VersionSummary,
  type OfficialCharacterCode,
} from "@/lib/studio/types";
import type { AssetRetentionClass, MediaAssetClass } from "@/lib/storage/types";

const OFFICIAL_CODE_SET = new Set<string>(OFFICIAL_CHARACTER_CODES);

export function isOfficialCharacterCode(
  code: string,
): code is OfficialCharacterCode {
  return OFFICIAL_CODE_SET.has(code);
}

/**
 * Serialización JSON determinista con llaves ordenadas recursivamente
 * para garantizar un `spec_sha256` reproducible sobre la especificación canónica
 * de cada versión de personaje (US-015 / US-016 / US-017).
 */
export function canonicalizeJsonValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJsonValue(item)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const entries = sortedKeys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalizeJsonValue(record[key])}`);

  return `{${entries.join(",")}}`;
}

export function buildCharacterVersionSpecPayload(input: {
  characterId: string;
  versionNumber: number;
  parentVersionId: string | null;
  canonicalColorsHex: Record<string, string>;
  wardrobeAndTraits: Record<string, unknown>;
  narrativeStyle: Record<string, unknown>;
  voiceProfileSpec: Record<string, unknown>;
  visualRefAssetId: string;
  voiceRefAssetId: string | null;
  model3dAssetId: string | null;
}): string {
  return canonicalizeJsonValue({
    characterId: input.characterId,
    versionNumber: input.versionNumber,
    parentVersionId: input.parentVersionId,
    canonicalColorsHex: input.canonicalColorsHex,
    wardrobeAndTraits: input.wardrobeAndTraits,
    narrativeStyle: input.narrativeStyle,
    voiceProfileSpec: input.voiceProfileSpec,
    visualRefAssetId: input.visualRefAssetId,
    voiceRefAssetId: input.voiceRefAssetId,
    model3dAssetId: input.model3dAssetId,
  });
}

/**
 * Evalúa la vigencia exacta de las 4 áreas obligatorias DOC-06 para una
 * `character_version_id` concreta, replicando exactamente la semántica de
 * `public.has_complete_doc06_governance(uuid)` (migración 0004).
 */
export function evaluateDoc06VersionStatus(
  characterVersionId: string,
  approvals: readonly Doc06ApprovalRecord[],
): Doc06VersionSummary {
  const versionHistory = approvals
    .filter((entry) => entry.characterVersionId === characterVersionId)
    .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt));

  const revokedIds = new Map<string, string>();
  for (const entry of versionHistory) {
    if (entry.decision === "revoked" && entry.revokesInitialApprovalId) {
      revokedIds.set(entry.revokesInitialApprovalId, entry.id);
    }
  }

  const enrichedHistory: Doc06ApprovalRecord[] = versionHistory.map((entry) => {
    const revokedBy = revokedIds.get(entry.id) ?? null;
    return {
      ...entry,
      isActive: entry.decision === "approved" && revokedBy === null,
      revokedByApprovalId: revokedBy,
    };
  });

  const areas: Doc06AreaStatus[] = DOC06_REVIEW_AREAS.map((area) => {
    const areaEntries = enrichedHistory.filter((entry) => entry.reviewArea === area);
    const activeApproval = areaEntries.find((entry) => entry.isActive) ?? null;
    const latestDecision = areaEntries[0] ?? null;

    let status: Doc06AreaStatus["status"] = "pending";
    if (activeApproval) {
      status = "approved";
    } else if (latestDecision?.decision === "rejected") {
      status = "rejected";
    } else if (latestDecision?.decision === "revoked") {
      status = "revoked";
    }

    return {
      area,
      status,
      activeApproval,
      latestDecision,
    };
  });

  const missingAreas = areas
    .filter((item) => item.status !== "approved")
    .map((item) => item.area);

  const approvedCount = DOC06_REVIEW_AREAS.length - missingAreas.length;

  return {
    characterVersionId,
    areas,
    approvedCount,
    missingAreas,
    isComplete: missingAreas.length === 0,
    history: enrichedHistory,
  };
}

/**
 * Replica exactamente `public.is_character_version_production_ready(uuid)`:
 * el personaje debe estar activo, con gobernanza DOC-06 completa y la versión
 * específica debe tener las 4 áreas DOC-06 vigentes (o aprobación editorial vigente).
 */
export function isCharacterVersionProductionReady(params: {
  characterIsActive: boolean;
  initialGovernanceComplete: boolean;
  doc06Complete: boolean;
  approvalGate: CharacterApprovalGate;
}): boolean {
  return (
    params.characterIsActive &&
    params.initialGovernanceComplete &&
    (params.doc06Complete || params.approvalGate === "approved")
  );
}

/**
 * Valida las invariantes editoriales de los 8 personajes oficiales (PRD §6 / migración 0004):
 * únicamente Gatalina Ríos (CAT-01) puede abrir/cerrar y presentar noticias trágicas.
 */
export function validateCharacterEditorialRoleInvariants(params: {
  code: string;
  isOpenerCloser: boolean;
  canPresentTragicNews: boolean;
}): { valid: true } | { valid: false; reason: string } {
  const isCat01 = params.code === "CAT-01";
  if (params.isOpenerCloser !== isCat01) {
    return {
      valid: false,
      reason: "Únicamente Gatalina Ríos (CAT-01) puede abrir y cerrar el noticiero.",
    };
  }
  if (params.canPresentTragicNews !== isCat01) {
    return {
      valid: false,
      reason: "Únicamente Gatalina Ríos (CAT-01) puede presentar noticias trágicas.",
    };
  }
  return { valid: true };
}

export const ALLOWED_MIME_BY_ASSET_CLASS: Partial<
  Record<MediaAssetClass, readonly string[]>
> = {
  character_master_image: ["image/png", "image/jpeg", "image/webp"],
  voice_master_sample: [
    "audio/wav",
    "audio/x-wav",
    "audio/mpeg",
    "audio/ogg",
    "audio/flac",
    "audio/webm",
  ],
  voice_stem: [
    "audio/wav",
    "audio/x-wav",
    "audio/mpeg",
    "audio/ogg",
    "audio/flac",
  ],
  character_3d_model: [
    "model/gltf-binary",
    "model/gltf+json",
    "application/octet-stream",
  ],
  original_source: [
    "image/png",
    "image/jpeg",
    "image/webp",
    "audio/wav",
    "audio/x-wav",
    "audio/mpeg",
    "audio/flac",
    "model/gltf-binary",
    "model/gltf+json",
    "application/pdf",
    "application/octet-stream",
  ],
  scene_background: ["image/png", "image/jpeg", "image/webp"],
};

export const MAX_BYTE_SIZE_BY_ASSET_CLASS: Partial<Record<MediaAssetClass, number>> = {
  character_master_image: 25 * 1024 * 1024, // 25 MB
  voice_master_sample: 50 * 1024 * 1024, // 50 MB
  voice_stem: 50 * 1024 * 1024, // 50 MB
  character_3d_model: 100 * 1024 * 1024, // 100 MB
  original_source: 100 * 1024 * 1024, // 100 MB
};

export function validateAssetContract(params: {
  assetClass: MediaAssetClass;
  mimeType: string;
  byteSize: number;
  retentionClass: AssetRetentionClass;
  expiresAt: string | null;
  durationMs: number | null;
}): { valid: true } | { valid: false; reason: string } {
  const normalizedMime = params.mimeType.trim().toLowerCase();
  const allowedMimes = ALLOWED_MIME_BY_ASSET_CLASS[params.assetClass];
  if (allowedMimes && !allowedMimes.includes(normalizedMime)) {
    return {
      valid: false,
      reason: `Tipo MIME "${params.mimeType}" no permitido para ${params.assetClass}. Permitidos: ${allowedMimes.join(", ")}.`,
    };
  }

  const maxBytes = MAX_BYTE_SIZE_BY_ASSET_CLASS[params.assetClass] ?? 100 * 1024 * 1024;
  if (params.byteSize <= 0 || params.byteSize > maxBytes) {
    return {
      valid: false,
      reason: `Tamaño de archivo inválido (${params.byteSize} bytes; máximo permitido ${maxBytes} bytes).`,
    };
  }

  if (params.assetClass === "voice_master_sample") {
    if (params.durationMs !== null && (params.durationMs < 1000 || params.durationMs > 600_000)) {
      return {
        valid: false,
        reason:
          "La duración de una muestra maestra de voz debe estar entre 1 segundo (1000 ms) y 10 minutos (600000 ms).",
      };
    }
  }

  // Coherencia exacta con el CHECK de retención de 0003_audit_events_and_media_assets_base.sql
  if (params.retentionClass === "intermediate_90d" && !params.expiresAt) {
    return {
      valid: false,
      reason: "Los activos con retention_class = intermediate_90d requieren fecha expires_at.",
    };
  }

  if (params.retentionClass !== "intermediate_90d" && params.expiresAt !== null) {
    return {
      valid: false,
      reason: `Los activos con retention_class = ${params.retentionClass} no deben tener fecha de expiración.`,
    };
  }

  return { valid: true };
}
