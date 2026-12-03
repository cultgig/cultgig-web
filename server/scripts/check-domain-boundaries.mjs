import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const domainRoot = resolve(fileURLToPath(new URL("../../src/domain", import.meta.url)));
const forbidden = new Set(["react", "react-dom", "express", "mongoose", "dom"]);
const violations = [];

async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      await visit(path);
      continue;
    }
    if (!/\.[cm]?[jt]sx?$/.test(entry.name)) continue;
    const source = await readFile(path, "utf8");
    const imports = source.matchAll(/(?:from\s*|import\s*\(|require\s*\()\s*["']([^"']+)["']/g);
    for (const [, specifier] of imports) {
      const rootImport = specifier.split("/")[0];
      if (forbidden.has(rootImport) || rootImport.startsWith("react-dom")) {
        violations.push(`${path}: ${specifier}`);
      }
    }
  }
}

await visit(domainRoot);
if (violations.length) {
  console.error(`Forbidden framework imports in src/domain:\n${violations.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log("Domain boundary check passed.");
}
