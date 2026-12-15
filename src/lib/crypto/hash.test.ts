import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  canonicalizeJsonValue,
  computeCanonicalJsonSha256,
  computeSha256Hex,
} from "@/lib/crypto/hash";

describe("US-020 Hashing neutral en src/lib/crypto/hash.ts (HASH-20-01, 02, 06, 07)", () => {
  it("HASH-20-01: produce SHA-256 idéntico de 64 hex ante distinto orden de llaves", () => {
    const a = { z: 1, a: { c: true, b: "hola" }, arr: [{ y: 2, x: 1 }] };
    const b = { arr: [{ x: 1, y: 2 }], a: { b: "hola", c: true }, z: 1 };
    const shaA = computeCanonicalJsonSha256(a);
    const shaB = computeCanonicalJsonSha256(b);
    expect(shaA).toMatch(/^[a-f0-9]{64}$/);
    expect(shaA).toBe(shaB);
  });

  it("HASH-20-02: cambiar 1 carácter en text o excerpt cambia el SHA-256", () => {
    const base = { blocks: [{ text: "Nota verificada." }], sources: [{ excerpt: "Cita textual." }] };
    const changedText = { blocks: [{ text: "Nota verificada!" }], sources: [{ excerpt: "Cita textual." }] };
    const changedExcerpt = { blocks: [{ text: "Nota verificada." }], sources: [{ excerpt: "Cita textual!" }] };

    const hBase = computeCanonicalJsonSha256(base);
    expect(computeCanonicalJsonSha256(changedText)).not.toBe(hBase);
    expect(computeCanonicalJsonSha256(changedExcerpt)).not.toBe(hBase);
  });

  it("HASH-20-07: preserva UTF-8 (acentos, ñ, emojis), omite undefined y rechaza NaN/Infinity", () => {
    const withUndef = { texto: "Querétaro año 2026 🐱", opcional: undefined };
    const withoutUndef = { texto: "Querétaro año 2026 🐱" };
    expect(canonicalizeJsonValue(withUndef)).toBe(canonicalizeJsonValue(withoutUndef));
    expect(computeCanonicalJsonSha256(withUndef)).toBe(computeCanonicalJsonSha256(withoutUndef));
    expect(computeSha256Hex("Querétaro 🐱")).toMatch(/^[a-f0-9]{64}$/);

    expect(() => canonicalizeJsonValue({ bad: Number.NaN })).toThrow(RangeError);
    expect(() => canonicalizeJsonValue({ bad: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => canonicalizeJsonValue({ bad: Number.NEGATIVE_INFINITY })).toThrow(RangeError);
  });

  it("HASH-20-06: src/lib/crypto/hash.ts y src/lib/scripts/* tienen 0 imports a local-adapter.ts", () => {
    const importLocalAdapterPattern = /^\s*(?:import|export)\b[\s\S]*?from\s+["'][^"']*local-adapter[^"']*["']/gm;
    const hashFile = readFileSync(
      path.join(process.cwd(), "src", "lib", "crypto", "hash.ts"),
      "utf8",
    );
    expect(hashFile).not.toMatch(importLocalAdapterPattern);

    const scriptsDir = path.join(process.cwd(), "src", "lib", "scripts");
    const files = readdirSync(scriptsDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const content = readFileSync(path.join(scriptsDir, file), "utf8");
      expect(content).not.toMatch(importLocalAdapterPattern);
    }
  });
});
