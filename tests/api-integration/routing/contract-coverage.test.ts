import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { effectRoutes } from "../helpers/effect-routes";

/**
 * B4: every endpoint the web contract declares (apps/api/src/contract.ts, as
 * listed in contract.endpoints.txt) is either wrapped in a
 * `checked<"METHOD", "/path">()` / `checkedRaw<...>()` guard line in the
 * Effect specs, or listed below with a reason. A server change that drops,
 * renames or forgets a contract endpoint fails here even when its types still
 * compile, and the same run proves each contract endpoint is really served by
 * an Effect group or a known edge route.
 */

const here = fileURLToPath(new URL(".", import.meta.url));
const httpDir = join(here, "../../../apps/api/src/effect/http");

const contractEndpoints = readFileSync(
  join(here, "../../../apps/api/src/contract.endpoints.txt"),
  "utf8",
)
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);

/** Edge routes still mounted by src/index.ts, outside every Effect group. */
const edgeRoutes = [
  "GET /api/config",
  "GET /api/public-board/:id",
  "GET /api/invitation/public/:id",
];

/** The checked-in exception list for the contract drift guard.
 * kind "unwrapped": no guard line at all (reason says why).
 * kind "late-body": wrapped with checked(...)("late-body"); the request body
 *   is validated in the endpoint's probe, so only the response is checked. */
const exceptions: ReadonlyArray<{
  method: string;
  path: string;
  kind: "unwrapped" | "late-body";
  reason: string;
}> = [
  {
    method: "GET",
    path: "/config",
    kind: "unwrapped",
    reason: "edge route in src/index.ts; no Effect spec to guard (C1)",
  },
  {
    method: "GET",
    path: "/public-board/:id",
    kind: "unwrapped",
    reason: "edge route in src/index.ts; no Effect spec to guard (C1)",
  },
  {
    method: "GET",
    path: "/invitation/public/:id",
    kind: "unwrapped",
    reason: "edge route in src/index.ts; no Effect spec to guard (C1)",
  },
  {
    method: "GET",
    path: "/initiative",
    kind: "unwrapped",
    reason: "core passes the probe result through untyped",
  },
  {
    method: "GET",
    path: "/initiative/digest",
    kind: "unwrapped",
    reason: "core passes the probe result through untyped",
  },
  {
    method: "PATCH",
    path: "/github-integration/board/:boardId",
    kind: "unwrapped",
    reason: "core returns a Response built with wireJson",
  },
  {
    method: "PATCH",
    path: "/gitea-integration/board/:boardId",
    kind: "unwrapped",
    reason: "core returns a Response built with wireJson",
  },
  {
    method: "DELETE",
    path: "/project/:id/resources/:linkId",
    kind: "unwrapped",
    reason: "empty 204 response; no typed body to compare",
  },
  {
    method: "PATCH",
    path: "/initiative/:id",
    kind: "late-body",
    reason: "late JSON body validated in the probe, not by bodySchema",
  },
  {
    method: "PUT",
    path: "/initiative/:id/projects",
    kind: "late-body",
    reason: "late JSON body validated in the probe, not by bodySchema",
  },
  {
    method: "POST",
    path: "/initiative/:id/updates",
    kind: "late-body",
    reason: "late JSON body validated in the probe, not by bodySchema",
  },
  {
    method: "POST",
    path: "/initiative/:id/resources",
    kind: "late-body",
    reason: "late JSON body validated in the probe, not by bodySchema",
  },
];

// Scan the spec sources for guard lines: `checked<"GET", "/board">()` (and
// checkedRaw for the handwritten label/column groups), with a third
// "late-body" type argument on the endpoints whose body is checked later.
// Reading source keeps the guard a pure type identity: it marks nothing at
// runtime.
const wrapperRe =
  /(checkedRaw|checked)<"([A-Z]+)", "([^"]+)"(?:, "late-body")?>/g;
const fullyWrapped = new Set<string>();
const lateBodyWrapped = new Set<string>();
for (const file of readdirSync(httpDir).sort()) {
  if (
    !file.startsWith("group-specs-") &&
    file !== "label-group.ts" &&
    file !== "column-group.ts"
  ) {
    continue;
  }
  const source = readFileSync(join(httpDir, file), "utf8");
  for (const match of source.matchAll(wrapperRe)) {
    const key = `${match[2]} ${match[3]}`;
    if (match[0].includes("late-body")) {
      lateBodyWrapped.add(key);
    } else {
      fullyWrapped.add(key);
    }
  }
}

describe("contract coverage (B4)", () => {
  it("reads the 140-entry contract endpoint list", () => {
    expect(contractEndpoints.length).toBe(140);
    expect(new Set(contractEndpoints).size).toBe(140);
  });

  it("wraps or excepts every contract endpoint, with no stale exception", () => {
    const contract = new Set(contractEndpoints);
    const excepted = new Set(
      exceptions.map(({ method, path }) => `${method} ${path}`),
    );

    // No guard line may point outside the contract.
    const wrappedOutside = [...fullyWrapped, ...lateBodyWrapped].filter(
      (key) => !contract.has(key),
    );
    expect(wrappedOutside, "guard lines for non-contract endpoints").toEqual(
      [],
    );

    // Every contract endpoint: fully wrapped, or on the exception list.
    const forgotten = contractEndpoints.filter(
      (key) => !fullyWrapped.has(key) && !excepted.has(key),
    );
    expect(
      forgotten,
      "contract endpoints neither wrapped nor on the exception list",
    ).toEqual([]);

    // Exception entries must exist and describe reality.
    for (const { method, path, kind } of exceptions) {
      const key = `${method} ${path}`;
      expect(
        contract.has(key),
        `stale exception: ${key} is not a contract endpoint`,
      ).toBe(true);
      if (kind === "unwrapped") {
        expect(
          fullyWrapped.has(key) || lateBodyWrapped.has(key),
          `stale exception: ${key} is wrapped; drop it from the list`,
        ).toBe(false);
      } else {
        expect(
          lateBodyWrapped.has(key),
          `stale exception: ${key} is not wrapped with ("late-body")`,
        ).toBe(true);
      }
    }
  });

  it("serves every contract endpoint from an Effect group or edge route", () => {
    const served = new Set([...effectRoutes, ...edgeRoutes]);
    const unserved = contractEndpoints
      .map((key) => {
        const [method, path] = key.split(" ");
        return `${method} /api${path}`;
      })
      .filter((servedPath) => !served.has(servedPath));
    expect(unserved, "contract endpoints nothing serves").toEqual([]);
  });
});
