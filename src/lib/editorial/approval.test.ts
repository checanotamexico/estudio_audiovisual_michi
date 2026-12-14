import { describe, expect, it } from "vitest";
import {
  assertHumanAdminActor,
  canPublish,
  evaluateDeliverableActionEligibility,
  evaluatePublicationGate,
  isApprovalLedgerEntryActive,
  isValidSha256,
  resolveDeliverableStreamStates,
  resolveEffectiveReviewStatus,
} from "@/lib/editorial/approval";
import type {
  ApprovalLedgerEntry,
  ApprovalPackageItemSnapshot,
  DeliverableVersionBase,
  EditorialActor,
} from "@/lib/editorial/types";
import {
  authorizePublicationSchema,
  recordEditorialDecisionSchema,
  revokeEditorialApprovalSchema,
} from "@/lib/editorial/validation";

const SHA_V1 = "a".repeat(64);
const SHA_V2 = "b".repeat(64);
const SHA_TAMPERED = "f".repeat(64);

const ADMIN_ID = "90000000-0000-4000-8000-000000000001";
const AUTH_USER_ID = "10000000-0000-4000-8000-000000000001";
const EDITION_ID = "20000000-0000-4000-8000-000000000001";
const DV_V1_ID = "30000000-0000-4000-8000-000000000001";
const DV_V2_ID = "30000000-0000-4000-8000-000000000002";
const APPROVAL_V1_ID = "40000000-0000-4000-8000-000000000001";
const REVOCATION_V1_ID = "40000000-0000-4000-8000-000000000099";
const PACKAGE_ID = "50000000-0000-4000-8000-000000000001";

const HUMAN_ADMIN: EditorialActor = {
  kind: "human_admin",
  adminProfileId: ADMIN_ID,
  authUserId: AUTH_USER_ID,
  displayName: "Administrador Editorial",
  role: "admin",
  isActive: true,
};

function makeDeliverable(
  overrides: Partial<DeliverableVersionBase> = {},
): DeliverableVersionBase {
  return {
    id: DV_V1_ID,
    editionId: EDITION_ID,
    editionCode: "MN-2026-12-14",
    editionTitle: "Edición Matutina",
    editionType: "daily_regular",
    broadcastDate: "2026-12-14",
    editionStatus: "awaiting_final_approval",
    proposalGate: "not_required",
    deliverableKind: "assembled_newscast",
    platformChannel: null,
    formatContract: "master_16x9",
    versionNumber: 1,
    parentVersionId: null,
    contentSha256: SHA_V1,
    qaStatus: "passed",
    approvalGate: "approved",
    finalApprovalId: APPROVAL_V1_ID,
    createdAt: "2026-12-14T10:00:00Z",
    ...overrides,
  };
}

function makeApproval(
  overrides: Partial<ApprovalLedgerEntry> = {},
): ApprovalLedgerEntry {
  return {
    id: APPROVAL_V1_ID,
    approvalScope: "deliverable_final",
    targetEntityId: DV_V1_ID,
    targetVersionNumber: 1,
    targetSha256: SHA_V1,
    decision: "approved",
    decidedBy: ADMIN_ID,
    decidedByName: "Administrador Editorial",
    decidedAt: "2026-12-14T10:15:00Z",
    rationale: "Aprobación final verificada",
    revokesApprovalId: null,
    isActive: true,
    revokedByApprovalId: null,
    revokedAt: null,
    revocationRationale: null,
    ...overrides,
  };
}

describe("US-008 · Dominio de aprobaciones editoriales y bloqueo de versiones", () => {
  describe("compuerta básica canPublish y validación SHA-256", () => {
    it("bloquea publicación en awaiting_approval y rejected; permite solo approved", () => {
      expect(canPublish("awaiting_approval")).toBe(false);
      expect(canPublish("rejected")).toBe(false);
      expect(canPublish("approved")).toBe(true);
    });

    it("valida hashes SHA-256 hexadecimales exactos de 64 caracteres", () => {
      expect(isValidSha256(SHA_V1)).toBe(true);
      expect(isValidSha256("A".repeat(64))).toBe(false);
      expect(isValidSha256("a".repeat(63))).toBe(false);
      expect(isValidSha256("z".repeat(64))).toBe(false);
      expect(isValidSha256(null)).toBe(false);
    });
  });

  describe("protección anti-worker / anti-IA (actor humano obligatorio)", () => {
    it("rechaza workers, procesos de IA, system, service_role, anónimos e inactivos", () => {
      const forbiddenActors: EditorialActor[] = [
        { kind: "worker", identifier: "render-worker-01" },
        { kind: "ai", identifier: "editorial-llm-agent" },
        { kind: "system", identifier: "cron-scheduler" },
        { kind: "service_role", identifier: "supabase-service-role" },
        { kind: "anonymous" },
        { kind: "authenticated_non_admin", authUserId: "u-2", role: "viewer" },
        { ...HUMAN_ADMIN, isActive: false },
      ];

      for (const actor of forbiddenActors) {
        const result = assertHumanAdminActor(actor);
        expect(result.ok).toBe(false);
        if (
          actor.kind === "worker" ||
          actor.kind === "ai" ||
          actor.kind === "system" ||
          actor.kind === "service_role"
        ) {
          expect(result.ok ? "" : result.code).toBe("WORKER_APPROVAL_FORBIDDEN");
        }
      }
    });

    it("acepta únicamente al administrador humano activo con rol admin", () => {
      const result = assertHumanAdminActor(HUMAN_ADMIN);
      expect(result).toEqual({
        ok: true,
        adminProfileId: ADMIN_ID,
        authUserId: AUTH_USER_ID,
        displayName: "Administrador Editorial",
      });
    });
  });

  describe("vinculación exacta de entidad, versión, hash y vigencia", () => {
    it("habilita publicación cuando versión actual, hash SHA-256, QA y aprobación humana coinciden", () => {
      const evaluation = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: makeDeliverable(),
        latestVersionNumberInStream: 1,
        latestVersionIdInStream: DV_V1_ID,
        approval: makeApproval(),
        unresolvedBlockingQaCount: 0,
        doc06Valid: true,
        idempotencyKey: "pub-mn-2026-12-14-v1-web",
      });

      expect(evaluation).toEqual({
        allowed: true,
        approvalId: APPROVAL_V1_ID,
        deliverableVersionId: DV_V1_ID,
        versionNumber: 1,
        contentSha256: SHA_V1,
        decidedBy: ADMIN_ID,
        decidedAt: "2026-12-14T10:15:00Z",
      });
    });

    it("impide reutilizar la aprobación de v1 para una versión distinta v2", () => {
      const v2 = makeDeliverable({
        id: DV_V2_ID,
        versionNumber: 2,
        parentVersionId: DV_V1_ID,
        contentSha256: SHA_V2,
        approvalGate: "approved",
        finalApprovalId: APPROVAL_V1_ID,
      });

      const evaluation = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: v2,
        latestVersionNumberInStream: 2,
        latestVersionIdInStream: DV_V2_ID,
        approval: makeApproval(), // Aprobación de v1
      });

      expect(evaluation.allowed).toBe(false);
      if (!evaluation.allowed) {
        expect(evaluation.code).toBe("APPROVAL_VERSION_MISMATCH");
      }
    });

    it("bloquea publicación si el hash SHA-256 no coincide exactamente", () => {
      const evaluation = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: makeDeliverable({ contentSha256: SHA_TAMPERED }),
        latestVersionNumberInStream: 1,
        approval: makeApproval({ targetSha256: SHA_V1 }),
      });

      expect(evaluation.allowed).toBe(false);
      if (!evaluation.allowed) {
        expect(evaluation.code).toBe("APPROVAL_HASH_MISMATCH");
      }
    });

    it("invalida la aprobación de v1 automáticamente cuando existe una nueva versión v2", () => {
      const v1 = makeDeliverable({
        id: DV_V1_ID,
        versionNumber: 1,
        contentSha256: SHA_V1,
        approvalGate: "approved",
        finalApprovalId: APPROVAL_V1_ID,
      });
      const v2 = makeDeliverable({
        id: DV_V2_ID,
        versionNumber: 2,
        parentVersionId: DV_V1_ID,
        contentSha256: SHA_V2,
        approvalGate: "awaiting_approval",
        finalApprovalId: null,
      });

      const states = resolveDeliverableStreamStates([v1, v2]);
      expect(states.get(DV_V1_ID)).toMatchObject({
        isLatestVersion: false,
        isSuperseded: true,
        supersededByVersionId: DV_V2_ID,
        supersededByVersionNumber: 2,
      });
      expect(states.get(DV_V2_ID)).toMatchObject({
        isLatestVersion: true,
        isSuperseded: false,
        supersededByVersionId: null,
        supersededByVersionNumber: null,
      });

      // v1 ya no puede publicarse aunque su aprobación previa no haya sido revocada manualmente.
      const v1Gate = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: v1,
        latestVersionNumberInStream: 2,
        latestVersionIdInStream: DV_V2_ID,
        approval: makeApproval(),
      });
      expect(v1Gate.allowed).toBe(false);
      if (!v1Gate.allowed) {
        expect(v1Gate.code).toBe("SUPERSEDED_BY_NEW_VERSION");
      }

      // v2 tampoco puede publicarse hasta recibir su propia aprobación expresa.
      const v2Gate = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: v2,
        latestVersionNumberInStream: 2,
        latestVersionIdInStream: DV_V2_ID,
        approval: null,
      });
      expect(v2Gate.allowed).toBe(false);
      if (!v2Gate.allowed) {
        expect(v2Gate.code).toBe("MISSING_FINAL_APPROVAL");
      }

      // Acciones sobre v1 superada quedan bloqueadas para aprobar/rechazar.
      const v1Actions = evaluateDeliverableActionEligibility({
        deliverable: v1,
        isSuperseded: true,
        supersededByVersionNumber: 2,
        activeApproval: makeApproval(),
        unresolvedBlockingQaCount: 0,
        doc06Valid: true,
      });
      expect(v1Actions.canApprove).toBe(false);
      expect(v1Actions.canReject).toBe(false);
      expect(
        resolveEffectiveReviewStatus({
          approvalGate: "approved",
          isSuperseded: true,
          activeApproval: makeApproval(),
          latestDecision: makeApproval(),
        }),
      ).toBe("superseded");
    });

    it("bloquea publicación si la aprobación fue revocada", () => {
      const revokedApproval = makeApproval({
        isActive: false,
        revokedByApprovalId: REVOCATION_V1_ID,
        revokedAt: "2026-12-14T10:30:00Z",
        revocationRationale: "Corrección editorial de último minuto",
      });

      expect(
        isApprovalLedgerEntryActive(
          { id: APPROVAL_V1_ID, decision: "approved" },
          [
            { decision: "approved", revokesApprovalId: null },
            { decision: "revoked", revokesApprovalId: APPROVAL_V1_ID },
          ],
        ),
      ).toBe(false);

      const gate = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: makeDeliverable(),
        latestVersionNumberInStream: 1,
        approval: revokedApproval,
      });

      expect(gate.allowed).toBe(false);
      if (!gate.allowed) {
        expect(gate.code).toBe("APPROVAL_REVOKED");
      }
    });

    it("bloquea publicación de versiones rechazadas, con QA bloqueante, sin propuesta especial o sin DOC-06", () => {
      const rejected = evaluatePublicationGate({
        deliverable: makeDeliverable({ approvalGate: "rejected", finalApprovalId: null }),
        latestVersionNumberInStream: 1,
        approval: null,
      });
      expect(rejected.allowed ? "" : rejected.code).toBe("VERSION_REJECTED");

      const blockingQa = evaluatePublicationGate({
        deliverable: makeDeliverable({ qaStatus: "failed_blocking" }),
        latestVersionNumberInStream: 1,
        approval: makeApproval(),
        unresolvedBlockingQaCount: 1,
      });
      expect(blockingQa.allowed ? "" : blockingQa.code).toBe("BLOCKING_QA_UNRESOLVED");

      const specialNoProposal = evaluatePublicationGate({
        deliverable: makeDeliverable({
          editionType: "extraordinary_special",
          proposalGate: "awaiting_approval",
        }),
        latestVersionNumberInStream: 1,
        approval: makeApproval(),
      });
      expect(specialNoProposal.allowed ? "" : specialNoProposal.code).toBe(
        "SPECIAL_PROPOSAL_UNAPPROVED",
      );

      const badDoc06 = evaluatePublicationGate({
        deliverable: makeDeliverable(),
        latestVersionNumberInStream: 1,
        approval: makeApproval(),
        doc06Valid: false,
      });
      expect(badDoc06.allowed ? "" : badDoc06.code).toBe("DOC06_GOVERNANCE_INVALID");

      const wrongScope = evaluatePublicationGate({
        deliverable: makeDeliverable(),
        latestVersionNumberInStream: 1,
        approval: makeApproval({ approvalScope: "script_version" }),
      });
      expect(wrongScope.allowed ? "" : wrongScope.code).toBe("INVALID_APPROVAL_SCOPE");
    });

    it("soporta aprobación mediante paquete sellado cuando coincide versión y hash exactos", () => {
      const pkgItems: ApprovalPackageItemSnapshot[] = [
        {
          id: "60000000-0000-4000-8000-000000000001",
          packageId: PACKAGE_ID,
          capsuleVersionId: null,
          deliverableVersionId: DV_V1_ID,
          itemVersionNumber: 1,
          itemSha256: SHA_V1,
        },
      ];

      const pkgApproval = makeApproval({
        approvalScope: "approval_package",
        targetEntityId: PACKAGE_ID,
        targetVersionNumber: null,
        targetSha256: SHA_V2, // package_sha256
      });

      const okGate = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: makeDeliverable(),
        latestVersionNumberInStream: 1,
        approval: pkgApproval,
        packageItems: pkgItems,
      });
      expect(okGate.allowed).toBe(true);

      const tamperedPkgGate = evaluatePublicationGate({
        actor: HUMAN_ADMIN,
        deliverable: makeDeliverable({ contentSha256: SHA_TAMPERED }),
        latestVersionNumberInStream: 1,
        approval: pkgApproval,
        packageItems: pkgItems,
      });
      expect(tamperedPkgGate.allowed ? "" : tamperedPkgGate.code).toBe(
        "APPROVAL_HASH_MISMATCH",
      );
    });
  });

  describe("esquemas Zod de validación editorial", () => {
    it("exige versión y hash SHA-256 para deliverable_final y motivo obligatorio en rechazo y revocación", () => {
      const missingHash = recordEditorialDecisionSchema.safeParse({
        approvalScope: "deliverable_final",
        targetId: DV_V1_ID,
        decision: "approved",
        targetVersionNumber: 1,
        targetSha256: "hash-invalido",
      });
      expect(missingHash.success).toBe(false);

      const rejectWithoutRationale = recordEditorialDecisionSchema.safeParse({
        approvalScope: "deliverable_final",
        targetId: DV_V1_ID,
        decision: "rejected",
        targetVersionNumber: 1,
        targetSha256: SHA_V1,
        rationale: "  ",
      });
      expect(rejectWithoutRationale.success).toBe(false);

      const revokeWithoutRationale = revokeEditorialApprovalSchema.safeParse({
        approvalId: APPROVAL_V1_ID,
        rationale: "",
      });
      expect(revokeWithoutRationale.success).toBe(false);

      const validAuthorize = authorizePublicationSchema.safeParse({
        deliverableVersionId: DV_V1_ID,
        targetId: "70000000-0000-4000-8000-000000000001",
        finalApprovalId: APPROVAL_V1_ID,
        expectedVersionNumber: 1,
        expectedSha256: SHA_V1,
        idempotencyKey: "pub-web-v1-001",
      });
      expect(validAuthorize.success).toBe(true);
    });
  });
});
