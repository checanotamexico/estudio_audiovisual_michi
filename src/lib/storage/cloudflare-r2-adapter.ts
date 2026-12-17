import "server-only";
import { createHash } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutBucketLifecycleConfigurationCommand,
  PutObjectCommand,
  S3Client,
  type LifecycleRule,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  assertServerEnvironment,
  getCloudflareR2Env,
  type CloudflareR2Env,
} from "@/lib/env.server";
import { StorageAdapterError } from "@/lib/storage/errors";
import {
  buildR2CanonicalStorageKey,
  computeRetentionExpiryIso,
  isR2CanonicalStorageKey,
  resolveRetentionPolicyForAssetClass,
  type MediaStorageAdapter,
  type SignedAccessUrl,
  type StorageAdapterCapabilities,
  type StorageIntegrityCheck,
  type StorageObjectLocator,
  type StoredObjectMetadata,
  type StoredObjectReceipt,
  type StoreObjectInput,
} from "@/lib/storage/types";

const DEFAULT_SIGNED_URL_TTL_SEC = 900;
const MIN_SIGNED_URL_TTL_SEC = 60;
const MAX_SIGNED_URL_TTL_SEC = 3600;
const INTERMEDIATE_LIFECYCLE_DAYS = 90;

/** Metadatos de usuario persistidos en cada objeto (x-amz-meta-*). */
const META_SHA256 = "sha256";
const META_RETENTION = "retention-class";
const META_STORED_AT = "stored-at";

/**
 * Regla de ciclo de vida del bucket: borrado automático a 90 días de `intermedios/`
 * (PRD v1.0). `maestros/` y `finales/` no tienen expiración (retención indefinida).
 */
export const R2_LIFECYCLE_RULES: readonly LifecycleRule[] = Object.freeze([
  {
    ID: "intermedios-expire-90d",
    Status: "Enabled",
    Filter: { Prefix: "intermedios/" },
    Expiration: { Days: INTERMEDIATE_LIFECYCLE_DAYS },
  },
  {
    ID: "abort-incomplete-multipart-7d",
    Status: "Enabled",
    Filter: { Prefix: "" },
    AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
  },
]);

export interface R2HeadResult {
  readonly byteSize: number;
  readonly mimeType: string;
  readonly metadata: Readonly<Record<string, string>>;
  readonly lastModified: Date | null;
}

export type R2PutOutcome = "created" | "already_exists";

/**
 * Transporte mínimo hacia R2. Aísla al adaptador del SDK de AWS para poder
 * probarlo sin red; la implementación real es `createS3CloudflareR2Transport`.
 */
export interface CloudflareR2Transport {
  putObjectIfAbsent(input: {
    key: string;
    body: Uint8Array;
    contentType: string;
    metadata: Record<string, string>;
  }): Promise<R2PutOutcome>;
  headObject(key: string): Promise<R2HeadResult | null>;
  getObjectBytes(key: string): Promise<Uint8Array | null>;
  deleteObject(key: string): Promise<void>;
  presignGetObject(key: string, expiresInSec: number): Promise<string>;
}

function httpStatusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata
    ?.httpStatusCode;
}

function isNotFound(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === "NotFound" || name === "NoSuchKey" || httpStatusOf(error) === 404;
}

function isPreconditionFailed(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === "PreconditionFailed" || httpStatusOf(error) === 412;
}

/** Cliente S3 apuntando al endpoint de la cuenta R2 (región `auto`). */
export function createR2S3Client(env: CloudflareR2Env): S3Client {
  assertServerEnvironment("createR2S3Client");
  return new S3Client({
    region: "auto",
    endpoint: env.endpoint,
    credentials: {
      accessKeyId: env.accessKeyId,
      secretAccessKey: env.secretAccessKey,
    },
  });
}

export function createS3CloudflareR2Transport(
  env: CloudflareR2Env,
  client: S3Client = createR2S3Client(env),
): CloudflareR2Transport {
  const Bucket = env.bucket;

  return {
    async putObjectIfAbsent({ key, body, contentType, metadata }) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
            ContentLength: body.byteLength,
            Metadata: metadata,
            IfNoneMatch: "*",
          }),
        );
        return "created";
      } catch (error) {
        if (isPreconditionFailed(error)) {
          return "already_exists";
        }
        throw error;
      }
    },

    async headObject(key) {
      try {
        const res = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return {
          byteSize: res.ContentLength ?? 0,
          mimeType: res.ContentType ?? "application/octet-stream",
          metadata: res.Metadata ?? {},
          lastModified: res.LastModified ?? null,
        };
      } catch (error) {
        if (isNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async getObjectBytes(key) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        if (!res.Body) {
          return new Uint8Array();
        }
        return await res.Body.transformToByteArray();
      } catch (error) {
        if (isNotFound(error)) {
          return null;
        }
        throw error;
      }
    },

    async deleteObject(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    async presignGetObject(key, expiresInSec) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn: expiresInSec,
      });
    },
  };
}

function sha256Hex(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function remoteError(operation: string, error: unknown): StorageAdapterError {
  if (error instanceof StorageAdapterError) {
    return error;
  }
  const status = httpStatusOf(error);
  return new StorageAdapterError(
    "STORAGE_REMOTE_ERROR",
    `Cloudflare R2 falló en ${operation}${status ? ` (HTTP ${status})` : ""}.`,
    { cause: error },
  );
}

/**
 * Adaptador productivo de Cloudflare R2 (AUDIT P0-2 · PRD v1.0).
 *
 * - Un único bucket privado; la clase de retención determina el prefijo canónico:
 *   `character_canonical` → `maestros/`, `intermediate_90d` → `intermedios/`,
 *   `final_indefinite` y `audit_evidence` → `finales/`.
 * - Inmutable: escritura condicional (`If-None-Match: *`) + verificación previa de
 *   SHA-256; nunca sobrescribe un objeto existente con otro contenido.
 * - URLs firmadas de lectura generadas solo en servidor (60 s – 1 h).
 * - El borrado a 90 días de `intermedios/` lo ejecuta la regla de ciclo de vida
 *   del bucket (`R2_LIFECYCLE_RULES` / `applyR2LifecycleRules`).
 */
export class CloudflareR2StorageAdapter implements MediaStorageAdapter {
  readonly providerCode = "cloudflare_r2" as const;
  readonly isProductive = true;
  readonly capabilities: StorageAdapterCapabilities = {
    supportsSignedReadUrls: true,
    supportsMultipartUpload: false,
    persistsAcrossRestarts: true,
    suitableForProductionMasters: true,
  };

  readonly bucket: string;
  private readonly transport: CloudflareR2Transport;

  constructor(options: { bucket: string; transport: CloudflareR2Transport }) {
    if (!options.bucket.trim()) {
      throw new StorageAdapterError(
        "STORAGE_PROVIDER_NOT_CONFIGURED",
        "CloudflareR2StorageAdapter requiere un bucket configurado.",
      );
    }
    this.bucket = options.bucket;
    this.transport = options.transport;
  }

  /** Construye el adaptador a partir de las variables canónicas CLOUDFLARE_R2_*. */
  static fromEnv(env: CloudflareR2Env = getCloudflareR2Env()): CloudflareR2StorageAdapter {
    assertServerEnvironment("CloudflareR2StorageAdapter.fromEnv");
    return new CloudflareR2StorageAdapter({
      bucket: env.bucket,
      transport: createS3CloudflareR2Transport(env),
    });
  }

  private assertLocator(locator: StorageObjectLocator): void {
    if (
      locator.storageProvider !== this.providerCode ||
      locator.storageBucket !== this.bucket ||
      !isR2CanonicalStorageKey(locator.storageKey)
    ) {
      throw new StorageAdapterError(
        "STORAGE_INVALID_LOCATOR",
        "Ubicación inválida para Cloudflare R2: proveedor, bucket o prefijo canónico (maestros/, intermedios/, finales/) no coinciden.",
      );
    }
  }

  async storeObject(input: StoreObjectInput): Promise<StoredObjectReceipt> {
    assertServerEnvironment("CloudflareR2StorageAdapter.storeObject");

    if (input.content.byteLength <= 0) {
      throw new StorageAdapterError(
        "STORAGE_EMPTY_CONTENT",
        "No se puede almacenar un activo vacío (0 bytes).",
      );
    }

    const now = input.now ?? new Date();
    const sha256 = sha256Hex(input.content);
    const retentionClass =
      input.retentionClass ??
      resolveRetentionPolicyForAssetClass(input.assetClass).retentionClass;
    const storageKey = buildR2CanonicalStorageKey({
      scope: input.scope,
      entityCode: input.entityCode,
      assetClass: input.assetClass,
      sha256,
      fileName: input.fileName,
      mimeType: input.mimeType,
      retentionClass,
    });

    const buildReceipt = (storedAt: string): StoredObjectReceipt => ({
      storageProvider: this.providerCode,
      storageBucket: this.bucket,
      storageKey,
      sha256,
      byteSize: input.content.byteLength,
      mimeType: input.mimeType,
      retentionClass,
      expiresAt: computeRetentionExpiryIso(retentionClass, new Date(storedAt)),
      storedAt,
      isProductive: true,
    });

    const resolveExisting = async (): Promise<StoredObjectReceipt | null> => {
      const head = await this.transport.headObject(storageKey);
      if (!head) {
        return null;
      }
      const existingSha = head.metadata[META_SHA256]?.toLowerCase();
      if (existingSha !== sha256 || head.byteSize !== input.content.byteLength) {
        throw new StorageAdapterError(
          "STORAGE_IMMUTABLE_CONFLICT",
          `La clave de almacenamiento ${this.bucket}/${storageKey} ya existe con otro hash SHA-256.`,
        );
      }
      const storedAt =
        head.metadata[META_STORED_AT] ??
        head.lastModified?.toISOString() ??
        now.toISOString();
      return buildReceipt(storedAt);
    };

    try {
      const existing = await resolveExisting();
      if (existing) {
        return existing;
      }

      const storedAt = now.toISOString();
      const outcome = await this.transport.putObjectIfAbsent({
        key: storageKey,
        body: input.content,
        contentType: input.mimeType,
        metadata: {
          [META_SHA256]: sha256,
          [META_RETENTION]: retentionClass,
          [META_STORED_AT]: storedAt,
        },
      });

      if (outcome === "already_exists") {
        // Carrera con otra escritura concurrente: valida que sea el mismo contenido.
        const raced = await resolveExisting();
        if (raced) {
          return raced;
        }
        throw new StorageAdapterError(
          "STORAGE_REMOTE_ERROR",
          `Cloudflare R2 reportó ${storageKey} como existente pero no pudo leerse.`,
        );
      }

      return buildReceipt(storedAt);
    } catch (error) {
      throw remoteError("storeObject", error);
    }
  }

  async createSignedReadUrl(
    locator: StorageObjectLocator,
    options?: { expiresInSec?: number; now?: Date },
  ): Promise<SignedAccessUrl> {
    assertServerEnvironment("CloudflareR2StorageAdapter.createSignedReadUrl");
    this.assertLocator(locator);

    const now = options?.now ?? new Date();
    const ttlSec = Math.min(
      Math.max(
        Math.trunc(options?.expiresInSec ?? DEFAULT_SIGNED_URL_TTL_SEC),
        MIN_SIGNED_URL_TTL_SEC,
      ),
      MAX_SIGNED_URL_TTL_SEC,
    );

    try {
      const url = await this.transport.presignGetObject(locator.storageKey, ttlSec);
      return {
        url,
        expiresAt: new Date(now.getTime() + ttlSec * 1000).toISOString(),
        storageProvider: this.providerCode,
        isProductive: true,
      };
    } catch (error) {
      throw remoteError("createSignedReadUrl", error);
    }
  }

  async headObject(locator: StorageObjectLocator): Promise<StoredObjectMetadata | null> {
    assertServerEnvironment("CloudflareR2StorageAdapter.headObject");
    this.assertLocator(locator);

    try {
      const head = await this.transport.headObject(locator.storageKey);
      if (!head) {
        return null;
      }
      return {
        storageProvider: this.providerCode,
        storageBucket: this.bucket,
        storageKey: locator.storageKey,
        sha256: head.metadata[META_SHA256]?.toLowerCase() ?? "",
        byteSize: head.byteSize,
        mimeType: head.mimeType,
        storedAt:
          head.metadata[META_STORED_AT] ?? head.lastModified?.toISOString() ?? "",
      };
    } catch (error) {
      throw remoteError("headObject", error);
    }
  }

  async verifyIntegrity(
    locator: StorageObjectLocator,
    expectedSha256: string,
  ): Promise<StorageIntegrityCheck> {
    assertServerEnvironment("CloudflareR2StorageAdapter.verifyIntegrity");
    this.assertLocator(locator);

    const expected = expectedSha256.toLowerCase();
    try {
      const bytes = await this.transport.getObjectBytes(locator.storageKey);
      if (!bytes) {
        return { valid: false, expectedSha256: expected, actualSha256: null };
      }
      const actualSha256 = sha256Hex(bytes);
      return { valid: actualSha256 === expected, expectedSha256: expected, actualSha256 };
    } catch (error) {
      throw remoteError("verifyIntegrity", error);
    }
  }

  /**
   * Compensación cuando el registro en base de datos falla tras subir el objeto.
   * Solo debe invocarse sobre objetos aún no referenciados por `media_assets`.
   */
  async deleteUncommittedObject(locator: StorageObjectLocator): Promise<void> {
    assertServerEnvironment("CloudflareR2StorageAdapter.deleteUncommittedObject");
    this.assertLocator(locator);

    try {
      await this.transport.deleteObject(locator.storageKey);
    } catch (error) {
      throw remoteError("deleteUncommittedObject", error);
    }
  }
}

/**
 * Aplica `R2_LIFECYCLE_RULES` al bucket configurado. Operación de infraestructura
 * (N3): requiere credenciales con permiso de administración del bucket y no se
 * ejecuta automáticamente en tiempo de petición.
 */
export async function applyR2LifecycleRules(
  env: CloudflareR2Env = getCloudflareR2Env(),
  client: S3Client = createR2S3Client(env),
): Promise<void> {
  assertServerEnvironment("applyR2LifecycleRules");
  await client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: env.bucket,
      LifecycleConfiguration: { Rules: [...R2_LIFECYCLE_RULES] },
    }),
  );
}

let singletonR2Adapter: CloudflareR2StorageAdapter | null = null;

/** Instancia perezosa compartida; falla con STORAGE_PROVIDER_NOT_CONFIGURED si faltan variables. */
export function getCloudflareR2StorageAdapter(): CloudflareR2StorageAdapter {
  assertServerEnvironment("getCloudflareR2StorageAdapter");

  if (!singletonR2Adapter) {
    let env: CloudflareR2Env;
    try {
      env = getCloudflareR2Env();
    } catch (error) {
      throw new StorageAdapterError(
        "STORAGE_PROVIDER_NOT_CONFIGURED",
        `Cloudflare R2 no está configurado: ${(error as Error).message}`,
        { cause: error },
      );
    }
    singletonR2Adapter = CloudflareR2StorageAdapter.fromEnv(env);
  }
  return singletonR2Adapter;
}

/** Solo para pruebas: descarta la instancia compartida. */
export function resetCloudflareR2StorageAdapterForTests(): void {
  singletonR2Adapter = null;
}