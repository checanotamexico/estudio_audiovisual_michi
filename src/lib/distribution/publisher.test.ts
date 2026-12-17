import { describe, expect, it } from "vitest";
import { executeAuthorizedDistribution } from "./publisher";

describe("distribution until a database dispatch RPC exists", () => {
  it("fails closed without writing publication or edition states", async () => {
    await expect(executeAuthorizedDistribution("edition-id")).rejects.toThrow(
      "Distribución desactivada",
    );
  });
});
