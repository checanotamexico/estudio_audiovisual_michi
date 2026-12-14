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
  type SceneryVersionRecord,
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
 * para referencias visuales, modelos 3D y referencias adicionales de entornos y utilería.
 */
export function validateSceneryMediaReference(params: {
  role: "visual" | "model3d" | "additional";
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

  if (params.role === "model3d") {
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

  // role === "additional": solo se permiten referencias visuales o modelos 3D compatibles con escenarios/utilería.
  const isValidVisualAdditional =
    (params.assetClass === "scene_background" ||
      params.assetClass === "original_source") &&
    ALLOWED_VISUAL_MIMES.has(mime);
  const isValidModel3dAdditional =
    (params.assetClass === "original_source" ||
      params.assetClass === "character_3d_model") &&
    ALLOWED_MODEL3D_MIMES.has(mime);

  if (!isValidVisualAdditional && !isValidModel3dAdditional) {
    return {
      valid: false,
      reason: `La referencia adicional (${params.assetClass}, ${params.mimeType}) es incompatible con el propósito de escenarios/utilería (solo imágenes PNG/JPEG/WEBP de scene_background/original_source o modelos 3D GLB/GLTF).`,
    };
  }
  return { valid: true };
}

/**
 * Valida la propiedad y ámbito de un activo en `media_assets` antes de vincularlo
 * a una versión de escenario o utilería (AUD-05).
 */
export function validateSceneryAssetOwnership(params: {
  sceneryItemId: string;
  assetId: string;
  role: "visual" | "model3d" | "additional";
  characterId: string | null;
  isReusable: boolean;
  technicalMetadata: Record<string, unknown> | null;
}): { valid: true } | { valid: false; reason: string } {
  if (params.characterId !== null) {
    return {
      valid: false,
      reason: `El activo ${params.assetId} pertenece a un personaje oficial (character_id asignado) y no puede vincularse como referencia (${params.role}) de escenario/utilería.`,
    };
  }

  const rawBoundItemId = params.technicalMetadata?.scenery_item_id;
  const boundSceneryItemId =
    typeof rawBoundItemId === "string" && rawBoundItemId.trim().length > 0
      ? rawBoundItemId.trim()
      : null;

  if (
    boundSceneryItemId !== null &&
    boundSceneryItemId !== params.sceneryItemId &&
    !params.isReusable
  ) {
    return {
      valid: false,
      reason: `El activo ${params.assetId} está asignado de forma exclusiva a otro escenario/utilería (${boundSceneryItemId}) y no está marcado como reutilizable.`,
    };
  }

  return { valid: true };
}

export interface SceneryVersionReviewReadiness {
  readonly hasCompleteMetadataRecord: boolean;
  readonly hasLiveProductiveVisualPreview: boolean;
  readonly missingAssetIds: readonly string[];
  readonly ephemeralMissingInMemoryIds: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * Evalúa si la versión seleccionada tiene sus recursos completos y disponibles para
 * sustentar una revisión editorial informada antes de aprobar o activar (AUD-03).
 */
export function evaluateSceneryVersionReviewReadiness(
  version: SceneryVersionRecord,
): SceneryVersionReviewReadiness {
  const missingAssetIds: string[] = [];
  const ephemeralMissingInMemoryIds: string[] = [];
  const warnings: string[] = [];

  if (!version.visualRefAsset) {
    missingAssetIds.push(version.visualRefAssetId);
    warnings.push(
      `No se encontró el registro de la referencia visual maestra (${version.visualRefAssetId}) en media_assets.`,
    );
  } else if (
    !version.visualRefAsset.signedPreview?.isProductive &&
    !version.visualRefAsset.signedPreview?.existsInLocalMemory
  ) {
    ephemeralMissingInMemoryIds.push(version.visualRefAsset.id);
    warnings.push(
      `El binario de la referencia visual maestra (${version.visualRefAsset.storageKey}) no está disponible en memoria local (adaptador efímero Opción B).`,
    );
  }

  if (version.model3dAssetId) {
    if (!version.model3dAsset) {
      missingAssetIds.push(version.model3dAssetId);
      warnings.push(
        `No se encontró el registro del modelo 3D (${version.model3dAssetId}) en media_assets.`,
      );
    } else if (
      !version.model3dAsset.signedPreview?.isProductive &&
      !version.model3dAsset.signedPreview?.existsInLocalMemory
    ) {
      ephemeralMissingInMemoryIds.push(version.model3dAsset.id);
      warnings.push(
        `El binario del modelo 3D (${version.model3dAsset.storageKey}) no está disponible en memoria local (adaptador efímero Opción B).`,
      );
    }
  }

  const resolvedAdditionalIds = new Set(version.additionalRefAssets.map((a) => a.id));
  for (const extraId of version.additionalRefAssetIds) {
    if (!resolvedAdditionalIds.has(extraId)) {
      missingAssetIds.push(extraId);
      warnings.push(
        `No se encontró el registro de la referencia adicional (${extraId}) en media_assets.`,
      );
    }
  }
  for (const extraAsset of version.additionalRefAssets) {
    if (
      !extraAsset.signedPreview?.isProductive &&
      !extraAsset.signedPreview?.existsInLocalMemory
    ) {
      ephemeralMissingInMemoryIds.push(extraAsset.id);
      warnings.push(
        `El binario de la referencia adicional (${extraAsset.storageKey}) no está disponible en memoria local (adaptador efímero Opción B).`,
      );
    }
  }

  const hasCompleteMetadataRecord = missingAssetIds.length === 0;
  const hasLiveProductiveVisualPreview =
    hasCompleteMetadataRecord &&
    Boolean(version.visualRefAsset?.signedPreview?.isProductive) &&
    ephemeralMissingInMemoryIds.length === 0;

  return {
    hasCompleteMetadataRecord,
    hasLiveProductiveVisualPreview,
    missingAssetIds,
    ephemeralMissingInMemoryIds,
    warnings,
  };
}
