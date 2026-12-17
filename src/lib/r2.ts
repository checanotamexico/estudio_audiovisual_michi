import "server-only";
import { getCloudflareR2Env } from "@/lib/env.server";
import {
  createS3CloudflareR2Transport,
  type CloudflareR2Transport,
} from "@/lib/storage/cloudflare-r2-adapter";
import { StorageAdapterError } from "@/lib/storage/errors";
import { isR2CanonicalStorageKey } from "@/lib/storage/types";

/**
 * Shim de compatibilidad del antiguo cliente R2 genérico.
 *
 * Unificado con `src/lib/storage` (AUDIT P0-2): reutiliza las variables canónicas
 * CLOUDFLARE_R2_* validadas por `env.server.ts`, el transporte del
 * `CloudflareR2StorageAdapter` y exige los prefijos canónicos
 * `maestros/`, `intermedios/` o `finales/`.
 *
 * @deprecated Para activos audiovisuales usa `createMediaStorageAdapter("cloudflare_r2")`,
 * que además calcula SHA-256, aplica retención e impide sobrescrituras.
 */

let transport: CloudflareR2Transport | null = null;

function getTransport(): CloudflareR2Transport {
  if (!transport) {
    transport = createS3CloudflareR2Transport(getCloudflareR2Env());
  }
  return transport;
}

function assertCanonicalKey(key: string): void {
  if (!isR2CanonicalStorageKey(key)) {
    throw new StorageAdapterError(
      "STORAGE_INVALID_LOCATOR",
      `La clave "${key}" no usa un prefijo canónico de R2 (maestros/, intermedios/, finales/).`,
    );
  }
}

/** Sube un objeto sin sobrescribir uno existente. Devuelve la clave. */
export async function uploadToR2(
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<string> {
  assertCanonicalKey(key);
  const outcome = await getTransport().putObjectIfAbsent({
    key,
    body,
    contentType,
    metadata: {},
  });
  if (outcome === "already_exists") {
    throw new StorageAdapterError(
      "STORAGE_IMMUTABLE_CONFLICT",
      `La clave ${key} ya existe en R2; los objetos son inmutables.`,
    );
  }
  return key;
}

/** URL firmada de lectura (60 s – 1 h; por defecto 15 min). */
export async function getSignedR2Url(key: string, expiresInSeconds = 900): Promise<string> {
  assertCanonicalKey(key);
  const ttl = Math.min(Math.max(Math.trunc(expiresInSeconds), 60), 3600);
  return getTransport().presignGetObject(key, ttl);
}