import { z } from "zod";
import { voiceProfileSpecSchema } from "@/lib/providers/voice";
import { RUNDOWN_SECTION_KEYS } from "@/lib/rundown/coverage";
import {
  CANONICAL_CHARACTER_SECTION_KEYS,
  COVERAGE_MODES,
  EDITION_TYPES,
  EVIDENCE_REVIEW_STATUSES,
  EVIDENCE_TYPES,
  OFFICIAL_CHARACTER_CODES,
  SCRIPT_BLOCK_KINDS,
  SCRIPT_GENERATED_MODES,
  SLOT_ROLES,
  SOURCE_RELIABILITY_TIERS,
  STATEMENT_BASES,
  TONE_DIRECTIVES,
  VERIFICATION_STATUSES,
} from "@/lib/scripts/types";

export const sha256HexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "Debe ser un hash SHA-256 hexadecimal de 64 caracteres.");

export const uuidSchema = z.string().uuid("Identificador UUID inválido.");

export const scriptSourceRefV1Schema = z
  .object({
    sourceId: uuidSchema,
    sourceName: z.string().trim().min(1, "sourceName es obligatorio."),
    sourceUrl: z.string().trim().min(1).nullable(),
    consultedAt: z.string().trim().min(1, "consultedAt es obligatorio."),
    excerpt: z
      .string({
        error: "MISSING_SOURCE_EXCERPT: sources[].excerpt es obligatorio.",
      })
      .trim()
      .min(1, "MISSING_SOURCE_EXCERPT: sources[].excerpt no puede estar vacío."),
    reliabilityTier: z.enum(SOURCE_RELIABILITY_TIERS),
  })
  .strict();

export const scriptEvidenceRefV1Schema = z
  .object({
    evidenceId: uuidSchema,
    sourceId: uuidSchema,
    claimId: uuidSchema.nullable(),
    evidenceType: z.enum(EVIDENCE_TYPES),
    excerptOrData: z.string().trim().min(1),
    reviewStatus: z.enum(EVIDENCE_REVIEW_STATUSES),
    mediaAssetId: uuidSchema.nullable(),
  })
  .strict();

export const scriptBlockV1Schema = z
  .object({
    blockId: z.string().trim().min(1),
    order: z.number().int().min(1),
    speakerCharacterCode: z.enum(OFFICIAL_CHARACTER_CODES),
    // OBLIGATORIO sin valor por defecto (H-10 / SEP-20-07).
    blockKind: z.enum(SCRIPT_BLOCK_KINDS),
    text: z.string().trim().min(1, "El texto del bloque no puede estar vacío."),
    attribution: z.string().trim().min(1).nullable(),
    verificationCaveat: z.string().trim().min(1).nullable(),
    statementBasis: z.enum(STATEMENT_BASES).nullable(),
    claimIds: z.array(uuidSchema),
    sourceIds: z.array(uuidSchema),
    evidenceIds: z.array(uuidSchema),
    estimatedSpeechSec: z.number().int().min(0),
  })
  .strict()
  .superRefine((block, ctx) => {
    if (block.blockKind === "statement") {
      if (!block.attribution || block.attribution.trim().length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["attribution"],
          message:
            "MISSING_STATEMENT_ATTRIBUTION: Todo bloque statement requiere attribution.",
        });
      }
      if (block.statementBasis === null) {
        ctx.addIssue({
          code: "custom",
          path: ["statementBasis"],
          message:
            "MISSING_STATEMENT_BASIS: Todo bloque statement requiere statementBasis ('evidence_ref' o 'source_excerpt').",
        });
      }
      if (block.sourceIds.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["sourceIds"],
          message:
            "STATEMENT_REQUIRES_SOURCE: Todo bloque statement requiere al menos 1 sourceId.",
        });
      }
      if (block.statementBasis === "evidence_ref" && block.evidenceIds.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["evidenceIds"],
          message:
            "STATEMENT_EVIDENCE_REF_REQUIRES_EVIDENCE: statementBasis='evidence_ref' requiere al menos 1 evidenceId.",
        });
      }
    } else if (block.statementBasis !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["statementBasis"],
        message:
          "INVALID_STATEMENT_BASIS: statementBasis solo se permite en bloques statement (debe ser null en otros blockKind).",
      });
    }

    if (block.blockKind === "opinion") {
      if (!block.attribution || block.attribution.trim().length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["attribution"],
          message:
            "MISSING_OPINION_ATTRIBUTION: Todo bloque opinion requiere attribution.",
        });
      }
    }

    if (block.blockKind === "fact") {
      if (
        block.claimIds.length === 0 ||
        block.sourceIds.length === 0 ||
        block.evidenceIds.length === 0
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["claimIds"],
          message:
            "FACT_REQUIRES_CLAIM_SOURCE_AND_EVIDENCE: Todo bloque fact requiere claimIds, sourceIds y evidenceIds no vacíos.",
        });
      }
    }

    if (block.blockKind === "transition") {
      if (
        block.attribution !== null ||
        block.claimIds.length > 0 ||
        block.sourceIds.length > 0 ||
        block.evidenceIds.length > 0
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["blockKind"],
          message:
            "INVALID_TRANSITION_REFS: Un bloque transition no debe llevar attribution ni referencias factuales.",
        });
      }
    }
  });

export const scriptSegmentV1Schema = z
  .object({
    rundownSegmentId: uuidSchema,
    position: z.number().int().min(1),
    slotRole: z.enum(SLOT_ROLES),
    sectionKey: z.enum(CANONICAL_CHARACTER_SECTION_KEYS),
    coverageSectionKey: z.enum(RUNDOWN_SECTION_KEYS).nullable(),
    coverageMode: z.enum(COVERAGE_MODES),
    characterCode: z.enum(OFFICIAL_CHARACTER_CODES),
    characterVersionId: uuidSchema,
    cameoCharacterVersionId: uuidSchema.nullable(),
    assignmentOverrideReason: z.string().trim().min(1).nullable(),
    sceneryItemId: uuidSchema.nullable(),
    sceneryVersionId: uuidSchema.nullable(),
    timing: z
      .object({
        startSec: z.number().int().min(0),
        endSec: z.number().int().min(1),
        segmentAudiovisualDurationSec: z.number().int().min(1),
        estimatedSpeechDurationSec: z.number().int().min(0),
        visualBufferSec: z.number().int(),
      })
      .strict(),
    editorialRefs: z
      .object({
        newsItemId: uuidSchema.nullable(),
        dossierId: uuidSchema.nullable(),
        dossierVersionId: uuidSchema.nullable(),
        dossierVersionNumber: z.number().int().min(1).nullable(),
        dossierVersionSha256: sha256HexSchema.nullable(),
        verificationReportId: uuidSchema.nullable(),
        verificationStatus: z.enum(VERIFICATION_STATUSES).nullable(),
        evaluationId: uuidSchema.nullable(),
        coverageProposalId: uuidSchema.nullable(),
        pendingUpdateProposalIds: z.array(uuidSchema),
        isTragic: z.boolean(),
      })
      .strict(),
    headline: z.string().trim().min(1),
    toneDirective: z.enum(TONE_DIRECTIVES),
    forbiddenHumor: z.boolean(),
    blocks: z.array(scriptBlockV1Schema).min(1),
    sources: z.array(scriptSourceRefV1Schema),
    evidences: z.array(scriptEvidenceRefV1Schema),
    productionNotes: z
      .object({
        lowerThirdText: z.string().trim().min(1).nullable(),
        cameraFramingHint: z.string().trim().min(1).nullable(),
        visualCues: z.array(z.string().trim().min(1)),
      })
      .strict(),
  })
  .strict();

export const scriptBodyV1Schema = z
  .object({
    schemaVersion: z.literal("script-body-v1"),
    editionId: uuidSchema,
    editionCode: z.string().trim().min(1),
    editionType: z.enum(EDITION_TYPES),
    targetDurationSec: z.number().int().min(1),
    rundownFingerprintSha256: sha256HexSchema,
    editorialStateFingerprintSha256: sha256HexSchema,
    generatedMode: z.enum(SCRIPT_GENERATED_MODES),
    changeReason: z.string().trim().min(1),
    segments: z.array(scriptSegmentV1Schema).min(1),
  })
  .strict();

export const editionScriptHandoffV1Schema = z
  .object({
    contractVersion: z.literal("EditionScriptHandoffV1"),
    generatedAt: z.string().datetime({ offset: true }),
    handoffSha256: sha256HexSchema,
    edition: z
      .object({
        editionId: uuidSchema,
        editionCode: z.string().trim().min(1),
        title: z.string().trim().min(1),
        editionType: z.enum(EDITION_TYPES),
        broadcastDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        targetPublishAt: z.string().trim().min(1),
        targetDurationSec: z.number().int().min(1),
        totalRundownDurationSec: z.number().int().min(1),
      })
      .strict(),
    approvals: z
      .object({
        proposalApprovalId: uuidSchema.nullable(),
        proposalApprovedAt: z.string().trim().min(1).nullable(),
        proposalApprovedByAdminId: uuidSchema.nullable(),
        rundownApprovalId: uuidSchema,
        rundownApprovedAt: z.string().trim().min(1),
        rundownApprovedByAdminId: uuidSchema,
        scriptApprovalId: uuidSchema,
        scriptApprovedAt: z.string().trim().min(1),
        scriptApprovedByAdminId: uuidSchema,
      })
      .strict(),
    script: z
      .object({
        scriptVersionId: uuidSchema,
        versionNumber: z.number().int().min(1),
        contentSha256: sha256HexSchema,
        rundownFingerprintSha256: sha256HexSchema,
        editorialStateFingerprintSha256: sha256HexSchema,
      })
      .strict(),
    segments: z
      .array(
        z
          .object({
            rundownSegmentId: uuidSchema,
            position: z.number().int().min(1),
            slotRole: z.enum(SLOT_ROLES),
            sectionKey: z.enum(CANONICAL_CHARACTER_SECTION_KEYS),
            coverageSectionKey: z.enum(RUNDOWN_SECTION_KEYS).nullable(),
            coverageMode: z.enum(COVERAGE_MODES),
            timing: z
              .object({
                startSec: z.number().int().min(0),
                endSec: z.number().int().min(1),
                targetDurationSec: z.number().int().min(1),
                estimatedSpeechDurationSec: z.number().int().min(0),
                visualBufferSec: z.number().int().min(0),
              })
              .strict(),
            character: z
              .object({
                characterId: uuidSchema,
                characterCode: z.enum(OFFICIAL_CHARACTER_CODES),
                characterVersionId: uuidSchema,
                characterVersionNumber: z.number().int().min(1),
                characterSpecSha256: sha256HexSchema,
                doc06CompleteVerified: z.literal(true),
                visualRefAssetId: uuidSchema,
                model3dAssetId: uuidSchema.nullable(),
                voiceReferenceAssetId: uuidSchema.nullable(),
                voiceProfileSpec: voiceProfileSpecSchema,
                cameoCharacterVersionId: uuidSchema.nullable(),
              })
              .strict(),
            scenery: z
              .object({
                sceneryItemId: uuidSchema.nullable(),
                sceneryCode: z.string().trim().min(1).nullable(),
                sceneryVersionId: uuidSchema.nullable(),
                sceneryVersionNumber: z.number().int().min(1).nullable(),
                scenerySpecSha256: sha256HexSchema.nullable(),
                sceneryApprovalId: uuidSchema.nullable(),
                sceneVisualMediaAssetId: uuidSchema.nullable(),
                sceneryModel3dAssetId: uuidSchema.nullable(),
                sceneryAdditionalRefAssetIds: z.array(uuidSchema),
                storageIsProductive: z.boolean(),
              })
              .strict(),
            editorialLineage: z
              .object({
                newsItemId: uuidSchema.nullable(),
                dossierId: uuidSchema.nullable(),
                dossierCode: z.string().trim().min(1).nullable(),
                dossierVersionId: uuidSchema.nullable(),
                dossierVersionNumber: z.number().int().min(1).nullable(),
                dossierVersionSha256: sha256HexSchema.nullable(),
                verificationReportId: uuidSchema.nullable(),
                verificationStatus: z.enum(VERIFICATION_STATUSES).nullable(),
                coverageProposalId: uuidSchema.nullable(),
                isTragic: z.boolean(),
              })
              .strict(),
            scriptSegment: z
              .object({
                headline: z.string().trim().min(1),
                toneDirective: z.enum(TONE_DIRECTIVES),
                forbiddenHumor: z.boolean(),
                blocks: z.array(scriptBlockV1Schema).min(1),
                sources: z.array(scriptSourceRefV1Schema),
                evidences: z.array(scriptEvidenceRefV1Schema),
                productionNotes: z
                  .object({
                    lowerThirdText: z.string().trim().min(1).nullable(),
                    cameraFramingHint: z.string().trim().min(1).nullable(),
                    visualCues: z.array(z.string().trim().min(1)),
                  })
                  .strict(),
              })
              .strict(),
            segmentSha256: sha256HexSchema,
            idempotencyKey: z.string().trim().min(8),
          })
          .strict(),
      )
      .min(2),
  })
  .strict();

export const createEditionRequestSchema = z
  .object({
    code: z.string().trim().min(3).max(64),
    title: z.string().trim().min(3).max(160),
    editionType: z.enum(EDITION_TYPES).default("daily_regular"),
    broadcastDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    targetPublishAt: z.string().datetime({ offset: true }),
    targetDurationSec: z.number().int().min(60).max(3600).default(900),
    approvedCharacterCodes: z
      .array(z.enum(OFFICIAL_CHARACTER_CODES))
      .min(1)
      .nullable()
      .optional(),
    specialProposalPayload: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.editionType === "daily_regular" && data.targetDurationSec !== 900) {
      ctx.addIssue({
        code: "custom",
        path: ["targetDurationSec"],
        message: "Una edición daily_regular debe tener targetDurationSec = 900.",
      });
    }
    if (
      data.editionType !== "daily_regular" &&
      data.approvedCharacterCodes &&
      !data.approvedCharacterCodes.includes("CAT-01")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["approvedCharacterCodes"],
        message: "Las ediciones especiales deben incluir a CAT-01.",
      });
    }
  });

export const createRundownSegmentRequestSchema = z.object({
  position: z.number().int().min(1),
  slotRole: z.enum(SLOT_ROLES),
  sectionKey: z.enum(CANONICAL_CHARACTER_SECTION_KEYS),
  characterVersionId: uuidSchema,
  targetDurationSec: z.number().int().min(10).max(900),
  coverageMode: z.enum(COVERAGE_MODES).default("news"),
  coverageSectionKey: z.enum(RUNDOWN_SECTION_KEYS).nullable().optional(),
  newsItemId: uuidSchema.nullable().optional(),
  cameoCharacterVersionId: uuidSchema.nullable().optional(),
  editorialNotes: z.string().trim().max(1000).nullable().optional(),
});

export const updateRundownSegmentRequestSchema = z.object({
  expectedUpdatedAt: z.string().trim().min(1),
  slotRole: z.enum(SLOT_ROLES),
  sectionKey: z.enum(CANONICAL_CHARACTER_SECTION_KEYS),
  characterVersionId: uuidSchema,
  targetDurationSec: z.number().int().min(10).max(900),
  coverageMode: z.enum(COVERAGE_MODES),
  coverageSectionKey: z.enum(RUNDOWN_SECTION_KEYS).nullable().optional(),
  newsItemId: uuidSchema.nullable().optional(),
  cameoCharacterVersionId: uuidSchema.nullable().optional(),
  editorialNotes: z.string().trim().max(1000).nullable().optional(),
});

export const reorderRundownRequestSchema = z.object({
  orderedSegmentIds: z.array(uuidSchema).min(1),
});

export const createScriptVersionRequestSchema = z.object({
  expectedParentVersionId: uuidSchema.nullable(),
  scriptBody: scriptBodyV1Schema,
});
