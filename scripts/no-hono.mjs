#!/usr/bin/env node
// KFL-438 D2: Hono is gone from our code. This check fails the lint job the
// moment an import or a manifest entry names it again. Transitive copies
// (@modelcontextprotocol/sdk, @prisma/dev) stay in bun.lock under the root
// override floors — only DIRECT use is banned.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const SKIP = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".next",
  "cache",
]);
const CODE_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

// hono, hono/*, @hono/*, hono-openapi — as a module specifier.
const SPECIFIER =
  /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)["'](hono(?:\/[^"']*)?|@hono\/[^"']*|hono-openapi(?:\/[^"']*)?)["']/;
const DEP_KEYS = /^("?)(hono|@hono\/.+|hono-openapi)\1$/;

const findings = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full);
      continue;
    }
    const rel = relative(ROOT, full);
    if (entry === "package.json") {
      const manifest = JSON.parse(readFileSync(full, "utf8"));
      for (const section of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ]) {
        for (const key of Object.keys(manifest[section] ?? {})) {
          if (DEP_KEYS.test(key)) {
            findings.push(`${rel}: ${section}.${key}`);
          }
        }
      }
      continue;
    }
    if (!CODE_EXT.test(entry)) continue;
    const text = readFileSync(full, "utf8");
    const match = SPECIFIER.exec(text);
    if (match) {
      findings.push(`${rel}: imports "${match[1]}"`);
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error("Hono found in our code again (KFL-438 D2 removed it):");
  for (const finding of findings) {
    console.error(`  ${finding}`);
  }
  process.exit(1);
}
console.log("no direct hono import or manifest entry");
