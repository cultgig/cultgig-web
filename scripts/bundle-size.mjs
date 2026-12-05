/** Gzipped size of the JavaScript a first visit downloads: the entry and everything it preloads. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const LIMIT_KB = 250;
const dist = process.argv[2] ?? "dist";
const html = readFileSync(join(dist, "index.html"), "utf8");
const files = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((match) => match[1]);
const sizes = files
  .map((file) => [file, gzipSync(readFileSync(join(dist, file)), { level: 9 }).length / 1000])
  .sort((a, b) => b[1] - a[1]);
const total = sizes.reduce((sum, [, size]) => sum + size, 0);
for (const [file, size] of sizes.slice(0, 8)) console.log(`${size.toFixed(1).padStart(7)} KB  ${file}`);
console.log(`Initial JavaScript: ${total.toFixed(1)} KB gzip in ${files.length} files (limit ${LIMIT_KB} KB)`);
if (total > LIMIT_KB) process.exit(1);
