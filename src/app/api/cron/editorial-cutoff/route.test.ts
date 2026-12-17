import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { executeEditorialCutoffRunMock } = vi.hoisted(() => ({
  executeEditorialCutoffRunMock: vi.fn(),
}));

vi.mock("@/lib/cron/editorial-cutoff", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/cron/editorial-cutoff")
  >("@/lib/cron/editorial-cutoff");
  return {
    ...actual,
    executeEditorialCutoffRun: executeEditorialCutoffRunMock,
  };
});

import { POST } from "./route";
import { executeEditorialCutoffRun } from "@/lib/cron/editorial-cutoff";

describe("editorial-cutoff cron (04:30 AM CST)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("rechaza solicitudes si CRON_SECRET no está configurado (503) o si el token es inválido (401)", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const missingRes = await POST(
      new Request("https://example.invalid/api/cron/editorial-cutoff", {
        method: "POST",
      }),
    );
    expect(missingRes.status).toBe(503);

    vi.stubEnv("CRON_SECRET", "cutoff-secret-123");
    const invalidRes = await POST(
      new Request("https://example.invalid/api/cron/editorial-cutoff", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret" },
      }),
    );
    expect(invalidRes.status).toBe(401);
  });

  it("ejecuta el corte editorial con CRON_SECRET válido y devuelve el reporte", async () => {
    vi.stubEnv("CRON_SECRET", "cutoff-secret-123");
    executeEditorialCutoffRunMock.mockResolvedValueOnce({
      ok: true,
      data: {
        status: "executed",
        broadcastDate: "2026-12-17",
        editionId: "ed-1",
        editionCode: "MICH-2026-12-17",
        assignedNewsIds: ["news-top-1"],
        scriptGenerated: true,
        scriptPersisted: true,
        scriptVersionId: "sv-1",
        costUsd: 0.00042,
        tokensUsed: 1200,
      },
    });

    const res = await POST(
      new Request("https://example.invalid/api/cron/editorial-cutoff", {
        method: "POST",
        headers: {
          authorization: "Bearer cutoff-secret-123",
          "content-type": "application/json",
        },
        body: JSON.stringify({ broadcastDate: "2026-12-17" }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.cutoff.status).toBe("executed");
    expect(json.cutoff.assignedNewsIds).toEqual(["news-top-1"]);
    expect(json.cutoff.scriptGenerated).toBe(true);
    expect(executeEditorialCutoffRunMock).toHaveBeenCalledWith({
      broadcastDate: "2026-12-17",
      useGemini: true,
    });
  });

  it("asigna las notas de mayor puntaje sin sobrescribir guiones humanos y respeta la regla trágica CAT-01", async () => {
    // Usar la implementación real de executeEditorialCutoffRun con un cliente en memoria
    const actual = await vi.importActual<
      typeof import("@/lib/cron/editorial-cutoff")
    >("@/lib/cron/editorial-cutoff");

    const updatedSegments: Array<Record<string, unknown>> = [];
    const auditInserts: Array<Record<string, unknown>> = [];

    const editionRow = {
      id: "ed-1",
      code: "MICH-2026-12-17",
      title: "Edición Matutina",
      broadcast_date: "2026-12-17",
      status: "in_preparation",
      target_duration_sec: 900,
    };

    const mockClient = {
      from: (table: string) => {
        if (table === "editions") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: editionRow, error: null }),
                order: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [editionRow],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }

        if (table === "rundown_segments") {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    {
                      id: "seg-1",
                      position: 1,
                      slot_role: "section",
                      section_key: "calle_vida_urbana",
                      news_item_id: null,
                      character_version_id: "cv-cat02",
                      target_duration_sec: 120,
                    },
                    {
                      id: "seg-2",
                      position: 2,
                      slot_role: "section",
                      section_key: "conduccion_central",
                      news_item_id: null,
                      character_version_id: "cv-cat01",
                      target_duration_sec: 120,
                    },
                  ],
                  error: null,
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => ({
              eq: async (_col: string, id: string) => {
                updatedSegments.push({ id, ...payload });
                return { error: null };
              },
            }),
          };
        }

        if (table === "script_versions") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          };
        }

        if (table === "news_items") {
          return {
            select: () => ({
              is: () => ({
                order: () => ({
                  order: () => ({
                    limit: async () => ({
                      data: [
                        // Nota trágica de mayor puntaje: NO debe asignarse a seg-1 (CAT-02), SÍ a seg-2 (conduccion_central)
                        {
                          id: "news-tragic-99",
                          title: "Accidente grave",
                          ai_priority: 99,
                          is_tragic: true,
                          selection_gate: "awaiting_approval",
                          lifecycle_status: "evaluated",
                        },
                        {
                          id: "news-urban-85",
                          title: "Movilidad metropolitana",
                          ai_priority: 85,
                          is_tragic: false,
                          selection_gate: "awaiting_approval",
                          lifecycle_status: "evaluated",
                        },
                      ],
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        }

        if (table === "audit_events") {
          return {
            insert: async (row: Record<string, unknown>) => {
              auditInserts.push(row);
              return { error: null };
            },
          };
        }

        return {
          select: () => ({
            eq: () => ({
              order: () => ({ limit: async () => ({ data: [], error: null }) }),
            }),
          }),
        };
      },
      rpc: async () => ({
        data: null,
        error: { message: "snapshot skipped in unit test" },
      }),
    };

    const result = await actual.executeEditorialCutoffRun({
      client: mockClient as never,
      broadcastDate: "2026-12-17",
      useGemini: false,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("executed");
    // seg-1 (calle_vida_urbana) recibió news-urban-85; seg-2 (conduccion_central) recibió news-tragic-99
    expect(updatedSegments).toEqual([
      expect.objectContaining({ id: "seg-1", news_item_id: "news-urban-85" }),
      expect.objectContaining({ id: "seg-2", news_item_id: "news-tragic-99" }),
    ]);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].action).toBe("editorial.cutoff_0430_executed");
  });

  it("verifica que daily-schedule.yml programe el corte a las 30 10 * * * (04:30 AM CST)", () => {
    const yml = readFileSync(
      path.join(process.cwd(), ".github", "workflows", "daily-schedule.yml"),
      "utf8",
    );
    expect(yml).toContain('cron: "30 10 * * *"');
    expect(yml).toContain("/api/cron/editorial-cutoff");
    expect(yml).toContain("editorial_cutoff");
    expect(typeof executeEditorialCutoffRun).toBe("function");
  });
});
