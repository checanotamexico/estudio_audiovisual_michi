import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createHash } from "node:crypto";
import { EnvConfigurationError } from "@/lib/env";
import {
  getCloudflareR2Env,
  getConfiguredMediaStorageProvider,
  isCloudflareR2Configured,
  type CloudflareR2EnvInput,
} from "@/lib/env.server";
import {
  CloudflareR2StorageAdapter,
  R2_LIFECYCLE_RULES,
  createS3CloudflareR2Transport,
  getCloudflareR2StorageAdapter,
  resetCloudflareR2StorageAdapterForTests,
  type CloudflareR2Transport,
  type R2HeadResult,
} from "@/lib/storage/cloudflare-r2-adapter";
import { StorageAdapterError } from "@/lib/storage/errors";
import { createMediaStorageAdapter } from "@/lib/storage/local-adapter";
import {
  ASSET_RETENTION_CLASSES,
  R2_PREFIX_BY_RETENTION_CLASS,
  buildR2CanonicalStorageKey,
  isR2CanonicalStorageKey,
  r2KeyMatchesRetention,
  resolveR2PrefixForRetention,
} from "@/lib/storage/types";

const FAKE_R2_ENV: CloudflareR2EnvInput = {
  CLOUDFLARE_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  CLOUDFLARE_R2_BUCKET: "michinoticiero-media",
  CLOUDFLARE_R2_ACCESS_KEY_ID: "unit_test_access_key_id_000000",
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: "unit_test_secret_access_key_0000000000000000",
};

const BUCKET = "michinoticiero-media";

class InMemoryR2Transport implements CloudflareR2Transport {
  readonly objects = new Map<
    string,
    { body: Uint8Array; contentType: string; metadata: Record<string, string> }
  >();
  putCalls = 0;

  async putObjectIfAbsent(input: {
    key: string;
    body: Uint8Array;
    contentType: string;
    metadata: Record<string, string>;
  }) {
    this.putCalls += 1;
    if (this.objects.has(input.key)) {
      return "already_exists" as const;
    }
    this.objects.set(input.key, {
      body: new Uint8Array(input.body),
      contentType: input.contentType,
      metadata: { ...input.metadata },
    });
    return "created" as const;
  }

  async headObject(key: string): Promise<R2HeadResult | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      byteSize: entry.body.byteLength,
      mimeType: entry.contentType,
      metadata: entry.metadata,
      lastModified: null,
    };
  }

  async getObjectBytes(key: string) {
    return this.objects.get(key)?.body ?? null;
  }

  async deleteObject(key: string) {
    this.objects.delete(key);
  }

  async presignGetObject(key: string, expiresInSec: number) {
    return `https://${BUCKET}.example.invalid/${key}?X-Amz-Expires=${expiresInSec}`;
  }
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetCloudflareR2StorageAdapterForTests();
});

describe("AUDIT P0-2 — prefijos canónicos de Cloudflare R2", () => {
  it("mapea character_canonical → maestros/, intermediate_90d → intermedios/, final_indefinite y audit_evidence → finales/", () => {
    expect(resolveR2PrefixForRetention("character_canonical")).toBe("maestros/");
    expect(resolveR2PrefixForRetention("intermediate_90d")).toBe("intermedios/");
    expect(resolveR2PrefixForRetention("final_indefinite")).toBe("finales/");
    expect(resolveR2PrefixForRetention("audit_evidence")).toBe("finales/");

    for (const retention of ASSET_RETENTION_CLASSES) {
      expect(R2_PREFIX_BY_RETENTION_CLASS[retention]).toBe(resolveR2PrefixForRetention(retention));
    }

    const key = buildR2CanonicalStorageKey({
      scope: "characters",
      entityCode: "CAT-01",
      assetClass: "character_master_image",
      sha256: "a".repeat(64),
      fileName: "gatalina.png",
      mimeType: "image/png",
      retentionClass: "character_canonical",
    });
    expect(key).toBe("maestros/characters/cat-01/character_master_image/aaaaaaaaaaaaaaaa.png");
    expect(r2KeyMatchesRetention(key, "character_canonical")).toBe(true);
    expect(r2KeyMatchesRetention(key, "intermediate_90d")).toBe(false);
  });

  it("rechaza claves sin prefijo canónico o con path traversal", () => {
    expect(isR2CanonicalStorageKey("finales/assets/x/clip.mp4")).toBe(true);
    expect(isR2CanonicalStorageKey("maestros/")).toBe(false);
    expect(isR2CanonicalStorageKey("characters/cat-01/x.png")).toBe(false);
    expect(isR2CanonicalStorageKey("/maestros/x.png")).toBe(false);
    expect(isR2CanonicalStorageKey("maestros/../secrets.key")).toBe(false);
    expect(isR2CanonicalStorageKey("maestros\\x.png")).toBe(false);
  });

  it("aplica regla de ciclo de vida de 90 días solo a intermedios/", () => {
    const expiring = R2_LIFECYCLE_RULES.filter((rule) => rule.Expiration);
    expect(expiring).toHaveLength(1);
    expect(expiring[0].Filter?.Prefix).toBe("intermedios/");
    expect(expiring[0].Expiration?.Days).toBe(90);
  });
});

describe("AUDIT P0-2 — variables de entorno canónicas CLOUDFLARE_R2_*", () => {
  it("valida y construye el endpoint de la cuenta", () => {
    const env = getCloudflareR2Env(FAKE_R2_ENV);
    expect(env.bucket).toBe(BUCKET);
    expect(env.endpoint).toBe("https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com");
    expect(isCloudflareR2Configured(FAKE_R2_ENV)).toBe(true);
  });

  it("rechaza faltantes, placeholders y valores inválidos", () => {
    expect(isCloudflareR2Configured({})).toBe(false);
    expect(() =>
      getCloudflareR2Env({ ...FAKE_R2_ENV, CLOUDFLARE_R2_ACCOUNT_ID: "YOUR_CLOUDFLARE_ACCOUNT_ID" }),
    ).toThrowError(/valor de ejemplo/);
    expect(() =>
      getCloudflareR2Env({ ...FAKE_R2_ENV, CLOUDFLARE_R2_ACCOUNT_ID: "not-hex" }),
    ).toThrowError(/32 caracteres/);
    expect(() =>
      getCloudflareR2Env({ ...FAKE_R2_ENV, CLOUDFLARE_R2_BUCKET: "Bucket_Invalido" }),
    ).toThrowError(EnvConfigurationError);
    expect(() =>
      getCloudflareR2Env({
        ...FAKE_R2_ENV,
        CLOUDFLARE_R2_SECRET_ACCESS_KEY: FAKE_R2_ENV.CLOUDFLARE_R2_ACCESS_KEY_ID,
      }),
    ).toThrowError(/no puede coincidir/);
  });

  it("detecta nombres heredados R2_* e indica el nombre canónico", () => {
    try {
      getCloudflareR2Env({
        R2_ACCOUNT_ID: FAKE_R2_ENV.CLOUDFLARE_R2_ACCOUNT_ID,
        R2_BUCKET_NAME: BUCKET,
        R2_ACCESS_KEY_ID: FAKE_R2_ENV.CLOUDFLARE_R2_ACCESS_KEY_ID,
        R2_SECRET_ACCESS_KEY: FAKE_R2_ENV.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
      });
      expect.unreachable("debió rechazar variables heredadas");
    } catch (err) {
      expect(err).toBeInstanceOf(EnvConfigurationError);
      const issues = (err as EnvConfigurationError).issues.join(" ");
      expect(issues).toContain("R2_BUCKET_NAME; renómbrala a CLOUDFLARE_R2_BUCKET");
      expect(issues).toContain("R2_ACCOUNT_ID; renómbrala a CLOUDFLARE_R2_ACCOUNT_ID");
    }
  });

  it("resuelve MEDIA_STORAGE_PROVIDER con local_deterministic por defecto", () => {
    expect(getConfiguredMediaStorageProvider({})).toBe("local_deterministic");
    expect(getConfiguredMediaStorageProvider({ MEDIA_STORAGE_PROVIDER: "Cloudflare_R2" })).toBe(
      "cloudflare_r2",
    );
    expect(() =>
      getConfiguredMediaStorageProvider({ MEDIA_STORAGE_PROVIDER: "s3_compatible" }),
    ).toThrowError(/contrato futuro/);
    expect(() =>
      getConfiguredMediaStorageProvider({ MEDIA_STORAGE_PROVIDER: "gdrive" }),
    ).toThrowError(/no es válido/);
  });
});

describe("AUDIT P0-2 — CloudflareR2StorageAdapter", () => {
  it("almacena en el prefijo canónico según la retención, con SHA-256 e isProductive = true", async () => {
    const transport = new InMemoryR2Transport();
    const adapter = new CloudflareR2StorageAdapter({ bucket: BUCKET, transport });
    const fixedNow = new Date("2026-12-17T10:00:00.000Z");

    expect(adapter.providerCode).toBe("cloudflare_r2");
    expect(adapter.isProductive).toBe(true);
    expect(adapter.capabilities.suitableForProductionMasters).toBe(true);

    const cases = [
      { assetClass: "character_master_image", retention: "character_canonical", prefix: "maestros/" },
      { assetClass: "voice_stem", retention: "intermediate_90d", prefix: "intermedios/" },
      { assetClass: "assembled_master", retention: "final_indefinite", prefix: "finales/" },
      { assetClass: "qa_evidence", retention: "audit_evidence", prefix: "finales/" },
    ] as const;

    for (const tc of cases) {
      const bytes = new TextEncoder().encode(`bytes-${tc.assetClass}`);
      const receipt = await adapter.storeObject({
        scope: "assets",
        entityCode: "EP-2026-12-17",
        assetClass: tc.assetClass,
        fileName: `${tc.assetClass}.bin`,
        mimeType: "application/octet-stream",
        content: bytes,
        now: fixedNow,
      });

      expect(receipt.storageProvider).toBe("cloudflare_r2");
      expect(receipt.storageBucket).toBe(BUCKET);
      expect(receipt.storageKey.startsWith(tc.prefix)).toBe(true);
      expect(receipt.retentionClass).toBe(tc.retention);
      expect(receipt.sha256).toBe(sha256(bytes));
      expect(receipt.isProductive).toBe(true);
      expect(receipt.expiresAt).toBe(
        tc.retention === "intermediate_90d" ? "2027-03-17T10:00:00.000Z" : null,
      );
      expect(transport.objects.get(receipt.storageKey)?.metadata.sha256).toBe(receipt.sha256);

      const head = await adapter.headObject(receipt);
      expect(head?.sha256).toBe(receipt.sha256);
      expect(head?.byteSize).toBe(bytes.byteLength);

      expect((await adapter.verifyIntegrity(receipt, receipt.sha256)).valid).toBe(true);
      expect((await adapter.verifyIntegrity(receipt, "f".repeat(64))).valid).toBe(false);
    }
  });

  it("es idempotente para el mismo contenido y bloquea sobrescrituras con otro hash", async () => {
    const transport = new InMemoryR2Transport();
    const adapter = new CloudflareR2StorageAdapter({ bucket: BUCKET, transport });
    const input = {
      scope: "characters" as const,
      entityCode: "CAT-02",
      assetClass: "character_master_image" as const,
      fileName: "master.png",
      mimeType: "image/png",
      content: new TextEncoder().encode("master-v1"),
      now: new Date("2026-12-17T10:00:00.000Z"),
    };

    const first = await adapter.storeObject(input);
    const second = await adapter.storeObject({ ...input, now: new Date("2026-12-18T10:00:00.000Z") });
    expect(second.storageKey).toBe(first.storageKey);
    expect(second.storedAt).toBe(first.storedAt);
    expect(transport.putCalls).toBe(1);

    // Corrupción/colisión simulada: mismo key con hash distinto.
    transport.objects.get(first.storageKey)!.metadata.sha256 = "0".repeat(64);
    await expect(adapter.storeObject(input)).rejects.toMatchObject({
      code: "STORAGE_IMMUTABLE_CONFLICT",
    });

    await expect(adapter.storeObject({ ...input, content: new Uint8Array() })).rejects.toMatchObject({
      code: "STORAGE_EMPTY_CONTENT",
    });
  });

  it("firma URLs con TTL acotado y rechaza ubicaciones fuera del bucket o sin prefijo canónico", async () => {
    const adapter = new CloudflareR2StorageAdapter({ bucket: BUCKET, transport: new InMemoryR2Transport() });
    const fixedNow = new Date("2026-12-17T12:00:00.000Z");
    const locator = {
      storageProvider: "cloudflare_r2" as const,
      storageBucket: BUCKET,
      storageKey: "finales/assets/ep-01/assembled_master/abcdef0123456789.mp4",
    };

    const signed = await adapter.createSignedReadUrl(locator, { expiresInSec: 99999, now: fixedNow });
    expect(signed.isProductive).toBe(true);
    expect(signed.url).toContain("X-Amz-Expires=3600");
    expect(signed.expiresAt).toBe("2026-12-17T13:00:00.000Z");

    for (const bad of [
      { ...locator, storageKey: "assets/ep-01/x.mp4" },
      { ...locator, storageKey: "finales/../x.mp4" },
      { ...locator, storageBucket: "otro-bucket" },
      { ...locator, storageProvider: "local_deterministic" as const },
    ]) {
      await expect(adapter.createSignedReadUrl(bad)).rejects.toMatchObject({
        code: "STORAGE_INVALID_LOCATOR",
      });
    }
  });

  it("envuelve fallos remotos como STORAGE_REMOTE_ERROR", async () => {
    const transport = new InMemoryR2Transport();
    transport.headObject = async () => {
      throw Object.assign(new Error("boom"), { $metadata: { httpStatusCode: 503 } });
    };
    const adapter = new CloudflareR2StorageAdapter({ bucket: BUCKET, transport });
    await expect(
      adapter.storeObject({
        scope: "assets",
        entityCode: "EP-01",
        assetClass: "intermediate_clip",
        fileName: "clip.mp4",
        mimeType: "video/mp4",
        content: new TextEncoder().encode("clip"),
      }),
    ).rejects.toMatchObject({ code: "STORAGE_REMOTE_ERROR" });
  });

  it("genera URLs firmadas SigV4 reales sin red con el transporte S3", async () => {
    const env = getCloudflareR2Env(FAKE_R2_ENV);
    const transport = createS3CloudflareR2Transport(env);
    const url = new URL(
      await transport.presignGetObject("maestros/characters/cat-01/character_master_image/abc.png", 300),
    );
    expect(url.protocol).toBe("https:");
    expect(url.host).toContain("r2.cloudflarestorage.com");
    expect(decodeURIComponent(url.pathname)).toContain(
      "maestros/characters/cat-01/character_master_image/abc.png",
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("la fábrica entrega el adaptador R2 cuando MEDIA_STORAGE_PROVIDER=cloudflare_r2 y está configurado", () => {
    vi.stubEnv("MEDIA_STORAGE_PROVIDER", "cloudflare_r2");
    for (const [name, value] of Object.entries(FAKE_R2_ENV)) {
      vi.stubEnv(name, value ?? "");
    }

    const adapter = createMediaStorageAdapter();
    expect(adapter).toBeInstanceOf(CloudflareR2StorageAdapter);
    expect(adapter.isProductive).toBe(true);
    expect(getCloudflareR2StorageAdapter()).toBe(adapter);
  });

  it("la fábrica falla con STORAGE_PROVIDER_NOT_CONFIGURED si faltan variables", () => {
    for (const name of Object.keys(FAKE_R2_ENV)) {
      vi.stubEnv(name, "");
    }
    expect(() => createMediaStorageAdapter("cloudflare_r2")).toThrowError(StorageAdapterError);
  });
});