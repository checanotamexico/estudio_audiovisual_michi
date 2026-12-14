import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertHumanDossierEditor,
  buildDossierCode,
  evaluateClaimSupport,
  evaluateDossierIntegritySummary,
  validateClaimAttribution,
  validateSourceOriginalFieldsImmutable,
} from "@/lib/dossier/rules";
import type {
  DossierActor,
  DossierClaimRecord,
  DossierEvidenceRecord,
  DossierSourceRecord,
  DossierVerificationRecord,
} from "@/lib/dossier/types";
import {
  addDossierClaimSchema,
  addDossierSourceSchema,
  createDossierCorrectionSchema,
  createDossierSchema,
} from "@/lib/dossier/validation";

const ADMIN_ID = "90000000-0000-4000-8000-000000000707";
const DOSSIER_ID = "50000000-0000-4000-8000-000000000707";
const NEWS_ID = "60000000-0000-4000-8000-000000000707";
const SOURCE_ID = "70000000-0000-4000-8000-000000000707";
const CLAIM_ID = "80000000-0000-4000-8000-000000000707";

const ACTIVE_ADMIN: DossierActor = {
  kind: "human_admin",
  adminProfileId: ADMIN_ID,
  authUserId: "10000000-0000-4000-8000-000000000707",
  displayName: "Editor Principal",
  role: "admin",
  isActive: true,
};

describe("US-007 · Reglas de dominio, integridad y migración SQL del expediente editorial", () => {
  it("bloquea a workers, agentes de IA, service_role, anónimos e inactivos como editores humanos", () => {
    const blocked: DossierActor[] = [
      { kind: "worker", identifier: "research-worker" },
      { kind: "ai", identifier: "factcheck-llm" },
      { kind: "system" },
      { kind: "service_role" },
      { kind: "anonymous" },
      { kind: "authenticated_non_admin", authUserId: "u-9" },
      { ...ACTIVE_ADMIN, isActive: false },
    ];

    for (const actor of blocked) {
      const check = assertHumanDossierEditor(actor);
      expect(check.ok).toBe(false);
    }

    expect(assertHumanDossierEditor(ACTIVE_ADMIN)).toEqual({
      ok: true,
      adminProfileId: ADMIN_ID,
      authUserId: "10000000-0000-4000-8000-000000000707",
      displayName: "Editor Principal",
    });
  });

  it("exige atribución explícita para declaraciones, versiones y opiniones, y protege URL/fecha de consulta originales", () => {
    expect(validateClaimAttribution("statement", null).ok).toBe(false);
    expect(validateClaimAttribution("version", "   ").ok).toBe(false);
    expect(validateClaimAttribution("opinion", "").ok).toBe(false);
    expect(validateClaimAttribution("statement", "Vocería estatal").ok).toBe(true);
    expect(validateClaimAttribution("fact", null).ok).toBe(true);
    expect(validateClaimAttribution("pending_verification", null).ok).toBe(true);

    const urlChanged = validateSourceOriginalFieldsImmutable(
      { sourceUrl: "https://oficial.gob.mx/1", consultedAt: "2026-12-14T10:00:00Z" },
      { sourceUrl: "https://otro.mx/2" },
    );
    expect(urlChanged.ok).toBe(false);

    const dateChanged = validateSourceOriginalFieldsImmutable(
      { sourceUrl: "https://oficial.gob.mx/1", consultedAt: "2026-12-14T10:00:00Z" },
      { consultedAt: "2026-12-15T10:00:00Z" },
    );
    expect(dateChanged.ok).toBe(false);

    expect(
      validateSourceOriginalFieldsImmutable(
        { sourceUrl: "https://oficial.gob.mx/1", consultedAt: "2026-12-14T10:00:00Z" },
        {},
      ).ok,
    ).toBe(true);
  });

  it("no marca una afirmación como verificada solo por tener URL o evidencia sin revisión humana", () => {
    // Evidencia pendiente (sin revisión humana) -> NO verificada
    const pendingEval = evaluateClaimSupport(
      { id: CLAIM_ID, classification: "fact", verificationStatus: "pending" },
      [{ claimId: CLAIM_ID, reviewStatus: "pending_review", reviewedByAdminId: null }],
      [],
    );
    expect(pendingEval.hasVerifiedSupport).toBe(false);
    expect(pendingEval.requiresEditorialReview).toBe(true);

    // Evidencia revisada por humano que respalda -> verificada
    const supportedEval = evaluateClaimSupport(
      { id: CLAIM_ID, classification: "fact", verificationStatus: "supported" },
      [{ claimId: CLAIM_ID, reviewStatus: "supports", reviewedByAdminId: ADMIN_ID }],
      [],
    );
    expect(supportedEval.hasVerifiedSupport).toBe(true);
    expect(supportedEval.requiresEditorialReview).toBe(false);

    // Contradicción -> revierte verificación y exige revisión
    const contradictedEval = evaluateClaimSupport(
      { id: CLAIM_ID, classification: "fact", verificationStatus: "supported" },
      [
        { claimId: CLAIM_ID, reviewStatus: "supports", reviewedByAdminId: ADMIN_ID },
        { claimId: CLAIM_ID, reviewStatus: "contradicts", reviewedByAdminId: ADMIN_ID },
      ],
      [],
    );
    expect(contradictedEval.hasVerifiedSupport).toBe(false);
    expect(contradictedEval.requiresEditorialReview).toBe(true);
  });

  it("identifica pendientes y contradicciones en el resumen y garantiza canPublishDirectly = false (US-008)", () => {
    const src: DossierSourceRecord = {
      id: SOURCE_ID,
      dossierId: DOSSIER_ID,
      newsItemId: NEWS_ID,
      editorialSourceId: null,
      sourceName: "Diario Oficial",
      sourceUrl: "https://dof.gob.mx/nota",
      sourceType: "official",
      authorOrEntity: "SEGOB",
      publishedAt: null,
      consultedAt: "2026-12-14T08:00:00Z",
      excerpt: "Publicación oficial",
      reliabilityTier: "high",
      availabilityStatus: "available",
      editorNotes: null,
      recordedByAdminId: ADMIN_ID,
      recordedByJobId: null,
      recordedByLabel: "Editor Principal",
      createdAt: "2026-12-14T08:00:00Z",
      updatedAt: "2026-12-14T08:00:00Z",
    };

    const claim: DossierClaimRecord = {
      id: CLAIM_ID,
      dossierId: DOSSIER_ID,
      newsItemId: NEWS_ID,
      claimText: "Dato pendiente de confirmar",
      classification: "pending_verification",
      attribution: null,
      verificationStatus: "pending",
      editorNotes: null,
      createdByAdminId: ADMIN_ID,
      createdByJobId: null,
      createdAt: "2026-12-14T08:05:00Z",
      updatedAt: "2026-12-14T08:05:00Z",
      linkedEvidenceCount: 0,
      supportingEvidenceCount: 0,
      contradictingEvidenceCount: 0,
      hasVerifiedSupport: false,
      requiresEditorialReview: true,
    };

    const ev: DossierEvidenceRecord = {
      id: "e-1",
      dossierId: DOSSIER_ID,
      newsItemId: NEWS_ID,
      sourceId: SOURCE_ID,
      sourceName: "Diario Oficial",
      sourceUrl: "https://dof.gob.mx/nota",
      claimId: CLAIM_ID,
      evidenceType: "official_release",
      excerptOrData: "Cita textual",
      mediaAssetId: null,
      reviewStatus: "pending_review",
      observations: null,
      reviewedByAdminId: null,
      reviewedByName: null,
      reviewedAt: null,
      recordedByJobId: null,
      createdAt: "2026-12-14T08:10:00Z",
    };

    const ver: DossierVerificationRecord = {
      id: "v-1",
      newsItemId: NEWS_ID,
      dossierId: DOSSIER_ID,
      claimId: CLAIM_ID,
      sourceId: null,
      sourceUrl: "https://dof.gob.mx/nota",
      consultedAt: "2026-12-14T08:15:00Z",
      claimType: "pending_verification",
      excerptSummary: "Contraste inicial",
      verificationResult: "contradicted",
      contrastedSourceIds: [SOURCE_ID],
      agreementsSummary: "Coincide fecha",
      contradictionsSummary: "Difiere monto",
      editorialCriteria: "Solicitar confirmación oficial",
      pendingItems: "Confirmar monto final",
      verifiedByJobId: null,
      verifiedByAdminId: ADMIN_ID,
      reviewerLabel: "Editor Principal",
      isHumanReviewed: true,
      createdAt: "2026-12-14T08:15:00Z",
    };

    const summary = evaluateDossierIntegritySummary({
      sources: [src],
      claims: [claim],
      evidences: [ev],
      verifications: [ver],
      versions: [],
      corrections: [],
    });

    expect(summary.hasPendingVerifications).toBe(true);
    expect(summary.hasContradictions).toBe(true);
    expect(summary.pendingClaimsCount).toBe(1);
    expect(summary.contradictionsCount).toBe(1);
    expect(summary.canPublishDirectly).toBe(false);
    expect(summary.warnings.length).toBeGreaterThanOrEqual(3);
    expect(buildDossierCode("2026-12-14T10:00:00Z", NEWS_ID)).toMatch(/^EXP-20261214-[A-F0-9]{6}$/);
  });

  it("valida esquemas Zod de creación, fuentes, afirmaciones y correcciones", () => {
    expect(
      createDossierSchema.safeParse({
        title: "Noticia válida",
        summary: "Resumen editorial suficientemente detallado",
        category: "economia",
        regionScope: "mexico",
      }).success,
    ).toBe(true);

    expect(
      addDossierSourceSchema.safeParse({
        sourceName: "Medio oficial",
        sourceUrl: "javascript:alert(1)",
        sourceType: "web",
        excerpt: "Texto inválido por URL",
      }).success,
    ).toBe(false);

    expect(
      addDossierClaimSchema.safeParse({
        claimText: "Declaración sin atribución",
        classification: "statement",
        attribution: "",
      }).success,
    ).toBe(false);

    expect(
      createDossierCorrectionSchema.safeParse({
        correctedField: "summary",
        detectedUpdateSummary: "Se corrige el dato de inversión",
        proposedAction: "Ajustar resumen del expediente",
        correctionReason: "Comunicado rectificatorio oficial",
      }).success,
    ).toBe(true);
  });

  it("verifica que la migración 0013 cumple todas las invariantes de seguridad RLS US-006 y suite SQL US-007", () => {
    const migSql = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "0013_editorial_dossier_traceability.sql"),
      "utf8",
    );

    // Cero políticas FOR ALL y cero GRANT a anon/PUBLIC
    expect(migSql).not.toMatch(/FOR\s+ALL\s+TO/i);
    expect(migSql).not.toMatch(/^\s*GRANT\b[^;]*\bTO\b[^;]*\b(anon|PUBLIC)\b[^;]*;/gim);

    // Todas las funciones trigger tienen search_path seguro y REVOKE ALL
    const fnHeaders =
      migSql.match(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.[a-z0-9_]+\([\s\S]*?AS\s+\$\$/gi) ??
      [];
    expect(fnHeaders.length).toBe(7);
    for (const header of fnHeaders) {
      expect(header).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*public/i);
    }
    expect(migSql).toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION[\s\S]*guard_editorial_corrections_dossier\(\)/i);

    // Suite SQL dedicada US-007 completa (DOS-01 a DOS-09)
    const auditSql = readFileSync(
      path.join(process.cwd(), "supabase", "tests", "us007_editorial_dossier_audit.sql"),
      "utf8",
    );
    for (const marker of [
      "DOS-01",
      "DOS-02",
      "DOS-03",
      "DOS-04",
      "DOS-05",
      "DOS-06",
      "DOS-07",
      "DOS-08",
      "DOS-09",
    ]) {
      expect(auditSql).toContain(marker);
    }
  });
});
