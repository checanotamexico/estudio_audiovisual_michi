import type { VoiceProfileSpec } from "@/lib/providers/voice";
import type {
  AssetRetentionClass,
  FutureStorageProviderContract,
  ImplementedStorageProviderContract,
  MediaAssetClass,
  SignedAccessUrl,
  StorageProviderCode,
} from "@/lib/storage/types";

export const OFFICIAL_CHARACTER_CODES = [
  "CAT-01",
  "CAT-02",
  "CAT-03",
  "CAT-04",
  "CAT-05",
  "CAT-06",
  "CAT-07",
  "CAT-08",
] as const;

export type OfficialCharacterCode = (typeof OFFICIAL_CHARACTER_CODES)[number];

export const DOC06_REVIEW_AREAS = [
  "produccion_visual",
  "direccion_editorial",
  "etica_diversidad",
  "legal",
] as const;

export type Doc06ReviewArea = (typeof DOC06_REVIEW_AREAS)[number];

export const DOC06_REVIEW_AREA_LABELS: Record<
  Doc06ReviewArea,
  { readonly title: string; readonly description: string }
> = {
  produccion_visual: {
    title: "Producción visual",
    description:
      "Consistencia de paleta canónica, vestuario, rasgos, silueta y calidad de referencias maestras.",
  },
  direccion_editorial: {
    title: "Dirección editorial",
    description:
      "Alineación con la función periodística, secciones asignadas, tono narrativo y reglas de conducción.",
  },
  etica_diversidad: {
    title: "Ética y diversidad",
    description:
      "Respeto cultural, representación responsable y tratamiento sobrio en noticias sensibles.",
  },
  legal: {
    title: "Revisión legal",
    description:
      "Originalidad de diseño, derechos de voz/imagen y ausencia de riesgos de propiedad intelectual.",
  },
};

export type Doc06Decision = "approved" | "rejected" | "revoked";

export type CharacterApprovalGate = "awaiting_approval" | "approved" | "rejected";

export interface Doc06ApprovalRecord {
  readonly id: string;
  readonly characterId: string;
  readonly characterVersionId: string;
  readonly reviewArea: Doc06ReviewArea;
  readonly decision: Doc06Decision;
  readonly revokesInitialApprovalId: string | null;
  readonly reviewerName: string | null;
  readonly decidedBy: string;
  readonly decidedByName: string;
  readonly decidedAt: string;
  readonly notes: string | null;
  readonly isActive: boolean;
  readonly revokedByApprovalId: string | null;
}

export interface Doc06AreaStatus {
  readonly area: Doc06ReviewArea;
  readonly status: "approved" | "rejected" | "revoked" | "pending";
  readonly activeApproval: Doc06ApprovalRecord | null;
  readonly latestDecision: Doc06ApprovalRecord | null;
}

export interface Doc06VersionSummary {
  readonly characterVersionId: string;
  readonly areas: readonly Doc06AreaStatus[];
  readonly approvedCount: number;
  readonly missingAreas: readonly Doc06ReviewArea[];
  readonly isComplete: boolean;
  readonly history: readonly Doc06ApprovalRecord[];
}

export interface MediaAssetRecord {
  readonly id: string;
  readonly assetClass: MediaAssetClass;
  readonly isOriginal: boolean;
  readonly parentAssetId: string | null;
  readonly characterId: string | null;
  readonly characterCode: string | null;
  readonly characterName: string | null;
  readonly sectionKey: string | null;
  readonly manualTags: readonly string[];
  readonly isReusable: boolean;
  readonly storageProvider: StorageProviderCode | string;
  readonly storageBucket: string;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly durationMs: number | null;
  readonly technicalMetadata: Record<string, unknown>;
  readonly sha256: string;
  readonly retentionClass: AssetRetentionClass;
  readonly expiresAt: string | null;
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly signedPreview: SignedAccessUrl | null;
}

export interface CharacterVersionRecord {
  readonly id: string;
  readonly characterId: string;
  readonly versionNumber: number;
  readonly parentVersionId: string | null;
  readonly canonicalColorsHex: Record<string, string>;
  readonly wardrobeAndTraits: Record<string, unknown>;
  readonly narrativeStyle: Record<string, unknown>;
  readonly voiceProfileSpec: Partial<VoiceProfileSpec> & Record<string, unknown>;
  readonly visualRefAssetId: string;
  readonly voiceRefAssetId: string | null;
  readonly model3dAssetId: string | null;
  readonly visualRefAsset: MediaAssetRecord | null;
  readonly voiceRefAsset: MediaAssetRecord | null;
  readonly model3dAsset: MediaAssetRecord | null;
  readonly specSha256: string;
  readonly approvalGate: CharacterApprovalGate;
  readonly approvalId: string | null;
  readonly changeReason: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly doc06: Doc06VersionSummary;
  readonly isProductionReady: boolean;
}

export interface CharacterCatalogItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly editorialFunction: string;
  readonly sectionKey: string;
  readonly defaultSegments: readonly number[];
  readonly regionAffinity: readonly string[];
  readonly isOpenerCloser: boolean;
  readonly canPresentTragicNews: boolean;
  readonly initialGovernanceComplete: boolean;
  readonly activeVersionId: string | null;
  readonly isOfficial: boolean;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly versions: readonly CharacterVersionRecord[];
  readonly activeVersion: CharacterVersionRecord | null;
  readonly latestVersion: CharacterVersionRecord | null;
  readonly assets: readonly MediaAssetRecord[];
  readonly visualAssetCount: number;
  readonly voiceAssetCount: number;
  readonly model3dAssetCount: number;
  readonly productionReady: boolean;
}

export interface VoiceProviderConfigSummary {
  readonly id: string;
  readonly providerCode: string;
  readonly displayName: string;
  readonly modelOrProfile: string | null;
  readonly priorityOrder: number;
  readonly integrationStage: "designed" | "configured" | "tested" | "production";
  readonly nonSecretConfig: Record<string, unknown>;
  readonly isActive: boolean;
}

export interface StudioAuditEventItem {
  readonly id: number;
  readonly occurredAt: string;
  readonly actorType: "admin" | "worker" | "system";
  readonly actorId: string | null;
  readonly actorDisplayName: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly versionRef: string | null;
  readonly reason: string | null;
}

export interface StorageRuntimeStatus {
  readonly activeProvider: StorageProviderCode;
  readonly isProductive: boolean;
  readonly adrStatus: "pending_approval" | "approved";
  readonly disclaimer: string;
  readonly implementedContracts: readonly ImplementedStorageProviderContract[];
  readonly futureContracts: readonly FutureStorageProviderContract[];
}

export interface CharacterStudioSnapshot {
  readonly status: "ready" | "error";
  readonly errorMessage: string | null;
  readonly loadedAt: string;
  readonly storageStatus: StorageRuntimeStatus;
  readonly characters: readonly CharacterCatalogItem[];
  readonly voiceProviders: readonly VoiceProviderConfigSummary[];
  readonly recentAuditEvents: readonly StudioAuditEventItem[];
  readonly summary: {
    readonly totalOfficial: number;
    readonly governanceCompleteCount: number;
    readonly productionReadyCount: number;
    readonly totalVersions: number;
    readonly totalVisualAssets: number;
    readonly totalVoiceAssets: number;
    readonly total3dAssets: number;
  };
}

export interface MediaAssetLibrarySnapshot {
  readonly status: "ready" | "error";
  readonly errorMessage: string | null;
  readonly loadedAt: string;
  readonly storageStatus: StorageRuntimeStatus;
  readonly assets: readonly MediaAssetRecord[];
  readonly characters: readonly Pick<CharacterCatalogItem, "id" | "code" | "name">[];
  readonly countsByClass: Partial<Record<MediaAssetClass, number>>;
}

export interface StudioActionState {
  readonly status: "idle" | "success" | "validation_error" | "forbidden" | "error";
  readonly message: string | null;
  readonly fieldErrors: Record<string, string>;
  readonly entityId?: string;
}

export const INITIAL_STUDIO_ACTION_STATE: StudioActionState = {
  status: "idle",
  message: null,
  fieldErrors: {},
};
