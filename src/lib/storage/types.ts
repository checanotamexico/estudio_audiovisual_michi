export const MEDIA_ASSET_CLASSES = [
  "character_master_image",
  "voice_master_sample",
  "character_3d_model",
  "scene_background",
  "original_source",
  "voice_stem",
  "intermediate_clip",
  "capsule_video",
  "assembled_master",
  "channel_adaptation",
  "thumbnail",
  "subtitle",
  "qa_evidence",
  "publication_evidence",
] as const;

export type MediaAssetClass = (typeof MEDIA_ASSET_CLASSES)[number];

export const CHARACTER_STUDIO_ASSET_CLASSES = [
  "character_master_image",
  "voice_master_sample",
  "character_3d_model",
  "original_source",
  "voice_stem",
] as const;

export type CharacterStudioAssetClass =
  (typeof CHARACTER_STUDIO_ASSET_CLASSES)[number];

export const SCENERY_STUDIO_ASSET_CLASSES = [
  "scene_background",
  "original_source",
] as const;

export type SceneryStudioAssetClass =
  (typeof SCENERY_STUDIO_ASSET_CLASSES)[number];

export const ASSET_RETENTION_CLASSES = [
  "final_indefinite",
  "character_canonical",
  "intermediate_90d",
  "audit_evidence",
] as const;

export type AssetRetentionClass = (typeof ASSET_RETENTION_CLASSES)[number];

/**
 * Proveedores de almacenamiento contemplados en el contrato (ADR pendiente).
 * En el Bloque 1 (Opción B) únicamente se implementa `local_deterministic`
 * para desarrollo y pruebas automatizadas; los proveedores productivos quedan
 * declarados como contratos futuros sin selección ni implementación productiva.
 */
export const STORAGE_PROVIDER_CODES = [
  "local_deterministic",
  "supabase_storage",
  "s3_compatible",
  "cloudflare_r2",
] as const;

export type StorageProviderCode = (typeof STORAGE_PROVIDER_CODES)[number];

export interface StorageAdapterCapabilities {
  readonly supportsSignedReadUrls: boolean;
  readonly supportsMultipartUpload: boolean;
  readonly persistsAcrossRestarts: boolean;
  readonly suitableForProductionMasters: boolean;
}

export interface StorageObjectLocator {
  readonly storageProvider: StorageProviderCode;
  readonly storageBucket: string;
  readonly storageKey: string;
}

export interface StoreObjectInput {
  readonly scope:
    | "characters"
    | "voices"
    | "models"
    | "originals"
    | "assets"
    | "environments"
    | "props";
  readonly entityCode: string;
  readonly assetClass: MediaAssetClass;
  readonly fileName: string;
  readonly mimeType: string;
  readonly content: Uint8Array;
  readonly retentionClass?: AssetRetentionClass;
  readonly now?: Date;
}

export interface StoredObjectReceipt extends StorageObjectLocator {
  readonly sha256: string;
  readonly byteSize: number;
  readonly mimeType: string;
  readonly retentionClass: AssetRetentionClass;
  readonly expiresAt: string | null;
  readonly storedAt: string;
  readonly isProductive: boolean;
}

export interface StoredObjectMetadata extends StorageObjectLocator {
  readonly sha256: string;
  readonly byteSize: number;
  readonly mimeType: string;
  readonly storedAt: string;
}

export const LOCAL_ADAPTER_MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB en adaptador local Opción B
export const LOCAL_ADAPTER_MAX_BASE64_CHARS = 11_000_000;

export interface SignedAccessUrl {
  readonly url: string;
  readonly expiresAt: string;
  readonly storageProvider: StorageProviderCode;
  readonly isProductive: boolean;
  readonly existsInLocalMemory?: boolean;
}

export interface StorageIntegrityCheck {
  readonly valid: boolean;
  readonly expectedSha256: string;
  readonly actualSha256: string | null;
}

/**
 * Interfaz desacoplada de almacenamiento de activos audiovisuales (US-016 / US-017).
 * Permite sustituir el backend cuando se apruebe el ADR de Object Storage sin
 * alterar lógica de dominio, esquemas ni componentes de UI.
 */
export interface MediaStorageAdapter {
  readonly providerCode: StorageProviderCode;
  readonly isProductive: boolean;
  readonly capabilities: StorageAdapterCapabilities;
  storeObject(input: StoreObjectInput): Promise<StoredObjectReceipt>;
  createSignedReadUrl(
    locator: StorageObjectLocator,
    options?: { expiresInSec?: number; now?: Date },
  ): Promise<SignedAccessUrl>;
  headObject(locator: StorageObjectLocator): Promise<StoredObjectMetadata | null>;
  verifyIntegrity(
    locator: StorageObjectLocator,
    expectedSha256: string,
  ): Promise<StorageIntegrityCheck>;
  deleteUncommittedObject?(locator: StorageObjectLocator): Promise<void>;
}

/**
 * Contratos preparados para futuros adaptadores productivos (sin implementar).
 * Ninguna credencial privada de estos contratos puede residir en el navegador.
 */
export interface FutureStorageProviderContract {
  readonly providerCode: Exclude<StorageProviderCode, "local_deterministic">;
  readonly displayName: string;
  readonly adrStatus: "pending_approval";
  readonly implemented: false;
  readonly requiredServerEnvVars: readonly string[];
  readonly supportedRetentionClasses: readonly AssetRetentionClass[];
  readonly notes: string;
}

export const FUTURE_STORAGE_PROVIDER_CONTRACTS: readonly FutureStorageProviderContract[] =
  [
    {
      providerCode: "supabase_storage",
      displayName: "Supabase Storage",
      adrStatus: "pending_approval",
      implemented: false,
      requiredServerEnvVars: [
        "NEXT_PUBLIC_SUPABASE_URL",
        "MEDIA_SUPABASE_STORAGE_BUCKET",
      ],
      supportedRetentionClasses: ASSET_RETENTION_CLASSES,
      notes:
        "Contrato reservado para buckets privados con políticas RLS y URLs firmadas desde servidor.",
    },
    {
      providerCode: "s3_compatible",
      displayName: "Object Storage S3-compatible",
      adrStatus: "pending_approval",
      implemented: false,
      requiredServerEnvVars: [
        "MEDIA_S3_ENDPOINT",
        "MEDIA_S3_REGION",
        "MEDIA_S3_BUCKET",
        "MEDIA_S3_ACCESS_KEY_ID",
        "MEDIA_S3_SECRET_ACCESS_KEY",
      ],
      supportedRetentionClasses: ASSET_RETENTION_CLASSES,
      notes:
        "Contrato reservado para AWS S3 o proveedores compatibles con AWS Signature V4 y lifecycle rules de 90 días.",
    },
    {
      providerCode: "cloudflare_r2",
      displayName: "Cloudflare R2",
      adrStatus: "pending_approval",
      implemented: false,
      requiredServerEnvVars: [
        "CLOUDFLARE_R2_ACCOUNT_ID",
        "CLOUDFLARE_R2_BUCKET",
        "CLOUDFLARE_R2_ACCESS_KEY_ID",
        "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
      ],
      supportedRetentionClasses: ASSET_RETENTION_CLASSES,
      notes:
        "Contrato reservado para almacenamiento de masters y referencias con egress cero.",
    },
  ] as const;

export interface RetentionPolicySpec {
  readonly retentionClass: AssetRetentionClass;
  readonly ttlDays: number | null;
}

const INTERMEDIATE_RETENTION_DAYS = 90;

export function resolveRetentionPolicyForAssetClass(
  assetClass: MediaAssetClass,
): RetentionPolicySpec {
  switch (assetClass) {
    case "character_master_image":
    case "voice_master_sample":
    case "character_3d_model":
      return { retentionClass: "character_canonical", ttlDays: null };
    case "assembled_master":
    case "channel_adaptation":
    case "thumbnail":
    case "subtitle":
    case "original_source":
      return { retentionClass: "final_indefinite", ttlDays: null };
    case "qa_evidence":
    case "publication_evidence":
      return { retentionClass: "audit_evidence", ttlDays: null };
    case "scene_background":
    case "voice_stem":
    case "intermediate_clip":
    case "capsule_video":
      return {
        retentionClass: "intermediate_90d",
        ttlDays: INTERMEDIATE_RETENTION_DAYS,
      };
  }
}

export function computeRetentionExpiryIso(
  retentionClass: AssetRetentionClass,
  now: Date = new Date(),
): string | null {
  if (retentionClass !== "intermediate_90d") {
    return null;
  }

  const expiry = new Date(
    now.getTime() + INTERMEDIATE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  return expiry.toISOString();
}

export function resolveBucketForRetention(
  retentionClass: AssetRetentionClass,
): string {
  switch (retentionClass) {
    case "character_canonical":
      return "studio-character-canonical";
    case "final_indefinite":
      return "studio-final-indefinite";
    case "audit_evidence":
      return "studio-audit-evidence";
    case "intermediate_90d":
      return "studio-intermediate-90d";
  }
}

export function sanitizeStorageSegment(raw: string, fallback = "item"): string {
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^\.+|\.+$/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.includes("..")) {
    return fallback;
  }

  return cleaned.slice(0, 64);
}

export function extractSafeFileExtension(
  fileName: string,
  mimeType: string,
): string {
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < fileName.length - 1) {
    const ext = fileName
      .slice(dotIdx + 1)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (ext.length >= 2 && ext.length <= 6) {
      return ext;
    }
  }

  const mimeMap: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/webm": "webm",
    "model/gltf-binary": "glb",
    "model/gltf+json": "gltf",
    "application/octet-stream": "bin",
  };

  return mimeMap[mimeType.toLowerCase()] ?? "bin";
}

export function buildDeterministicStorageKey(params: {
  scope: StoreObjectInput["scope"];
  entityCode: string;
  assetClass: MediaAssetClass;
  sha256: string;
  fileName: string;
  mimeType: string;
}): string {
  const safeScope = sanitizeStorageSegment(params.scope, "assets");
  const safeEntity = sanitizeStorageSegment(params.entityCode, "general");
  const safeClass = sanitizeStorageSegment(params.assetClass, "asset");
  const safeHash = params.sha256.toLowerCase().slice(0, 16);
  const ext = extractSafeFileExtension(params.fileName, params.mimeType);

  return `${safeScope}/${safeEntity}/${safeClass}/${safeHash}.${ext}`;
}
