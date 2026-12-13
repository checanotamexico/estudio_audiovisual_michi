import { describe, expect, it } from "vitest";
import { canPublish } from "./approval";

describe("publication approval gate", () => {
  it("blocks publication while approval is pending", () => {
    expect(canPublish("awaiting_approval")).toBe(false);
  });

  it("allows publication only after explicit approval", () => {
    expect(canPublish("approved")).toBe(true);
    expect(canPublish("rejected")).toBe(false);
  });
});
