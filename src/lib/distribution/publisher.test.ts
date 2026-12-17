import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { buildDownloadablePackage, DISTRIBUTION_ORDER } from "./publisher";

describe("hybrid distribution", () => {
  it("keeps the PRD channel order", () => {
    expect(DISTRIBUTION_ORDER).toEqual(["web", "facebook", "tiktok", "youtube", "instagram"]);
  });

  it("creates a ZIP package with the adapted video, copy, hashtags and thumbnail", () => {
    const result = buildDownloadablePackage({
      video: new Uint8Array([1, 2, 3]),
      thumbnail: new Uint8Array([4, 5]),
      copy: "Copy de prueba",
      hashtags: ["#michi", "#noticias"],
    });
    const zip = new TextDecoder("latin1").decode(result);
    expect(result.slice(0, 4)).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
    expect(zip).toContain("video-adaptado.mp4");
    expect(zip).toContain("copy.txt");
    expect(zip).toContain("hashtags.txt");
    expect(zip).toContain("miniatura.jpg");
  });
});
