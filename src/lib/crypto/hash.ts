import { createHash } from "node:crypto";

/**
 * Módulo criptográfico neutral (H-12 / US-020).
 *
 * Independiente de cualquier adaptador de almacenamiento (`local-adapter.ts`).
 * Produce serialización JSON canónica determinista y hashes SHA-256 hexadecimales
 * de 64 caracteres para guiones, fingerprints y contratos de handoff.
 */
export function computeSha256Hex(content: Uint8Array | string): string {
  return createHash("sha256").update(content).digest("hex");
}

function normalizeForCanonicalJson(value: unknown, path = "$"): unknown {
  if (value === null) {
    return null;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError(
        `canonicalizeJsonValue no admite números no finitos (${String(value)}) en ${path}.`,
      );
    }
    // Normalizar -0 a 0 para determinismo exacto.
    return Object.is(value, -0) ? 0 : value;
  }

  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "bigint") {
    throw new TypeError(`canonicalizeJsonValue no admite BigInt en ${path}.`);
  }

  if (typeof value === "function" || typeof value === "symbol") {
    throw new TypeError(
      `canonicalizeJsonValue no admite ${typeof value} en ${path}.`,
    );
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new RangeError(`Fecha inválida en ${path}.`);
    }
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      item === undefined
        ? null
        : normalizeForCanonicalJson(item, `${path}[${idx}]`),
    );
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const propVal = record[key];
      if (propVal === undefined) {
        continue;
      }
      out[key] = normalizeForCanonicalJson(propVal, `${path}.${key}`);
    }
    return out;
  }

  return value;
}

/**
 * Serializa un valor JSON de forma canónica (llaves ordenadas lexicográficamente,
 * UTF-8 preservado, propiedades `undefined` omitidas y rechazo estricto de `NaN`/`Infinity`).
 */
export function canonicalizeJsonValue(value: unknown): string {
  if (value === undefined) {
    throw new TypeError("canonicalizeJsonValue no admite raíz undefined.");
  }
  const normalized = normalizeForCanonicalJson(value, "$");
  return JSON.stringify(normalized);
}

/**
 * Calcula el SHA-256 hexadecimal (64 chars minúsculos) de la representación JSON canónica.
 */
export function computeCanonicalJsonSha256(value: unknown): string {
  return computeSha256Hex(canonicalizeJsonValue(value));
}
