import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));
import { areAllPublicationsConfirmed } from "./publisher";

describe("areAllPublicationsConfirmed", () => {
  it("requires at least one publication with a remote confirmation for every channel", () => {
    expect(areAllPublicationsConfirmed([])).toBe(false);
    expect(areAllPublicationsConfirmed([
      { status: "published", external_post_id: "remote-1" },
      { status: "published", external_post_id: "remote-2" },
    ])).toBe(true);
    expect(areAllPublicationsConfirmed([
      { status: "published", external_post_id: "remote-1" },
      { status: "error", external_post_id: null },
    ])).toBe(false);
    expect(areAllPublicationsConfirmed([
      { status: "published", external_post_id: null },
    ])).toBe(false);
  });
});
