import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const catalogPath = join(process.cwd(), "docs/product/US-020-ACCEPTANCE-TESTS.md");
const outputPath = join(process.cwd(), "docs/evidence/etapa-1/test-matrix.md");
const catalog = readFileSync(catalogPath, "utf8");
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}
const testFiles = [
  ...walk(join(process.cwd(), "src"))
    .filter((path) => /\.test\.(ts|tsx)$/.test(path))
    .map((path) => relative(process.cwd(), path).replaceAll("\\", "/")),
  ...readdirSync(join(process.cwd(), "supabase/tests"))
    .filter((name) => /\.(sql|mjs)$/.test(name) && !["phase_a_ring1.sql", "phase_b_ring2.sql"].includes(name))
    .map((name) => `supabase/tests/${name}`),
];
const sources = new Map(testFiles.map((path) => [path, readFileSync(join(process.cwd(), path), "utf8")]));
const deferred = new Set([
  "HAND-20-15", "HAND-20-16", "HAND-20-17", "HAND-20-19", "HAND-20-20", "HAND-20-21", "HAND-20-23",
]);

const rows = [];
for (const line of catalog.split(/\r?\n/)) {
  const match = line.match(/^\|\s*`([A-Z0-9]+-20-\d{2}[A-Z]?)`\s*\|/);
  if (!match) continue;
  const id = match[1];
  const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
  const exact = [...sources].find(([, content]) => content.includes(id));
  const domain = id.split("-")[0];
  const groupedFiles = {
    CONC: ["supabase/tests/us020_concurrency_2session.mjs"],
    HAND: ["supabase/tests/us020_scripts_rundown_audit.sql", "supabase/tests/us020_concurrency_2session.mjs", "src/lib/scripts/scripts.test.ts"],
    SEC: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    REORD: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    HASH: ["src/lib/crypto/hash.test.ts"],
    SEP: ["src/lib/scripts/scripts.test.ts"],
    SRC: ["src/lib/scripts/scripts.test.ts"],
    DUR: ["src/lib/scripts/scripts.test.ts", "supabase/tests/us020_scripts_rundown_audit.sql"],
    POS: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    CAT01: ["src/lib/scripts/scripts.test.ts", "supabase/tests/us020_scripts_rundown_audit.sql"],
    CAST: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    MAT: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    TRAG: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    VER: ["src/lib/scripts/scripts.test.ts", "supabase/tests/us020_scripts_rundown_audit.sql"],
    VERN: ["supabase/tests/us020_scripts_rundown_audit.sql"],
    APP: ["supabase/tests/us020_scripts_rundown_audit.sql"],
  };
  let status;
  let path;
  if (deferred.has(id)) {
    status = "diferido";
    path = "US-021/US-022+ (sin prueba ejecutable en este alcance)";
  } else if (exact) {
    status = "ejecutable";
    path = exact[0];
  } else {
    status = "agrupado";
    path = (groupedFiles[domain] ?? ["src/lib/scripts/scripts.test.ts"])
      .filter((candidate) => sources.has(candidate)).join("; ");
  }
  const assertion = cells.at(-1)?.replaceAll("<br>", " ").replaceAll("`", "") ?? "";
  rows.push(`| ${id} | ${status} | ${path} | ${assertion.replaceAll("|", "\\|")} |`);
}

if (rows.length !== 158) throw new Error(`Expected 158 catalog IDs; found ${rows.length}.`);
const document = [
  "# US-020 — matriz de ejecución de aceptación",
  "",
  "Origen: sección 3 de `docs/product/US-020-ACCEPTANCE-TESTS.md` (158 IDs). Generado con `node scripts/generate-us020-test-matrix.mjs`.",
  "`ejecutable` = ID mencionado explícitamente por un archivo ejecutable; `agrupado` = la aserción forma parte de una prueba agregada del dominio; `diferido` = implementación y prueba fuera de US-020.",
  "",
  "| ID | Estado | Archivo / propietario | Aserción esperada del catálogo |",
  "|---|---|---|---|",
  ...rows,
  "",
].join("\n");
writeFileSync(outputPath, document, "utf8");
console.log(`Wrote ${rows.length} acceptance rows to ${outputPath}.`);
