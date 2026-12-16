import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const container = process.env.US020_PG_CONTAINER || "supabase_db_estudio-audiovisual-michi";
const suite = readFileSync(join(process.cwd(), "supabase/tests/us020_scripts_rundown_audit.sql"), "utf8")
  .replace(/^BEGIN;[ \t]*\r?\n/im, "")
  .replace(/^ROLLBACK;[ \t]*$/im, "");
function removeAdminIdentityGuard(signature, rpcName) {
  return `DO $mutation$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('${signature}'::regprocedure);
  IF position('IF v_admin_id IS NULL THEN' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Identity guard not found for ${rpcName}.';
  END IF;
  EXECUTE replace(v_definition, 'IF v_admin_id IS NULL THEN', 'IF false THEN');
END;
$mutation$;`;
}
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
  {
    id: "MUT-SEC-01",
    description: "Quitar la guarda de identidad de update_edition_rundown_segment",
    setup: removeAdminIdentityGuard(
      "public.update_edition_rundown_segment(uuid,uuid,timestamptz,text,text,uuid,integer,text,text,uuid,uuid,text)",
      "update_edition_rundown_segment",
    ),
    expectedFailure: "SEC-20-NONADMIN FALLO: update_edition_rundown_segment",
  },
  {
    id: "MUT-SEC-02",
    description: "Quitar la guarda de identidad de create_edition_rundown_segment",
    setup: removeAdminIdentityGuard(
      "public.create_edition_rundown_segment(uuid,integer,text,text,uuid,integer,text,text,uuid,uuid,text)",
      "create_edition_rundown_segment",
    ),
    expectedFailure: "SEC-20-NONADMIN FALLO: create_edition_rundown_segment",
  },
  {
    id: "MUT-SEC-03",
    description: "Quitar la guarda de identidad de get_edition_handoff_consistent_snapshot",
    setup: removeAdminIdentityGuard(
      "public.get_edition_handoff_consistent_snapshot(uuid)",
      "get_edition_handoff_consistent_snapshot",
    ),
    expectedFailure: "SEC-20-NONADMIN FALLO: get_edition_handoff_consistent_snapshot",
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

console.log("INFO H-16/H-17: no production mutation target is expected in US-020; snapshot identity and invalidation remain design-only inputs to US-021.");
console.log(`Mutation targets executed: ${mutations.length - failures}/${mutations.length}.`);
if (failures > 0) process.exit(1);
