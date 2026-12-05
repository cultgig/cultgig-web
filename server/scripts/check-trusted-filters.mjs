// With sanitizeFilter on, a query operator the server writes must be wrapped in trusted().
// `--write` adds the wrappers.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAst } from "rolldown/parseAst";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const write = process.argv.includes("--write");
const OPERATORS = new Set(["$in", "$nin", "$eq", "$ne", "$gt", "$gte", "$lt", "$lte", "$exists", "$all", "$regex", "$elemMatch", "$not", "$size", "$type"]);
// Top-level operators that sanitizeFilter rejects unless their value is trusted.
const TOP_LEVEL = new Set(["$expr", "$text"]);
// Index definitions and the helper itself are not query filters.
const SKIP_FILES = new Set(["lib/db.ts"]);
const SKIP_PROPERTIES = new Set(["partialFilterExpression"]);

const files = (directory) => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
});

const nameOf = (key) => key?.type === "Identifier" ? key.name : key?.type === "Literal" ? String(key.value) : "";
const isTrustedCall = (node) => node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "trusted";

function findUnmarked(tree) {
  const found = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node.type !== "string") return;
    if (isTrustedCall(node)) return;
    // Aggregation pipelines are not query filters: Mongoose neither casts nor sanitises them.
    if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && nameOf(node.callee.property) === "aggregate") return;
    if (node.type === "ObjectExpression" && node.properties.some((property) => OPERATORS.has(nameOf(property.key)))) {
      found.push(node);
      return;
    }
    if (node.type === "Property") {
      const name = nameOf(node.key);
      if (SKIP_PROPERTIES.has(name)) return;
      if (TOP_LEVEL.has(name) && !isTrustedCall(node.value)) {
        found.push(node.value);
        return;
      }
    }
    // `query.$text = {...}`
    if (node.type === "AssignmentExpression" && node.left.type === "MemberExpression" && !node.left.computed) {
      const name = nameOf(node.left.property);
      if ((OPERATORS.has(name) || TOP_LEVEL.has(name)) && !isTrustedCall(node.right)) {
        found.push(node.right);
        return;
      }
    }
    for (const value of Object.values(node)) if (value && typeof value === "object") visit(value);
  };
  visit(tree);
  return found;
}

let problems = 0;
for (const path of files(root)) {
  const name = relative(root, path).replaceAll("\\", "/");
  // Tests may build hostile filters on purpose; they are checked by running them.
  if (SKIP_FILES.has(name) || (!write && name.startsWith("tests/"))) continue;
  const source = readFileSync(path, "utf8");
  const targets = findUnmarked(parseAst(source, { lang: "ts" })).sort((a, b) => a.start - b.start);
  if (!targets.length) continue;
  problems += targets.length;
  if (!write) {
    for (const node of targets) {
      console.error(`${name}:${source.slice(0, node.start).split("\n").length} query operator is not wrapped in trusted()`);
    }
    continue;
  }
  let output = source;
  for (const node of targets.reverse()) {
    output = `${output.slice(0, node.start)}trusted(${output.slice(node.start, node.end)})${output.slice(node.end)}`;
  }
  if (!/import \{[^}]*\btrusted\b[^}]*\} from "[^"]*lib\/db"/.test(output)) {
    const specifier = relative(dirname(path), join(root, "lib/db")).replaceAll("\\", "/");
    output = `import { trusted } from "${specifier.startsWith(".") ? specifier : `./${specifier}`}";\n${output}`;
  }
  writeFileSync(path, output);
}

if (write) console.log(`Wrapped ${problems} operator object(s).`);
else if (problems) process.exit(1);
else console.log("Trusted filter check passed.");
