import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("monitor cron authentication", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects requests when CRON_SECRET is absent", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await GET(new Request("https://example.invalid/api/cron/monitor"));
    expect(response.status).toBe(503);
  });

  it("leaves the legacy monitor disabled even for an authenticated cron caller", async () => {
    vi.stubEnv("CRON_SECRET", "test-only-secret");
    const response = await GET(new Request("https://example.invalid/api/cron/monitor", {
      headers: { authorization: "Bearer test-only-secret" },
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("desactivado") });
  });
});
