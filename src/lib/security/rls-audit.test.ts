import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations");
const TESTS_DIR = path.join(process.cwd(), "supabase", "tests");

const EXPECTED_MVP_TABLES = [
  "admin_profiles",
  "provider_configs",
  "audit_events",
  "media_assets",
  "characters",
  "character_versions",
  "character_initial_approvals",
  "editorial_sources",
  "news_items",
  "news_verifications",
  "editions",
  "rundown_segments",
  "script_versions",
  "production_jobs",
  "capsules",
  "capsule_versions",
  "deliverable_versions",
  "qa_checks",
  "approval_packages",
  "approval_package_items",
  "editorial_approvals",
  "publication_targets",
  "publications",
  "editorial_corrections",
  "cost_ledger",
  "publication_metrics_snapshots",
  "audience_interactions",
  "reply_drafts",
  "notifications",
  "backup_records",
] as const;

const EXPECTED_US007_DOSSIER_TABLES = [
  "editorial_dossiers",
  "editorial_dossier_versions",
  "editorial_dossier_sources",
  "editorial_dossier_claims",
  "editorial_dossier_evidences",
] as const;

const EXPECTED_US010_NEWS_TABLES = [
  "news_source_fetch_logs",
] as const;

const EXPECTED_US011_EVALUATION_TABLES = [
  "editorial_evaluation_weight_configs",
  "news_editorial_evaluations",
] as const;

const EXPECTED_US012_VERIFICATION_TABLES = [
  "editorial_verification_policies",
  "dossier_verification_reports",
] as const;

const EXPECTED_US013_NO_FILLER_TABLES = [
  "editorial_section_coverage_policies",
  "rundown_coverage_proposals",
] as const;

const EXPECTED_US018_SCENERY_TABLES = [
  "studio_scenery_items",
  "studio_scenery_versions",
  "studio_scenery_links",
] as const;

const EXPECTED_US014_UPDATES_TABLES = [
  "editorial_update_monitor_policies",
  "editorial_update_proposals",
] as const;

const EXPECTED_P2_NOTIFICATION_TABLES = [
  "admin_notification_contacts",
] as const;

const ALL_EXPECTED_TABLES = [
  ...EXPECTED_MVP_TABLES,
  ...EXPECTED_US007_DOSSIER_TABLES,
  ...EXPECTED_US010_NEWS_TABLES,
  ...EXPECTED_US011_EVALUATION_TABLES,
  ...EXPECTED_US012_VERIFICATION_TABLES,
  ...EXPECTED_US013_NO_FILLER_TABLES,
  ...EXPECTED_US018_SCENERY_TABLES,
  ...EXPECTED_US014_UPDATES_TABLES,
  ...EXPECTED_P2_NOTIFICATION_TABLES,
] as const;

function readAllMigrations(): Array<{ name: string; sql: string }> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  return files.map((name) => ({
    name,
    sql: readFileSync(path.join(MIGRATIONS_DIR, name), "utf8"),
  }));
}

describe("US-006 Invariantes estáticas de seguridad y RLS sobre migraciones", () => {
  const migrations = readAllMigrations();
  const fullSql = migrations.map((m) => `-- FILE: ${m.name}\n${m.sql}`).join("\n\n");

  it("define todas las tablas del esquema en public (48 totales: US-005/006, US-007, US-010..014, US-018 y P2 contactos de notificación) y habilita RLS en todas ellas", () => {
    const createdTables = new Set<string>();
    for (const match of fullSql.matchAll(/CREATE\s+TABLE\s+public\.([a-z0-9_]+)/gi)) {
      createdTables.add(match[1]);
    }

    expect(ALL_EXPECTED_TABLES.length).toBe(48);
    expect(createdTables.size).toBe(ALL_EXPECTED_TABLES.length);
    for (const table of ALL_EXPECTED_TABLES) {
      expect(createdTables.has(table)).toBe(true);
      const rlsPattern = new RegExp(
        `ALTER\\s+TABLE\\s+public\\.${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY\\s*;`,
        "i",
      );
      expect(fullSql).toMatch(rlsPattern);
    }
  });

  it("no otorga ningún GRANT a anon ni a PUBLIC y cierra el esquema public para ambos", () => {
    const forbiddenGrants = fullSql.match(
      /^\s*GRANT\b[^;]*\bTO\b[^;]*\b(anon|PUBLIC)\b[^;]*;/gim,
    );
    expect(forbiddenGrants).toBeNull();

    const hardening = migrations.find((m) => m.name === "0012_rls_security_hardening.sql");
    expect(hardening).toBeDefined();
    expect(hardening!.sql).toMatch(/REVOKE\s+ALL\s+ON\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon\s*;/i);
    expect(hardening!.sql).toMatch(/GRANT\s+USAGE\s+ON\s+SCHEMA\s+public\s+TO\s+authenticated,\s*service_role\s*;/i);
  });

  it("exige search_path = pg_catalog, public en todas las funciones SECURITY DEFINER", () => {
    const secdefBlocks = fullSql.match(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.[a-z0-9_]+\([\s\S]*?AS\s+\$\$/gi,
    );
    expect(secdefBlocks).not.toBeNull();

    const secdefHeaders = (secdefBlocks ?? []).filter((header) =>
      /SECURITY\s+DEFINER/i.test(header),
    );
    expect(secdefHeaders.length).toBeGreaterThanOrEqual(14);

    for (const header of secdefHeaders) {
      expect(header).toMatch(/SET\s+search_path\s*=\s*pg_catalog,\s*public/i);
    }
  });

  it("mantiene las 4 RPCs de aprobación/revocación humana fuera del alcance de service_role y anon", () => {
    const humanRpcs = [
      "record_character_initial_approval",
      "revoke_character_initial_approval",
      "record_editorial_decision",
      "revoke_editorial_approval",
    ];

    const grantExecBlocks =
      fullSql.match(/GRANT\s+EXECUTE\s+ON\s+FUNCTION[\s\S]*?;/gi) ?? [];

    for (const rpc of humanRpcs) {
      const matchingGrants = grantExecBlocks.filter((block) => block.includes(rpc));
      expect(matchingGrants.length).toBeGreaterThanOrEqual(1);
      for (const block of matchingGrants) {
        const toClause = block.match(/\bTO\b([\s\S]*);/i)?.[1] ?? "";
        expect(toClause.trim()).toBe("authenticated");
        expect(toClause).not.toMatch(/\bservice_role\b/i);
        expect(toClause).not.toMatch(/\banon\b/i);
        expect(toClause).not.toMatch(/\bPUBLIC\b/i);
      }
    }
  });

  it("incluye los 5 controles de endurecimiento SEC-01 a SEC-05 en 0012_rls_security_hardening.sql", () => {
    const hardening = migrations.find((m) => m.name === "0012_rls_security_hardening.sql");
    expect(hardening).toBeDefined();
    const sql = hardening!.sql;

    // SEC-01: anti-suplantación de audit_events para service_role
    expect(sql).toContain("guard_audit_events_insert");
    expect(sql).toContain("trg_audit_events_actor_integrity");
    expect(sql).toMatch(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.guard_audit_events_insert\(\)/i);

    // SEC-02: reemplazo de políticas FOR ALL por políticas explícitas por comando
    expect(sql).toContain("rundown_segments_admin_delete");
    expect(sql).not.toMatch(/FOR\s+ALL\s+TO\s+authenticated/i);

    // SEC-03: cierre del esquema public
    expect(sql).toMatch(/REVOKE\s+ALL\s+ON\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon/i);

    // SEC-04: privilegios UPDATE por columna en capsules y production_jobs
    expect(sql).toMatch(/REVOKE\s+UPDATE\s+ON\s+public\.capsules\s+FROM\s+authenticated,\s*service_role/i);
    expect(sql).toMatch(/REVOKE\s+UPDATE\s+ON\s+public\.production_jobs\s+FROM\s+authenticated,\s*service_role/i);

    // SEC-05: anti-spoofing de claims JWT para service_role en is_active_admin y current_admin_profile_id
    expect(sql).toContain("session_user <> 'service_role'");
    expect(sql).toContain("current_setting('role', true)");
  });

  it("mantiene v_editorial_dossier con security_invoker = true y suite SQL US-006 completa (RLS-01 a RLS-08)", () => {
    expect(fullSql).toMatch(
      /CREATE\s+OR\s+REPLACE\s+VIEW\s+public\.v_editorial_dossier\s+WITH\s*\(\s*security_invoker\s*=\s*true\s*\)/i,
    );

    const auditSuiteSql = readFileSync(
      path.join(TESTS_DIR, "us006_rls_security_audit.sql"),
      "utf8",
    );
    for (const marker of ["RLS-01", "RLS-02", "RLS-03", "RLS-04", "RLS-05", "RLS-06", "RLS-07", "RLS-08"]) {
      expect(auditSuiteSql).toContain(marker);
    }
  });
});
