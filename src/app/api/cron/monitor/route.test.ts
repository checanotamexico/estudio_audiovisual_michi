import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock("@/lib/notifications/alerts", () => ({
  sendEmailReport: vi.fn(),
  sendUrgentWhatsApp: vi.fn(),
}));
import { GET } from "./route";

describe("monitor cron authentication", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects requests when CRON_SECRET is absent", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const response = await GET(new Request("https://example.invalid/api/cron/monitor"));
    expect(response.status).toBe(503);
  });
});
