import { createHash } from "node:crypto";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export const R2_CANONICAL_PREFIXES = Object.freeze([
  "maestros/",
  "intermedios/",
  "finales/",
]);

export const INTERMEDIATE_RETENTION_DAYS = 90;

export function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function sanitizeSegment(value, fallback = "item") {
  const cleaned = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.includes("..")) {
    return fallback;
  }
  return cleaned.slice(0, 64);
}

export function assertCanonicalR2Key(key) {
  if (
    typeof key !== "string" ||
    key.length === 0 ||
    key.length > 1024 ||
    key.includes("..") ||
    key.includes("\\") ||
    key.includes("//") ||
    !R2_CANONICAL_PREFIXES.some((prefix) => key.startsWith(prefix) && key.length > prefix.length)
  ) {
    throw new Error(
      `Clave R2 inválida "${key}". Debe iniciar con maestros/, intermedios/ o finales/.`,
    );
  }
  return key;
}

export function buildIntermediateVoiceKey({ editionCode, characterCode, position, sha256 }) {
  const safeEdition = sanitizeSegment(editionCode, "edition");
  const safeChar = sanitizeSegment(characterCode, "cat");
  return `intermedios/voices/${safeEdition}/${safeChar}/seg-${position}-${sha256.slice(0, 16)}.mp3`;
}

export function buildIntermediateClipKey({
  editionCode,
  characterCode,
  position,
  resolution,
  sha256,
}) {
  const safeEdition = sanitizeSegment(editionCode, "edition");
  const safeChar = sanitizeSegment(characterCode, "cat");
  const safeRes = sanitizeSegment(resolution, "720p");
  return `intermedios/clips/${safeEdition}/${safeChar}/seg-${position}-${safeRes}-${sha256.slice(0, 16)}.mp4`;
}

export function buildFinalMasterKey({ editionCode, resolution, sha256 }) {
  const safeEdition = sanitizeSegment(editionCode, "edition");
  const safeRes = sanitizeSegment(resolution, "720p");
  return `finales/editions/${safeEdition}/master-${safeRes}-${sha256.slice(0, 16)}.mp4`;
}

export function computeIntermediateExpiryIso(now = new Date()) {
  return new Date(now.getTime() + INTERMEDIATE_RETENTION_DAYS * 86_400_000).toISOString();
}

export function createR2Client(r2Config) {
  return new S3Client({
    region: "auto",
    endpoint: r2Config.endpoint,
    credentials: {
      accessKeyId: r2Config.accessKeyId,
      secretAccessKey: r2Config.secretAccessKey,
    },
  });
}

export async function uploadBufferToR2({
  client,
  bucket,
  key,
  body,
  contentType,
  retentionClass,
}) {
  assertCanonicalR2Key(key);
  const sha256 = sha256Hex(body);
  const storedAt = new Date().toISOString();

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
        Metadata: {
          sha256,
          "retention-class": retentionClass,
          "stored-at": storedAt,
        },
        IfNoneMatch: "*",
      }),
    );
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    if (error?.name !== "PreconditionFailed" && status !== 412) {
      throw error;
    }
  }

  return {
    storageProvider: "cloudflare_r2",
    storageBucket: bucket,
    storageKey: key,
    sha256,
    byteSize: body.byteLength,
    mimeType: contentType,
    retentionClass,
    expiresAt:
      retentionClass === "intermediate_90d"
        ? computeIntermediateExpiryIso()
        : null,
  };
}

export async function downloadBufferFromR2({ client, bucket, key }) {
  const response = await client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    }),
  );

  if (!response.Body) {
    throw new Error(`El objeto R2 "${key}" no devolvió contenido.`);
  }

  const bytes = await response.Body.transformToByteArray();
  return Buffer.from(bytes);
}
