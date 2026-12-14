import "server-only";
import { createHash, createHmac } from "node:crypto";
import { assertServerEnvironment } from "@/lib/env.server";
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

export class StorageAdapterError extends Error {
  readonly code:
    | "STORAGE_PROVIDER_NOT_IMPLEMENTED"
    | "STORAGE_IMMUTABLE_CONFLICT"
    | "STORAGE_EMPTY_CONTENT"
    | "STORAGE_INVALID_LOCATOR";

  constructor(
    code: StorageAdapterError["code"],
    message: string,
  ) {
    super(message);
    this.name = "StorageAdapterError";
    this.code = code;
  }
}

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
 * En Bloque 1 (Opción B), únicamente `local_deterministic` está activo;
 * solicitar un proveedor productivo falla explícitamente hasta aprobar el ADR.
 */
export function createMediaStorageAdapter(
  provider: StorageProviderCode = "local_deterministic",
): MediaStorageAdapter {
  assertServerEnvironment("createMediaStorageAdapter");

  if (provider !== "local_deterministic") {
    throw new StorageAdapterError(
      "STORAGE_PROVIDER_NOT_IMPLEMENTED",
      `El proveedor de almacenamiento "${provider}" no está habilitado todavía. El ADR de Object Storage sigue pendiente de aprobación.`,
    );
  }

  if (!singletonLocalAdapter) {
    singletonLocalAdapter = new LocalDeterministicStorageAdapter();
  }
  return singletonLocalAdapter;
}
