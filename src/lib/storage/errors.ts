/**
 * Errores tipados compartidos por todos los adaptadores de almacenamiento
 * (`LocalDeterministicStorageAdapter`, `CloudflareR2StorageAdapter`).
 *
 * Vive en un módulo independiente para evitar dependencias circulares entre
 * la fábrica (`local-adapter.ts`) y los adaptadores productivos.
 */
export type StorageAdapterErrorCode =
  | "STORAGE_PROVIDER_NOT_IMPLEMENTED"
  | "STORAGE_PROVIDER_NOT_CONFIGURED"
  | "STORAGE_IMMUTABLE_CONFLICT"
  | "STORAGE_EMPTY_CONTENT"
  | "STORAGE_INVALID_LOCATOR"
  | "STORAGE_REMOTE_ERROR";

export class StorageAdapterError extends Error {
  readonly code: StorageAdapterErrorCode;

  constructor(code: StorageAdapterErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "StorageAdapterError";
    this.code = code;
  }
}