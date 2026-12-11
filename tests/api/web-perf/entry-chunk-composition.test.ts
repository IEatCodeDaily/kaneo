import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * KFL-86, fix 2: stable vendor libraries that never change between releases
 * were bundled into the app entry chunk, so every app-code edit invalidated
 * them in the browser cache. Splitting the biggest stable libraries into their
 * own long-lived chunks means the browser reuses them across deploys.
 *
 * These tests read the REAL built artifact (dist/) and pin:
 *   1. i18next must not live inside the entry chunk.
 *   2. The entry chunk must not regress past its post-fix-1 size (1150 KB).
 *   3. ALL eager JS (the entry plus every modulepreload the entry pulls)
 *      stays under the KFL-411 budget. Since the vendor-ui-sdk split (#136)
 *      the entry cap alone no longer bounds what a page downloads: SDK
 *      modules used by lazy routes are hoisted into a chunk the entry
 *      preloads eagerly, and only this total catches that.
 */

const webRoot = resolve(__dirname, "../../../apps/web");

function entryChunkName(): string {
  const html = readFileSync(join(webRoot, "dist/index.html"), "utf8");
  const m = html.match(/src="\/assets\/(index-[^"]+\.js)"/);
  if (!m) throw new Error("entry chunk not found in dist/index.html");
  return m[1];
}

function eagerChunkPaths(): string[] {
  const html = readFileSync(join(webRoot, "dist/index.html"), "utf8");
  const scripts = [
    ...html.matchAll(/<script[^>]+src="(\/assets\/[^"]+\.js)"/g),
  ].map((m) => m[1]);
  const preloads = [
    ...html.matchAll(
      /<link[^>]+rel="modulepreload"[^>]+href="(\/assets\/[^"]+\.js)"/g,
    ),
  ].map((m) => m[1]);
  return [...new Set([...scripts, ...preloads])];
}

describe("entry chunk composition (KFL-86)", () => {
  it("keeps i18next out of the entry chunk", () => {
    const js = readFileSync(
      join(webRoot, "dist/assets", entryChunkName()),
      "utf8",
    );
    // "i18next::" is i18next's internal logger prefix and survives minification.
    expect(js.includes("i18next::")).toBe(false);
  });

  // Slack raised 1151 -> 1160 KB: main had already grown to 1,178,453 B, 171 B under the old line, so
  // any small CSS/token change tripped it. A vendor lib slipping back into the entry is tens of KB.
  it("entry chunk does not regress past fix-1 level (1150 KB + slack)", () => {
    const size = statSync(join(webRoot, "dist/assets", entryChunkName())).size;
    expect(size).toBeLessThan(1160 * 1024);
  });

  // Measured on the vendor-ui-sdk split: ~1.73 MB eager on main after #136.
  // 1750 KiB leaves ~56 KB of headroom; a wave that grows the eager budget
  // past it must be a deliberate cap decision, not an accident.
  // W4 (popups on the SDK) is that decision. Re-measured on the final trees
  // (main 0c089d2d vs this branch, entry + modulepreloads): 1,733,843 ->
  // 1,803,380 B raw (gzip -9: 541,260 -> 563,650). The entry shrank 1,104,137
  // -> 965,770 B as Base UI popups left it, vendor-ui-sdk grew 164,200 ->
  // 372,104 B. Cap 1750 -> 1800 KiB (~40 KB headroom).
  it("total eager JS (entry + modulepreloads) stays under the KFL-411 budget", () => {
    const total = eagerChunkPaths().reduce(
      (n, p) => n + statSync(join(webRoot, "dist", p)).size,
      0,
    );
    expect(total).toBeLessThan(1800 * 1024);
  });
});
