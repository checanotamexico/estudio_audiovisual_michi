import "server-only";
import { createHash, createHmac } from "node:crypto";
import {
  assertServerEnvironment,
  getConfiguredMediaStorageProvider,
} from "@/lib/env.server";
import { getCloudflareR2StorageAdapter } from "@/lib/storage/cloudflare-r2-adapter";
import { StorageAdapterError } from "@/lib/storage/errors";
import {
  buildDeterministicStorageKey,
  computeRetentionExpiryIso,
  resolveBucketForRetention,
  resolveRetentionPolicyForAssetClass,
  type MediaStorageAdapter,
  type SignedAccessUrl,
  type StorageAdapterCapabilities,
  type StorageIntegrityCheck,
  type StorageObjectLocator,
  type StorageProviderCode,
  type StoredObjectMetadata,
  type StoredObjectReceipt,
  type StoreObjectInput,
} from "@/lib/storage/types";

export { StorageAdapterError };

interface StoredLocalEntry {
  readonly metadata: StoredObjectMetadata;
  readonly bytes: Uint8Array;
}

const LOCAL_DETERMINISTIC_SIGNING_SALT =
  "michinoticiero-local-deterministic-storage-non-production-v1";
const DEFAULT_SIGNED_URL_TTL_SEC = 900;
const MAX_SIGNED_URL_TTL_SEC = 3600;

export function computeSha256Hex(content: Uint8Array | string): string {
  return createHash("sha256").update(content).digest("hex");
}

function toCompositeKey(bucket: string, key: string): string {
  return `${bucket}::${key}`;
}

/**
 * Adaptador local determinista de almacenamiento para desarrollo y pruebas (Opción B).
 *
 * - Calcula SHA-256 real con `node:crypto`.
 * - Impide sobrescrituras silenciosas cuando existe conflicto de hash sobre la misma clave.
 * - Genera URLs firmadas deterministas con expiración acotada, marcadas explícitamente
 *   con `isProductive: false`.
 * - No realiza llamadas de red ni contrata ni selecciona ningún proveedor productivo.
 */
export class LocalDeterministicStorageAdapter implements MediaStorageAdapter {
  readonly providerCode: StorageProviderCode = "local_deterministic";
  readonly isProductive = false;
  readonly capabilities: StorageAdapterCapabilities = {
    supportsSignedReadUrls: true,
    supportsMultipartUpload: false,
    persistsAcrossRestarts: false,
    suitableForProductionMasters: false,
  };

  private readonly store = new Map<string, StoredLocalEntry>();

  constructor(private readonly baseUrl = "https://local-storage.michinoticiero.invalid") {}

  async storeObject(input: StoreObjectInput): Promise<StoredObjectReceipt> {
    assertServerEnvironment("LocalDeterministicStorageAdapter.storeObject");

    if (input.content.byteLength <= 0) {
      throw new StorageAdapterError(
        "STORAGE_EMPTY_CONTENT",
        "No se puede almacenar un activo vacío (0 bytes).",
      );
    }

    const now = input.now ?? new Date();
    const sha256 = computeSha256Hex(input.content);
    const defaultPolicy = resolveRetentionPolicyForAssetClass(input.assetClass);
    const retentionClass = input.retentionClass ?? defaultPolicy.retentionClass;
    const storageBucket = resolveBucketForRetention(retentionClass);
    const storageKey = buildDeterministicStorageKey({
      scope: input.scope,
      entityCode: input.entityCode,
      assetClass: input.assetClass,
      sha256,
      fileName: input.fileName,
      mimeType: input.mimeType,
    });

    const composite = toCompositeKey(storageBucket, storageKey);
    const existing = this.store.get(composite);
    if (existing && existing.metadata.sha256 !== sha256) {
      throw new StorageAdapterError(
        "STORAGE_IMMUTABLE_CONFLICT",
        `La clave de almacenamiento ${storageBucket}/${storageKey} ya existe con otro hash SHA-256.`,
      );
    }

    const storedAt = existing?.metadata.storedAt ?? now.toISOString();
    if (!existing) {
      this.store.set(composite, {
        metadata: {
          storageProvider: this.providerCode,
          storageBucket,
          storageKey,
          sha256,
          byteSize: input.content.byteLength,
          mimeType: input.mimeType,
          storedAt,
        },
        bytes: new Uint8Array(input.content),
      });
    }

    return {
      storageProvider: this.providerCode,
      storageBucket,
      storageKey,
      sha256,
      byteSize: input.content.byteLength,
      mimeType: input.mimeType,
      retentionClass,
      expiresAt: computeRetentionExpiryIso(retentionClass, now),
      storedAt,
      isProductive: false,
    };
  }

  async createSignedReadUrl(
    locator: StorageObjectLocator,
    options?: { expiresInSec?: number; now?: Date },
  ): Promise<SignedAccessUrl> {
    assertServerEnvironment("LocalDeterministicStorageAdapter.createSignedReadUrl");

    if (
      !locator.storageBucket.trim() ||
      !locator.storageKey.trim() ||
      locator.storageKey.includes("..")
    ) {
      throw new StorageAdapterError(
        "STORAGE_INVALID_LOCATOR",
        "Ubicación de almacenamiento inválida para generar URL firmada.",
      );
    }

    const now = options?.now ?? new Date();
    const ttlSec = Math.min(
      Math.max(Math.trunc(options?.expiresInSec ?? DEFAULT_SIGNED_URL_TTL_SEC), 60),
      MAX_SIGNED_URL_TTL_SEC,
    );
    const expiresEpoch = Math.floor(now.getTime() / 1000) + ttlSec;
    const expiresAt = new Date(expiresEpoch * 1000).toISOString();

    const sig = createHmac("sha256", LOCAL_DETERMINISTIC_SIGNING_SALT)
      .update(`${locator.storageProvider}:${locator.storageBucket}/${locator.storageKey}:${expiresEpoch}`)
      .digest("hex")
      .slice(0, 32);

    const encodedPath = locator.storageKey
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");

    const existsInLocalMemory = this.store.has(
      toCompositeKey(locator.storageBucket, locator.storageKey),
    );

    return {
      url: `${this.baseUrl}/${encodeURIComponent(locator.storageBucket)}/${encodedPath}?provider=${encodeURIComponent(locator.storageProvider)}&expires=${expiresEpoch}&sig=${sig}`,
      expiresAt,
      storageProvider: locator.storageProvider,
      isProductive: false,
      existsInLocalMemory,
    };
  }

  async headObject(
    locator: StorageObjectLocator,
  ): Promise<StoredObjectMetadata | null> {
    assertServerEnvironment("LocalDeterministicStorageAdapter.headObject");
    const entry = this.store.get(
      toCompositeKey(locator.storageBucket, locator.storageKey),
    );
    return entry?.metadata ?? null;
  }

  async verifyIntegrity(
    locator: StorageObjectLocator,
    expectedSha256: string,
  ): Promise<StorageIntegrityCheck> {
    assertServerEnvironment("LocalDeterministicStorageAdapter.verifyIntegrity");
    const entry = this.store.get(
      toCompositeKey(locator.storageBucket, locator.storageKey),
    );
    if (!entry) {
      return {
        valid: false,
        expectedSha256: expectedSha256.toLowerCase(),
        actualSha256: null,
      };
    }

    const actualSha256 = computeSha256Hex(entry.bytes);
    return {
      valid: actualSha256 === expectedSha256.toLowerCase(),
      expectedSha256: expectedSha256.toLowerCase(),
      actualSha256,
    };
  }

  async deleteUncommittedObject(locator: StorageObjectLocator): Promise<void> {
    assertServerEnvironment("LocalDeterministicStorageAdapter.deleteUncommittedObject");
    this.store.delete(toCompositeKey(locator.storageBucket, locator.storageKey));
  }
}

let singletonLocalAdapter: LocalDeterministicStorageAdapter | null = null;

/**
 * Fábrica de adaptador de almacenamiento.
 *
 * - Sin argumento: usa MEDIA_STORAGE_PROVIDER (por defecto `local_deterministic`).
 * - `cloudflare_r2`: adaptador productivo `CloudflareR2StorageAdapter` (PRD v1.0);
 *   falla con STORAGE_PROVIDER_NOT_CONFIGURED si faltan las variables CLOUDFLARE_R2_*.
 * - `supabase_storage` / `s3_compatible`: contratos futuros, fallan con
 *   STORAGE_PROVIDER_NOT_IMPLEMENTED.
 */
export function createMediaStorageAdapter(
  provider?: StorageProviderCode,
): MediaStorageAdapter {
  assertServerEnvironment("createMediaStorageAdapter");

  const resolvedProvider = provider ?? getConfiguredMediaStorageProvider();

  if (resolvedProvider === "cloudflare_r2") {
    return getCloudflareR2StorageAdapter();
  }

  if (resolvedProvider !== "local_deterministic") {
    throw new StorageAdapterError(
      "STORAGE_PROVIDER_NOT_IMPLEMENTED",
      `El proveedor de almacenamiento "${resolvedProvider}" no está implementado. Proveedores disponibles: local_deterministic y cloudflare_r2.`,
    );
  }

  if (!singletonLocalAdapter) {
    singletonLocalAdapter = new LocalDeterministicStorageAdapter();
  }
  return singletonLocalAdapter;
}