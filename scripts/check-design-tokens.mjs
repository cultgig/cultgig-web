/**
 * Fails when a component steps outside the design tokens: a hex or rgb() colour, a default
 * Tailwind palette colour, an off-scale font size or shadow, or a token class that doesn't exist
 * (which renders as no style at all).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(join(dir, entry.name))
    : /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [join(dir, entry.name)] : []);

// Token families and their allowed shades, read from tailwind.config.ts.
const config = readFileSync("tailwind.config.ts", "utf8");
const families = {};
for (const name of ["brand", "surface", "ink", "line", "overlay", "status"]) {
  const body = config.match(new RegExp(`\\b${name}: \\{([^}]*)\\}`))?.[1];
  if (!body) throw new Error(`Could not read the "${name}" colours from tailwind.config.ts`);
  families[name] = new Set([...body.matchAll(/(?:^|[\s,{])'?([\w-]+)'?:/g)].map((m) => m[1]));
}

const prefix = "(?<![\\w-])(?:bg|text|border|ring|outline|fill|stroke|from|to|via|divide|placeholder|decoration)(?:-[trblxy])?";
const rules = [
  ["hex colour", /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b|(?<=["'\[:\s])#[0-9a-fA-F]{3}\b/g],
  ["rgb()/hsl() colour", /(?<![\w-])(?:rgba?|hsla?)\(\s*\d[^)]*\)/g],
  ["palette colour", new RegExp(`${prefix}-(?:black|white|gray|slate|zinc|neutral|stone|red|green|blue|yellow|amber|emerald|orange|purple|pink|indigo)(?:-\\d+)?(?![\\w-])`, "g")],
  ["arbitrary font size", /(?<![\w-])text-\[\d[^\]]*\]/g],
  ["off-scale shadow", /(?<![\w-])shadow-(?:xl|2xl|inner|\[[^\]]*\])/g],
  ["undefined token", new RegExp(`${prefix}-(?:(?:danger|tertiary)(?![\\w-])|(brand|surface|ink|line|overlay|status)-([\\w-]+))`, "g"),
    (m) => !m[1] || !families[m[1]].has(m[2])],
];

const problems = [];
for (const file of walk("src")) {
  readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    for (const [what, pattern, isBad = () => true] of rules) {
      for (const match of line.matchAll(pattern)) {
        if (isBad(match)) problems.push(`${file}:${index + 1}  ${what}: ${match[0]}`);
      }
    }
  });
}
if (problems.length) {
  console.error(`Design tokens: ${problems.length} problem(s)\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("Design tokens: ok");
