// User text is rendered as text. This fails the lint if anything can turn a string into markup or code.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FORBIDDEN = /dangerouslySetInnerHTML|\.(inner|outer)HTML\s*\+?=|insertAdjacentHTML|document\.write\(|\beval\(|new Function\(|createContextualFragment/;

const files = (directory) => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  if (statSync(path).isDirectory()) return files(path);
  return /\.(tsx?|jsx?|html)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
});

const problems = [...files(join(root, "src")), join(root, "index.html")].flatMap((path) =>
  readFileSync(path, "utf8").split("\n").flatMap((line, index) =>
    FORBIDDEN.test(line) ? [`${relative(root, path)}:${index + 1} raw HTML or code injection is not allowed`] : []));

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("No raw HTML sinks.");
