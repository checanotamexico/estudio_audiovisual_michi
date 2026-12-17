import { describe, expect, it } from "vitest";
import {
  checkSourceText,
  schemaFromMigrations,
} from "../../../scripts/schema-reference-check.mjs";

const schema = schemaFromMigrations([
  `CREATE TABLE public.editions (
    id uuid PRIMARY KEY,
    status text NOT NULL
  );
  CREATE TABLE public.publications (
    id uuid PRIMARY KEY,
    edition_id uuid NOT NULL
  );`,
]);

describe("migration schema reference checker", () => {
  it("accepts real tables and columns", () => {
    expect(checkSourceText(
      "valid.ts",
      'client.from("editions").select("id, status").eq("status", "approved");',
      schema,
    )).toEqual([]);
  });

  it("reports a table missing from migration definitions", () => {
    expect(checkSourceText(
      "invalid.ts",
      'client.from("episodes").select("id");',
      schema,
    ).join(" ")).toContain('table "episodes" is absent');
  });

  it("reports missing selected, related and written columns", () => {
    const violations = checkSourceText(
      "invalid-columns.ts",
      'client.from("editions").select("missing_column"); client.from("publications").select("editions(missing_related_column)"); client.from("publications").update({ unknown_status: "published" });',
      schema,
    ).join("\n");
    expect(violations).toContain("editions.missing_column");
    expect(violations).toContain("editions.missing_related_column");
    expect(violations).toContain("publications.unknown_status");
  });
});
