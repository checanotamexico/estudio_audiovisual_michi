import type { MediaAssetRecord, StorageRuntimeStatus, StudioAuditEventItem } from "@/lib/studio/types";

export const SCENERY_ITEM_KINDS = ["environment", "prop"] as const;
export type SceneryItemKind = (typeof SCENERY_ITEM_KINDS)[number];

export const ENVIRONMENT_CATEGORIES = [
  "interior_scene",
  "exterior_scene",
  "tv_set",
  "urban_regional_ambient",
] as const;
export type EnvironmentCategory = (typeof ENVIRONMENT_CATEGORIES)[number];

export const PROP_CATEGORIES = [
  "furniture",
  "prop_object",
  "decorative_element",
  "ambient_element",
] as const;
export type PropCategory = (typeof PROP_CATEGORIES)[number];

export const SCENERY_CATEGORIES = [
  ...ENVIRONMENT_CATEGORIES,
  ...PROP_CATEGORIES,
] as const;
export type SceneryCategory = (typeof SCENERY_CATEGORIES)[number];

export const SCENERY_LIFECYCLE_STATUSES = [
  "draft",
  "active",
  "archived",
] as const;
export type SceneryLifecycleStatus =
  (typeof SCENERY_LIFECYCLE_STATUSES)[number];

export const SCENERY_APPROVAL_GATES = [
  "awaiting_approval",
  "approved",
  "rejected",
] as const;
export type SceneryApprovalGate = (typeof SCENERY_APPROVAL_GATES)[number];

export const SCENERY_DISPLAY_STATUSES = [
  "approved",
  "pending",
  "rejected",
  "archived",
] as const;
export type SceneryDisplayStatus = (typeof SCENERY_DISPLAY_STATUSES)[number];

export const SCENERY_LINK_TYPES = [
  "environment_prop",
  "character_scenery",
  "section_scenery",
] as const;
export type SceneryLinkType = (typeof SCENERY_LINK_TYPES)[number];

export const SCENERY_ITEM_KIND_LABELS: Record<SceneryItemKind, string> = {
  environment: "Escenario / Entorno",
  prop: "Mobiliario / Utilería",
};

export const SCENERY_CATEGORY_LABELS: Record<
  SceneryCategory,
  { readonly title: string; readonly kind: SceneryItemKind; readonly description: string }
> = {
  interior_scene: {
    title: "Escenario interior",
    kind: "environment",
    description: "Redacción, oficinas, interiores editoriales o espacios cerrados.",
  },
  exterior_scene: {
    title: "Escenario exterior",
    kind: "environment",
    description: "Calles, plazas, exteriores diurnos o nocturnos para reportajes.",
  },
  tv_set: {
    title: "Set de televisión",
    kind: "environment",
    description: "Estudio principal, mesa de conducción, pantallas y tiros de cámara.",
  },
  urban_regional_ambient: {
    title: "Ambiente urbano / regional",
    kind: "environment",
    description: "Contextos de CDMX, EdoMex, Valle de México, Querétaro o cobertura nacional.",
  },
  furniture: {
    title: "Mobiliario",
    kind: "prop",
    description: "Escritorios, sillas de conducción, atriles, estantería o mobiliario de estudio.",
  },
  prop_object: {
    title: "Utilería",
    kind: "prop",
    description: "Micrófonos, tabletas, carpetas editoriales, tazas, lentes y accesorios en cámara.",
  },
  decorative_element: {
    title: "Objeto decorativo",
    kind: "prop",
    description: "Cuadros, señalética de estudio, plantas, trofeos y detalles de identidad visual.",
  },
  ambient_element: {
    title: "Elemento de ambientación",
    kind: "prop",
    description: "Luminarias, pantallas secundarias, señalización vial o elementos atmosféricos.",
  },
};

export const SCENERY_DISPLAY_STATUS_LABELS: Record<SceneryDisplayStatus, string> = {
  approved: "Aprobado",
  pending: "Pendiente",
  rejected: "Rechazado",
  archived: "Archivado",
};

export const SCENERY_CANONICAL_SECTIONS: ReadonlyArray<{
  readonly key: string;
  readonly label: string;
}> = [
  { key: "conduccion_central", label: "Conducción central (apertura / cierre)" },
  { key: "calle_vida_urbana", label: "Calle y vida urbana" },
  { key: "analisis_politico", label: "Análisis político" },
  { key: "espectaculos_tendencias", label: "Espectáculos y tendencias" },
  { key: "costumbres_vida_local", label: "Costumbres y vida local" },
  { key: "verificacion_neta_o_fake", label: "Verificación «¿Neta o fake?»" },
  { key: "clima_horoscopo", label: "Clima y horóscopo" },
  { key: "deportes", label: "Deportes" },
  { key: "especial_institucional", label: "Edición especial / institucional" },
];

export interface SceneryApprovalRecord {
  readonly id: string;
  readonly sceneryVersionId: string;
  readonly decision: "approved" | "rejected" | "revoked" | "exception_approved";
  readonly revokesApprovalId: string | null;
  readonly targetVersionNumber: number | null;
  readonly targetSha256: string | null;
  readonly decidedBy: string;
  readonly decidedByName: string;
  readonly decidedAt: string;
  readonly rationale: string | null;
  readonly isActive: boolean;
  readonly revokedByApprovalId: string | null;
}

export interface SceneryVersionRecord {
  readonly id: string;
  readonly sceneryItemId: string;
  readonly versionNumber: number;
  readonly parentVersionId: string | null;
  readonly visualStyleSpec: Record<string, unknown>;
  readonly spatialAndPropsSpec: Record<string, unknown>;
  readonly technicalMetadata: Record<string, unknown>;
  readonly visualRefAssetId: string;
  readonly model3dAssetId: string | null;
  readonly additionalRefAssetIds: readonly string[];
  readonly visualRefAsset: MediaAssetRecord | null;
  readonly model3dAsset: MediaAssetRecord | null;
  readonly additionalRefAssets: readonly MediaAssetRecord[];
  readonly specSha256: string;
  readonly approvalGate: SceneryApprovalGate;
  readonly approvalId: string | null;
  readonly changeReason: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly activeApproval: SceneryApprovalRecord | null;
  readonly approvalHistory: readonly SceneryApprovalRecord[];
  readonly isEligibleForActivation: boolean;
}

export interface SceneryLinkRecord {
  readonly id: string;
  readonly sceneryItemId: string;
  readonly linkType: SceneryLinkType;
  readonly relatedSceneryItemId: string | null;
  readonly relatedItemCode: string | null;
  readonly relatedItemName: string | null;
  readonly relatedItemKind: SceneryItemKind | null;
  readonly characterId: string | null;
  readonly characterCode: string | null;
  readonly characterName: string | null;
  readonly sectionKey: string | null;
  readonly placementNotes: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface SceneryItemRecord {
  readonly id: string;
  readonly code: string;
  readonly itemKind: SceneryItemKind;
  readonly category: SceneryCategory;
  readonly name: string;
  readonly description: string;
  readonly lifecycleStatus: SceneryLifecycleStatus;
  readonly displayStatus: SceneryDisplayStatus;
  readonly regionTags: readonly string[];
  readonly sectionKeys: readonly string[];
  readonly manualTags: readonly string[];
  readonly activeVersionId: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly versions: readonly SceneryVersionRecord[];
  readonly activeVersion: SceneryVersionRecord | null;
  readonly latestVersion: SceneryVersionRecord | null;
  readonly links: readonly SceneryLinkRecord[];
  readonly linkedEnvironments: readonly {
    readonly linkId: string;
    readonly itemId: string;
    readonly code: string;
    readonly name: string;
    readonly placementNotes: string | null;
  }[];
}

export interface SceneryStudioSnapshot {
  readonly status: "ready" | "error";
  readonly errorMessage: string | null;
  readonly loadedAt: string;
  readonly storageStatus: StorageRuntimeStatus;
  readonly items: readonly SceneryItemRecord[];
  readonly availableMediaAssets: readonly MediaAssetRecord[];
  readonly characters: readonly {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly sectionKey: string;
  }[];
  readonly recentAuditEvents: readonly StudioAuditEventItem[];
  readonly summary: {
    readonly totalItems: number;
    readonly totalEnvironments: number;
    readonly totalProps: number;
    readonly approvedCount: number;
    readonly pendingCount: number;
    readonly rejectedCount: number;
    readonly archivedCount: number;
    readonly totalVersions: number;
    readonly totalLinks: number;
  };
}

export interface SceneryActionState {
  readonly status: "idle" | "success" | "validation_error" | "forbidden" | "error";
  readonly message: string | null;
  readonly fieldErrors: Record<string, string>;
  readonly entityId?: string;
  readonly entityCode?: string;
}

export const INITIAL_SCENERY_ACTION_STATE: SceneryActionState = {
  status: "idle",
  message: null,
  fieldErrors: {},
};
