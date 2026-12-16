import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, join } from "node:path";

const testsDir = join(process.cwd(), "supabase", "tests");
const excluded = new Set(["phase_a_ring1.sql", "phase_b_ring2.sql"]);
const container = process.env.US020_PG_CONTAINER || "supabase_db_estudio-audiovisual-michi";
const suites = readdirSync(testsDir)
  .filter((name) => name.endsWith(".sql") && !excluded.has(name))
  .sort();

if (suites.length === 0) {
  console.error("No active SQL suites found.");
  process.exit(1);
}

let failures = 0;
for (const suite of suites) {
  const path = join(testsDir, suite);
  const sql = readFileSync(path, "utf8");
  if (!/^\s*BEGIN\s*;/im.test(sql) || !/\bROLLBACK\s*;\s*$/im.test(sql)) {
    console.error(`FAIL ${basename(path)}: suite must finish its mutations inside BEGIN/ROLLBACK.`);
    failures += 1;
    continue;
  }

  const result = spawnSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", "-"],
    { input: sql, encoding: "utf8", windowsHide: true },
  );
  if (result.error || result.status !== 0) {
    console.error(`FAIL ${suite}`);
    if (result.error) console.error(result.error.message);
    if (result.stderr) console.error(result.stderr.trim());
    failures += 1;
  } else {
    console.log(`PASS ${suite}`);
  }
}

console.log(`SQL suites: ${suites.length - failures}/${suites.length} passed`);
if (failures > 0) process.exit(1);
