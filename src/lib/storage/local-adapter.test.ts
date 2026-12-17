import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  computeSha256Hex,
  createMediaStorageAdapter,
  LocalDeterministicStorageAdapter,
  StorageAdapterError,
} from "@/lib/storage/local-adapter";
import {
  ASSET_RETENTION_CLASSES,
  buildDeterministicStorageKey,
  CLOUDFLARE_R2_STORAGE_CONTRACT,
  computeRetentionExpiryIso,
  FUTURE_STORAGE_PROVIDER_CONTRACTS,
  resolveBucketForRetention,
  resolveRetentionPolicyForAssetClass,
  sanitizeStorageSegment,
} from "@/lib/storage/types";

describe("US-016 / US-017 — MediaStorageAdapter (Opción B: local determinista + contratos futuros)", () => {
  it("calcula SHA-256 real y almacena objetos de manera determinista con isProductive = false", async () => {
    const adapter = new LocalDeterministicStorageAdapter();
    const bytes = new TextEncoder().encode("gatalina-master-png-bytes-v1");
    const fixedNow = new Date("2026-12-14T10:00:00.000Z");

    const receipt = await adapter.storeObject({
      scope: "characters",
      entityCode: "CAT-01",
      assetClass: "character_master_image",
      fileName: "Gatalina Master v1.PNG",
      mimeType: "image/png",
      content: bytes,
      now: fixedNow,
    });

    expect(receipt.storageProvider).toBe("local_deterministic");
    expect(receipt.isProductive).toBe(false);
    expect(receipt.storageBucket).toBe("studio-character-canonical");
    expect(receipt.sha256).toBe(computeSha256Hex(bytes));
    expect(receipt.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(receipt.byteSize).toBe(bytes.byteLength);
    expect(receipt.retentionClass).toBe("character_canonical");
    expect(receipt.expiresAt).toBeNull();
    expect(receipt.storageKey).toBe(
      `characters/cat-01/character_master_image/${receipt.sha256.slice(0, 16)}.png`,
    );

    const head = await adapter.headObject(receipt);
    expect(head).not.toBeNull();
    expect(head?.sha256).toBe(receipt.sha256);

    const integrityOk = await adapter.verifyIntegrity(receipt, receipt.sha256);
    expect(integrityOk).toEqual({
      valid: true,
      expectedSha256: receipt.sha256,
      actualSha256: receipt.sha256,
    });

    const integrityBad = await adapter.verifyIntegrity(receipt, "f".repeat(64));
    expect(integrityBad.valid).toBe(false);
    expect(integrityBad.actualSha256).toBe(receipt.sha256);
  });

  it("es idempotente para el mismo contenido y rechaza objetos vacíos", async () => {
    const adapter = new LocalDeterministicStorageAdapter();
    const bytes = new TextEncoder().encode("voice-master-wav");

    const first = await adapter.storeObject({
      scope: "voices",
      entityCode: "CAT-01",
      assetClass: "voice_master_sample",
      fileName: "gatalina.wav",
      mimeType: "audio/wav",
      content: bytes,
      now: new Date("2026-12-14T10:00:00.000Z"),
    });

    const second = await adapter.storeObject({
      scope: "voices",
      entityCode: "CAT-01",
      assetClass: "voice_master_sample",
      fileName: "gatalina.wav",
      mimeType: "audio/wav",
      content: bytes,
      now: new Date("2026-12-14T11:00:00.000Z"),
    });

    expect(second.storageKey).toBe(first.storageKey);
    expect(second.storedAt).toBe(first.storedAt);

    await expect(
      adapter.storeObject({
        scope: "characters",
        entityCode: "CAT-01",
        assetClass: "character_master_image",
        fileName: "empty.png",
        mimeType: "image/png",
        content: new Uint8Array(),
      }),
    ).rejects.toThrowError(StorageAdapterError);
  });

  it("aplica políticas de retención acordadas: indefinida para canónicos/finales y 90 días para intermedios", () => {
    const fixedNow = new Date("2026-12-14T00:00:00.000Z");

    expect(resolveRetentionPolicyForAssetClass("character_master_image")).toEqual({
      retentionClass: "character_canonical",
      ttlDays: null,
    });
    expect(resolveRetentionPolicyForAssetClass("voice_master_sample")).toEqual({
      retentionClass: "character_canonical",
      ttlDays: null,
    });
    expect(resolveRetentionPolicyForAssetClass("character_3d_model")).toEqual({
      retentionClass: "character_canonical",
      ttlDays: null,
    });
    expect(resolveRetentionPolicyForAssetClass("original_source")).toEqual({
      retentionClass: "final_indefinite",
      ttlDays: null,
    });
    expect(resolveRetentionPolicyForAssetClass("voice_stem")).toEqual({
      retentionClass: "intermediate_90d",
      ttlDays: 90,
    });

    expect(computeRetentionExpiryIso("character_canonical", fixedNow)).toBeNull();
    expect(computeRetentionExpiryIso("final_indefinite", fixedNow)).toBeNull();
    expect(computeRetentionExpiryIso("audit_evidence", fixedNow)).toBeNull();
    expect(computeRetentionExpiryIso("intermediate_90d", fixedNow)).toBe(
      "2027-03-14T00:00:00.000Z",
    );

    for (const retention of ASSET_RETENTION_CLASSES) {
      expect(resolveBucketForRetention(retention)).toMatch(/^studio-/);
    }
  });

  it("genera URLs firmadas deterministas con expiración acotada y bloquea path traversal", async () => {
    const adapter = new LocalDeterministicStorageAdapter();
    const fixedNow = new Date("2026-12-14T12:00:00.000Z");

    const signed = await adapter.createSignedReadUrl(
      {
        storageProvider: "local_deterministic",
        storageBucket: "studio-character-canonical",
        storageKey: "characters/cat-01/character_master_image/abcdef0123456789.png",
      },
      { expiresInSec: 300, now: fixedNow },
    );

    expect(signed.isProductive).toBe(false);
    expect(signed.existsInLocalMemory).toBe(false);
    expect(signed.storageProvider).toBe("local_deterministic");
    expect(signed.expiresAt).toBe("2026-12-14T12:05:00.000Z");
    expect(signed.url).toContain("provider=local_deterministic");
    expect(signed.url).toContain("sig=");

    // Al almacenar en memoria, existsInLocalMemory es true; al limpiar o reiniciar instancia, vuelve a false (INT-04)
    const stored = await adapter.storeObject({
      scope: "characters",
      entityCode: "CAT-01",
      assetClass: "character_master_image",
      fileName: "restart-test.png",
      mimeType: "image/png",
      content: new TextEncoder().encode("ephemeral-bytes"),
      now: fixedNow,
    });
    const signedWhilePresent = await adapter.createSignedReadUrl(stored, { now: fixedNow });
    expect(signedWhilePresent.existsInLocalMemory).toBe(true);

    const freshInstanceAfterRestart = new LocalDeterministicStorageAdapter();
    expect(await freshInstanceAfterRestart.headObject(stored)).toBeNull();
    expect((await freshInstanceAfterRestart.verifyIntegrity(stored, stored.sha256)).valid).toBe(
      false,
    );
    const signedAfterRestart = await freshInstanceAfterRestart.createSignedReadUrl(stored, {
      now: fixedNow,
    });
    expect(signedAfterRestart.existsInLocalMemory).toBe(false);

    await adapter.deleteUncommittedObject(stored);
    expect(await adapter.headObject(stored)).toBeNull();

    await expect(
      adapter.createSignedReadUrl({
        storageProvider: "local_deterministic",
        storageBucket: "studio-character-canonical",
        storageKey: "../secrets/private.key",
      }),
    ).rejects.toMatchObject({ code: "STORAGE_INVALID_LOCATOR" });

    expect(sanitizeStorageSegment("../../etc/passwd", "fallback")).toBe("fallback");
    expect(sanitizeStorageSegment("..", "fallback")).toBe("fallback");
    expect(sanitizeStorageSegment("CAT-01 / Gatalina Ríos", "fallback")).toBe(
      "cat-01-gatalina-rios",
    );

    const safeKey = buildDeterministicStorageKey({
      scope: "characters",
      entityCode: "../CAT-01",
      assetClass: "character_master_image",
      sha256: "a".repeat(64),
      fileName: "../../evil.png",
      mimeType: "image/png",
    });
    expect(safeKey).not.toContain("..");
  });

  it("declara contratos futuros (Supabase Storage, S3) y R2 como proveedor productivo implementado", () => {
    vi.stubEnv("MEDIA_STORAGE_PROVIDER", "");
    for (const name of [
      "CLOUDFLARE_R2_ACCOUNT_ID",
      "CLOUDFLARE_R2_BUCKET",
      "CLOUDFLARE_R2_ACCESS_KEY_ID",
      "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
    ]) {
      vi.stubEnv(name, "");
    }

    try {
      const codes = FUTURE_STORAGE_PROVIDER_CONTRACTS.map((c) => c.providerCode);
      expect(codes).toEqual(["supabase_storage", "s3_compatible"]);

      for (const contract of FUTURE_STORAGE_PROVIDER_CONTRACTS) {
        expect(contract.implemented).toBe(false);
        expect(contract.adrStatus).toBe("pending_approval");
        expect(contract.requiredServerEnvVars.length).toBeGreaterThan(0);
      }

      expect(CLOUDFLARE_R2_STORAGE_CONTRACT.implemented).toBe(true);
      expect(CLOUDFLARE_R2_STORAGE_CONTRACT.adrStatus).toBe("approved");
      expect(CLOUDFLARE_R2_STORAGE_CONTRACT.requiredServerEnvVars).toEqual([
        "CLOUDFLARE_R2_ACCOUNT_ID",
        "CLOUDFLARE_R2_BUCKET",
        "CLOUDFLARE_R2_ACCESS_KEY_ID",
        "CLOUDFLARE_R2_SECRET_ACCESS_KEY",
      ]);

      const defaultAdapter = createMediaStorageAdapter();
      expect(defaultAdapter.providerCode).toBe("local_deterministic");
      expect(defaultAdapter.isProductive).toBe(false);
      expect(defaultAdapter.capabilities.suitableForProductionMasters).toBe(false);

      for (const futureCode of ["supabase_storage", "s3_compatible"] as const) {
        expect(() => createMediaStorageAdapter(futureCode)).toThrowError(StorageAdapterError);
        try {
          createMediaStorageAdapter(futureCode);
        } catch (err) {
          expect((err as StorageAdapterError).code).toBe("STORAGE_PROVIDER_NOT_IMPLEMENTED");
        }
      }

      // R2 está implementado: sin variables CLOUDFLARE_R2_* falla por configuración, no por implementación.
      try {
        createMediaStorageAdapter("cloudflare_r2");
        expect.unreachable("createMediaStorageAdapter('cloudflare_r2') debió fallar sin configuración");
      } catch (err) {
        expect(err).toBeInstanceOf(StorageAdapterError);
        expect((err as StorageAdapterError).code).toBe("STORAGE_PROVIDER_NOT_CONFIGURED");
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});