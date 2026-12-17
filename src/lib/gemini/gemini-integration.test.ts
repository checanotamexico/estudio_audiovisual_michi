import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  GEMINI_FLASH_MODEL,
  GEMINI_PROVIDER_CODE,
  calculateGeminiFlashCostUsd,
  recordCostLedgerNonBlocking,
} from "@/lib/gemini/cost";
import { generateScriptDraftWithGemini } from "@/lib/scripts/generator";

describe("Integración Gemini 2.5 Flash y cost_ledger sin bloqueo", () => {
  it("calcula costo USD real desde usageMetadata de gemini-2.5-flash", () => {
    const res = calculateGeminiFlashCostUsd({
      promptTokenCount: 1000,
      candidatesTokenCount: 500,
      totalTokenCount: 1500,
    });
    expect(res.tokensUsed).toBe(1500);
    // (1000 * 0.15 + 500 * 0.60) / 1_000_000 = 0.00045
    expect(res.costUsd).toBe(0.00045);
  });

  it("recordCostLedgerNonBlocking registra en cost_ledger y nunca bloquea ante errores de BD", async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const okClient = {
      from: () => ({
        insert: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return { error: null };
        },
      }),
    };

    const ok = await recordCostLedgerNonBlocking(okClient, {
      providerConfigId: "prov-1",
      editionId: "ed-1",
      processType: "script_generation",
      usageUnits: 1500,
      unitType: "tokens",
      costUsd: 0.00045,
    });
    expect(ok).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      provider_config_id: "prov-1",
      edition_id: "ed-1",
      process_type: "script_generation",
      usage_units: 1500,
      unit_type: "tokens",
      cost_usd: 0.00045,
    });

    const failingClient = {
      from: () => ({
        insert: async () => {
          throw new Error("DB down");
        },
      }),
    };
    const failedGracefully = await recordCostLedgerNonBlocking(failingClient, {
      providerConfigId: "prov-1",
      processType: "editorial_news_evaluation",
      usageUnits: 900,
      costUsd: 0.0002,
    });
    expect(failedGracefully).toBe(false);
  });

  it("generateScriptDraftWithGemini conecta generateCapsuleScript, acumula tokens/costo y hace fallback si falla", async () => {
    const baseInput = {
      editionId: "ed-1",
      editionCode: "MICH-2026-12-17",
      editionTitle: "Edición de prueba",
      editionType: "daily_regular" as const,
      targetDurationSec: 900,
      changeReason: "Prueba integración Gemini",
      segments: [
        {
          rundownSegmentId: "seg-1",
          position: 1,
          slotRole: "section" as const,
          sectionKey: "conduccion_central" as const,
          coverageSectionKey: "nacional" as const,
          coverageMode: "news" as const,
          characterCode: "CAT-01" as const,
          characterVersionId: "cv-1",
          cameoCharacterVersionId: null,
          targetDurationSec: 120,
          news: {
            newsItemId: "news-1",
            title: "Nota nacional verificada",
            summary: "Resumen oficial",
            isTragic: true,
            selectionGate: "approved",
            lifecycleStatus: "selected",
            dossierId: "dos-1",
            dossierVersionId: null,
            dossierVersionNumber: 1,
            dossierVersionSha256: "a".repeat(64),
            dossierEditorialStatus: "open",
            verificationReportId: "ver-1",
            verificationStatus: "verificado" as const,
            evaluationId: "eval-1",
            coverageProposalId: null,
            pendingUpdateProposalIds: [],
            openCorrectionIds: [],
            sources: [
              {
                sourceId: "src-1",
                sourceName: "Comunicado Oficial",
                sourceUrl: "https://gob.mx/nota",
                consultedAt: "2026-12-17T08:00:00.000Z",
                excerpt: "Texto oficial verificado.",
                reliabilityTier: "high" as const,
              },
            ],
            claims: [
              {
                id: "claim-1",
                claimText: "Se publicó el informe oficial.",
                classification: "fact" as const,
                attribution: "Comunicado Oficial",
                verificationStatus: "supported" as const,
              },
            ],
            evidences: [
              {
                evidenceId: "ev-1",
                claimId: "claim-1",
                sourceId: "src-1",
                evidenceType: "official_release" as const,
                reviewStatus: "supports" as const,
                excerptOrData: "Soporte oficial",
                mediaAssetId: null,
              },
            ],
          },
        },
      ],
    };

    const geminiDraft = await generateScriptDraftWithGemini(baseInput, {
      capsuleGenerator: async () => ({
        scriptText:
          "De acuerdo con el Comunicado Oficial, se publicó el informe oficial con rigor informativo.",
        tokensUsed: 800,
        costUsd: 0.00024,
        modelName: GEMINI_FLASH_MODEL,
        providerCode: GEMINI_PROVIDER_CODE,
      }),
    });

    expect(geminiDraft.providerCode).toBe(GEMINI_PROVIDER_CODE);
    expect(geminiDraft.modelName).toBe(GEMINI_FLASH_MODEL);
    expect(geminiDraft.tokensUsed).toBe(800);
    expect(geminiDraft.costUsd).toBe(0.00024);
    expect(geminiDraft.scriptBody.generatedMode).toBe("llm_assisted_validated");
    expect(geminiDraft.scriptBody.segments[0].forbiddenHumor).toBe(true);
    expect(geminiDraft.scriptBody.segments[0].blocks[0].text).toContain(
      "Comunicado Oficial",
    );

    const fallbackDraft = await generateScriptDraftWithGemini(baseInput, {
      capsuleGenerator: async () => {
        throw new Error("API timeout");
      },
    });
    expect(fallbackDraft.providerCode).toBe("deterministic-script-drafter");
    expect(fallbackDraft.costUsd).toBe(0);
    expect(fallbackDraft.tokensUsed).toBe(0);
  });
});
