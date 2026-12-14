import { canonicalizeJsonValue } from "@/lib/studio/governance";
import type { MediaAssetClass } from "@/lib/storage/types";
import {
  ENVIRONMENT_CATEGORIES,
  PROP_CATEGORIES,
  type SceneryApprovalGate,
  type SceneryApprovalRecord,
  type SceneryCategory,
  type SceneryDisplayStatus,
  type SceneryItemKind,
  type SceneryLifecycleStatus,
  type SceneryLinkType,
} from "@/lib/scenery/types";

const ENV_CATEGORY_SET = new Set<string>(ENVIRONMENT_CATEGORIES);
const PROP_CATEGORY_SET = new Set<string>(PROP_CATEGORIES);

const ALLOWED_VISUAL_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ALLOWED_MODEL3D_MIMES = new Set([
  "model/gltf-binary",
  "model/gltf+json",
  "application/octet-stream",
]);

export function isCategoryValidForKind(
  itemKind: SceneryItemKind,
  category: SceneryCategory,
): boolean {
  if (itemKind === "environment") {
    return ENV_CATEGORY_SET.has(category);
  }
  return PROP_CATEGORY_SET.has(category);
}

/**
 * Construye el payload JSON canónico determinista para calcular `spec_sha256`
 * de cada versión inmutable en `studio_scenery_versions` (US-018).
 */
export function buildSceneryVersionSpecPayload(input: {
  sceneryItemId: string;
  versionNumber: number;
  parentVersionId: string | null;
  visualStyleSpec: Record<string, unknown>;
  spatialAndPropsSpec: Record<string, unknown>;
  technicalMetadata: Record<string, unknown>;
  visualRefAssetId: string;
  model3dAssetId: string | null;
  additionalRefAssetIds: readonly string[];
}): string {
  return canonicalizeJsonValue({
    sceneryItemId: input.sceneryItemId,
    versionNumber: input.versionNumber,
    parentVersionId: input.parentVersionId,
    visualStyleSpec: input.visualStyleSpec,
    spatialAndPropsSpec: input.spatialAndPropsSpec,
    technicalMetadata: input.technicalMetadata,
    visualRefAssetId: input.visualRefAssetId,
    model3dAssetId: input.model3dAssetId,
    additionalRefAssetIds: [...input.additionalRefAssetIds].sort(),
  });
}

/**
 * Evalúa el historial append-only de `editorial_approvals` (ámbito `scenery_version`)
 * para una versión concreta, determinando la aprobación vigente no revocada.
 */
export function evaluateSceneryApprovalHistory(
  sceneryVersionId: string,
  approvals: readonly SceneryApprovalRecord[],
): {
  readonly activeApproval: SceneryApprovalRecord | null;
  readonly history: readonly SceneryApprovalRecord[];
} {
  const versionHistory = approvals
    .filter((entry) => entry.sceneryVersionId === sceneryVersionId)
    .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt));

  const revokedByMap = new Map<string, string>();
  for (const entry of versionHistory) {
    if (entry.decision === "revoked" && entry.revokesApprovalId) {
      revokedByMap.set(entry.revokesApprovalId, entry.id);
    }
  }

  const enriched: SceneryApprovalRecord[] = versionHistory.map((entry) => {
    const revokedBy = revokedByMap.get(entry.id) ?? null;
    return {
      ...entry,
      isActive: entry.decision === "approved" && revokedBy === null,
      revokedByApprovalId: revokedBy,
    };
  });

  const activeApproval = enriched.find((entry) => entry.isActive) ?? null;
  return { activeApproval, history: enriched };
}

/**
 * Verifica que una versión de entorno/utilería cuente con aprobación editorial humana
 * vigente y no revocada antes de permitir su activación.
 */
export function isSceneryVersionEligibleForActivation(params: {
  approvalGate: SceneryApprovalGate;
  approvalId: string | null;
  activeApproval: SceneryApprovalRecord | null;
}): boolean {
  return (
    params.approvalGate === "approved" &&
    params.approvalId !== null &&
    params.activeApproval !== null &&
    params.activeApproval.id === params.approvalId &&
    params.activeApproval.isActive
  );
}

/**
 * Clasificación visual clara requerida en Fase 3:
 * aprobado, pendiente, rechazado o archivado.
 */
export function resolveSceneryDisplayStatus(params: {
  lifecycleStatus: SceneryLifecycleStatus;
  activeVersionEligible: boolean;
  latestVersionGate: SceneryApprovalGate | null;
  hasAnyApprovedVersion: boolean;
}): SceneryDisplayStatus {
  if (params.lifecycleStatus === "archived") {
    return "archived";
  }
  if (params.lifecycleStatus === "active" && params.activeVersionEligible) {
    return "approved";
  }
  if (params.hasAnyApprovedVersion && params.latestVersionGate === "approved") {
    return "approved";
  }
  if (params.latestVersionGate === "rejected") {
    return "rejected";
  }
  return "pending";
}

/**
 * Valida las reglas de asociación gobernadas entre escenarios, utilería, personajes y secciones.
 */
export function validateSceneryLinkRule(params: {
  sourceItemId: string;
  sourceKind: SceneryItemKind;
  linkType: SceneryLinkType;
  relatedItemId?: string | null;
  relatedKind?: SceneryItemKind | null;
  characterId?: string | null;
  sectionKey?: string | null;
}): { valid: true } | { valid: false; reason: string } {
  if (params.linkType === "environment_prop") {
    if (!params.relatedItemId) {
      return {
        valid: false,
        reason: "Debes indicar el objeto de utilería (prop) a vincular.",
      };
    }
    if (params.relatedItemId === params.sourceItemId) {
      return {
        valid: false,
        reason: "Un elemento no puede vincularse consigo mismo.",
      };
    }
    if (params.sourceKind !== "environment" || params.relatedKind !== "prop") {
      return {
        valid: false,
        reason:
          "Una relación environment_prop solo puede vincular un escenario (environment) con un objeto de utilería (prop).",
      };
    }
    return { valid: true };
  }

  if (params.linkType === "character_scenery") {
    if (!params.characterId) {
      return {
        valid: false,
        reason: "Debes indicar un personaje oficial válido para la asociación.",
      };
    }
    return { valid: true };
  }

  if (!params.sectionKey || params.sectionKey.trim().length === 0) {
    return {
      valid: false,
      reason: "Debes indicar una clave de sección válida para la asociación.",
    };
  }
  return { valid: true };
}

/**
 * Valida la integridad de tipo y MIME de los activos referenciados desde `media_assets`
 * para referencias visuales y modelos 3D de entornos y utilería.
 */
export function validateSceneryMediaReference(params: {
  role: "visual" | "model3d";
  assetClass: MediaAssetClass;
  mimeType: string;
}): { valid: true } | { valid: false; reason: string } {
  const mime = params.mimeType.trim().toLowerCase();

  if (params.role === "visual") {
    if (
      params.assetClass !== "scene_background" &&
      params.assetClass !== "original_source"
    ) {
      return {
        valid: false,
        reason: `La referencia visual debe ser de clase scene_background u original_source (recibido: ${params.assetClass}).`,
      };
    }
    if (!ALLOWED_VISUAL_MIMES.has(mime)) {
      return {
        valid: false,
        reason: `Tipo MIME "${params.mimeType}" inválido para referencia visual de escenario/utilería (usa PNG, JPEG o WEBP).`,
      };
    }
    return { valid: true };
  }

  if (
    params.assetClass !== "original_source" &&
    params.assetClass !== "character_3d_model"
  ) {
    return {
      valid: false,
      reason: `El modelo 3D debe referenciar un activo de clase original_source o character_3d_model (recibido: ${params.assetClass}).`,
    };
  }
  if (!ALLOWED_MODEL3D_MIMES.has(mime)) {
    return {
      valid: false,
      reason: `Tipo MIME "${params.mimeType}" inválido para modelo 3D (usa model/gltf-binary, model/gltf+json o application/octet-stream).`,
    };
  }
  return { valid: true };
}
