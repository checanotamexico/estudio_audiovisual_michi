import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const container = process.env.US020_PG_CONTAINER || "supabase_db_estudio-audiovisual-michi";
const suite = readFileSync(join(process.cwd(), "supabase/tests/us020_scripts_rundown_audit.sql"), "utf8")
  .replace(/^BEGIN;[ \t]*\r?\n/im, "")
  .replace(/^ROLLBACK;[ \t]*$/im, "");
const mutations = [
  {
    id: "MUT-H18-01",
    description: "Quitar el CHECK de excerpt",
    setup: "ALTER TABLE public.editorial_dossier_sources DROP CONSTRAINT editorial_dossier_sources_excerpt_check;",
    expectedFailure: "HAND-20-18a FALLO",
  },
  {
    id: "MUT-H18-02",
    description: "Desactivar la guarda INCOMPLETE_SOURCE_EXCERPT de la RPC",
    setup: `DO $mutation$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('public.get_edition_handoff_consistent_snapshot(uuid)'::regprocedure);
  IF position('IF v_has_incomplete_excerpt THEN' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'MUT-H18-02 no encontró la guarda esperada en la definición.';
  END IF;
  EXECUTE replace(v_definition, 'IF v_has_incomplete_excerpt THEN', 'IF false THEN');
END;
$mutation$;`,
    expectedFailure: "HAND-20-18b FALLO",
  },
];

let failures = 0;
for (const mutation of mutations) {
  const sql = `BEGIN;\n${mutation.setup}\n${suite}\nROLLBACK;\n`;
  const result = spawnSync(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", "-"],
    { input: sql, encoding: "utf8", windowsHide: true },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (result.status !== 0 && output.includes(mutation.expectedFailure)) {
    console.log(`KILLED ${mutation.id}: ${mutation.description}; regresión falló como se esperaba; transacción revertida al cerrar la sesión.`);
  } else {
    console.error(`FAIL ${mutation.id}: ${mutation.description}; status=${result.status}; expected failure marker=${mutation.expectedFailure}.`);
    if (result.error) console.error(result.error.message);
    if (result.stderr) console.error(result.stderr.trim().split(/\r?\n/).slice(-8).join("\n"));
    failures += 1;
  }
}

console.log("BLOCKED MUT-H16-01: no edition_handoff_snapshots/UNIQUE NULLS NOT DISTINCT existe en 0020; no hay control implementado que mutar.");
console.log("BLOCKED MUT-H17-01: no snapshot invalidation function/table existe en 0020; atomicidad es diseño diferido.");
console.log("BLOCKED MUT-H17-02: production_jobs cancellation/signaling del handoff no existe en el alcance implementado.");
console.log("Mutation targets executed: 2/5 (H-18); H-16/H-17 are explicit false-green coverage gaps until US-021.");
if (failures > 0 || mutations.length < 5) process.exit(1);
