import { cp, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mappings = [
  ["src/domain", "functions/cultgig-api/src/_shared/domain"],
  ["src/types", "functions/cultgig-api/src/_shared/types"],
];
const checkOnly = process.argv.includes("--check");

async function fileMap(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = new Map();
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      for (const [name, content] of await fileMap(path)) {
        files.set(relative(directory, resolve(path, name)), content);
      }
    } else if (entry.isFile()) {
      files.set(entry.name, await readFile(path));
    }
  }
  return files;
}

async function findDifferences(source, target) {
  const sourceFiles = await fileMap(source);
  let targetFiles;
  try {
    targetFiles = await fileMap(target);
  } catch (error) {
    if (error?.code === "ENOENT") return ["(missing shared directory)"];
    throw error;
  }
  const differences = [];
  for (const [name, sourceContent] of sourceFiles) {
    const targetContent = targetFiles.get(name);
    if (!targetContent || !sourceContent.equals(targetContent)) differences.push(name);
  }
  for (const name of targetFiles.keys()) {
    if (!sourceFiles.has(name)) differences.push(`${name} (extra in function copy)`);
  }
  return differences;
}

for (const [sourcePath, targetPath] of mappings) {
  const source = resolve(root, sourcePath);
  const target = resolve(root, targetPath);
  if (checkOnly) {
    const differences = await findDifferences(source, target);
    if (differences.length > 0) {
      console.error(`Out-of-sync shared files for ${sourcePath}: ${differences.join(", ")}`);
      process.exitCode = 1;
    }
    continue;
  }

  await rm(target, { recursive: true, force: true });
  await mkdir(dirname(target), { recursive: true });
  await cp(source, target, { recursive: true });
  const differences = await findDifferences(source, target);
  if (differences.length > 0) {
    throw new Error(`Failed to synchronize ${sourcePath}: ${differences.join(", ")}`);
  }
}

if (checkOnly && process.exitCode !== 1) {
  console.log("Shared domain and type files are synchronized.");
} else if (!checkOnly) {
  console.log("Shared domain and type files synchronized for the Function.");
}
