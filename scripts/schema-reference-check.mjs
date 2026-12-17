import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const RESERVED_TABLE_WORDS = new Set(["check", "constraint", "primary", "unique", "foreign"]);
const COLUMN_FILTERS = new Set([
  "eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in",
  "contains", "containedBy", "overlaps", "match", "not", "order", "filter",
]);

export function schemaFromMigrations(migrations) {
  const schema = new Map();
  for (const sql of migrations) {
    const tablePattern = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)^\s*\);/gim;
    for (const match of sql.matchAll(tablePattern)) {
      const columns = schema.get(match[1]) ?? new Set();
      for (const line of match[2].split(/\r?\n/)) {
        const columnMatch = line.match(/^\s*([a-z_][a-z0-9_]*)\s+[a-z_][a-z0-9_]*(?:\[\])?/i);
        if (columnMatch && !RESERVED_TABLE_WORDS.has(columnMatch[1].toLowerCase())) {
          columns.add(columnMatch[1]);
        }
      }
      schema.set(match[1], columns);
    }

    const alterPattern = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?public\.([a-z_][a-z0-9_]*)\s+([\s\S]*?);/gim;
    for (const match of sql.matchAll(alterPattern)) {
      const columns = schema.get(match[1]) ?? new Set();
      for (const addMatch of match[2].matchAll(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gim)) {
        columns.add(addMatch[1]);
      }
      schema.set(match[1], columns);
    }

    const viewPattern = /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+public\.([a-z_][a-z0-9_]*)/gim;
    for (const match of sql.matchAll(viewPattern)) schema.set(match[1], new Set(["*"]));
  }
  return schema;
}

function propertyName(expression) {
  return ts.isPropertyAccessExpression(expression) ? expression.name.text : null;
}

function stringArgument(call) {
  const value = call.arguments[0];
  return value && ts.isStringLiteralLike(value) ? value.text : null;
}

function tableForCall(node) {
  let current = node;
  while (current) {
    if (ts.isCallExpression(current) && propertyName(current.expression) === "from") {
      const base = current.expression.expression;
      if (ts.isPropertyAccessExpression(base) && base.name.text === "storage") return null;
      return stringArgument(current);
    }
    if (ts.isCallExpression(current)) current = current.expression;
    else if (ts.isPropertyAccessExpression(current)) current = current.expression;
    else break;
  }
  return null;
}

function splitSelectFields(select) {
  const fields = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < select.length; i += 1) {
    if (select[i] === "(") depth += 1;
    else if (select[i] === ")") depth -= 1;
    else if (select[i] === "," && depth === 0) {
      fields.push(select.slice(start, i).trim());
      start = i + 1;
    }
  }
  fields.push(select.slice(start).trim());
  return fields.filter(Boolean);
}

function addColumnViolation(table, column, line, schema, violations, file) {
  const relationColumn = column.split(".");
  let targetTable = table;
  let targetColumn = relationColumn.at(-1);
  if (relationColumn.length > 1) {
    targetTable = relationColumn.at(-2);
  }
  const knownColumns = schema.get(targetTable);
  if (!knownColumns) {
    violations.push(`${file}:${line}: relation/table "${targetTable}" is absent from migrations`);
  } else if (targetColumn !== "*" && !knownColumns.has(targetColumn)) {
    violations.push(`${file}:${line}: column "${targetTable}.${targetColumn}" is absent from migrations`);
  }
}

function checkSelectFields(select, table, line, schema, violations, file) {
  for (const field of splitSelectFields(select)) {
    if (field === "*" || field === "" || field.startsWith("count(")) continue;
    const open = field.indexOf("(");
    if (open >= 0) {
      const relationLabel = field.slice(0, open).trim().split(":").at(-1).split("!")[0].trim();
      const close = field.lastIndexOf(")");
      const nested = field.slice(open + 1, close < open ? undefined : close);
      if (!schema.has(relationLabel)) {
        violations.push(`${file}:${line}: relation/table "${relationLabel}" is absent from migrations`);
      } else {
        checkSelectFields(nested, relationLabel, line, schema, violations, file);
      }
      continue;
    }
    const column = field.includes(":") ? field.split(":").at(-1).trim() : field;
    if (/^[a-z_][a-z0-9_.]*$/i.test(column)) {
      addColumnViolation(table, column, line, schema, violations, file);
    }
  }
}

function checkMutationFields(value, table, line, schema, violations, file) {
  if (!ts.isObjectLiteralExpression(value)) return;
  const columns = schema.get(table);
  if (!columns) return;
  for (const property of value.properties) {
    if (ts.isSpreadAssignment(property) || !("name" in property) || !property.name) continue;
    const name = ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)
      ? property.name.text
      : null;
    if (name && !columns.has(name)) {
      violations.push(`${file}:${line}: column "${table}.${name}" is absent from migrations`);
    }
  }
}

export function checkSourceText(file, text, schema) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const violations = [];
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const method = propertyName(node.expression);
      const table = tableForCall(node);
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      if (method === "from") {
        const fromTable = stringArgument(node);
        const base = node.expression.expression;
        const isStorage = ts.isPropertyAccessExpression(base) && base.name.text === "storage";
        if (fromTable && !isStorage && !schema.has(fromTable)) {
          violations.push(`${file}:${line}: table "${fromTable}" is absent from migrations`);
        }
      } else if (table && schema.has(table)) {
        if (method === "select") {
          const fields = stringArgument(node);
          if (fields) checkSelectFields(fields, table, line, schema, violations, file);
        } else if (COLUMN_FILTERS.has(method)) {
          const column = stringArgument(node);
          if (column && method === "order" && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
            const referencedTable = node.arguments[1].properties.find((property) =>
              "name" in property && property.name && ts.isIdentifier(property.name) && property.name.text === "referencedTable",
            );
            if (referencedTable && ts.isPropertyAssignment(referencedTable) && ts.isStringLiteralLike(referencedTable.initializer)) {
              addColumnViolation(referencedTable.initializer.text, column, line, schema, violations, file);
            } else if (column) {
              addColumnViolation(table, column, line, schema, violations, file);
            }
          } else if (column) addColumnViolation(table, column, line, schema, violations, file);
        } else if (["insert", "update", "upsert"].includes(method) && node.arguments[0]) {
          checkMutationFields(node.arguments[0], table, line, schema, violations, file);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return violations;
}

function sourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(fullPath);
    if (!/\.(?:ts|tsx|js|jsx)$/.test(entry.name) || /\.test\./.test(entry.name)) return [];
    return [fullPath];
  });
}

export function checkRepository(root = process.cwd()) {
  const migrations = fs.readdirSync(path.join(root, "supabase", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => fs.readFileSync(path.join(root, "supabase", "migrations", name), "utf8"));
  const schema = schemaFromMigrations(migrations);
  const files = [
    ...sourceFiles(path.join(root, "src")),
    ...sourceFiles(path.join(root, "worker")),
  ];
  return files.flatMap((file) =>
    checkSourceText(path.relative(root, file), fs.readFileSync(file, "utf8"), schema),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const violations = checkRepository();
  if (violations.length) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Schema reference check passed.");
  }
}
