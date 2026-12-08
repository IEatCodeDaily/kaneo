# Bun, Effect and UI SDK: full Bun migration

Status: merged (#122, #127) · 2026-12-04 · base `0ddf556f` (v3.6.0) · branch `feat/bun-effect-ui-sdk-rerun`

## What changed

| Area | Before | Now |
|---|---|---|
| API runtime | Node 20.20.2, `tsx watch`, esbuild bundle, `node dist/index.js` | Bun 1.4.5: `bun --watch`, `bun build --target=bun`, `bun dist/index.js` |
| HTTP + WebSocket | `@hono/node-server` + `@hono/node-ws` | `Bun.serve` via `createServer()` in `apps/api/src/index.ts`; WebSocket adapter in `apps/api/src/ws/bun-adapter.ts` |
| Error reporting | `@sentry/node` | `@sentry/bun` 10.68.0 |
| Package manager | pnpm 10.32.1 (10.7.0 in two Dockerfiles) | Bun 1.4.5 everywhere, `bun.lock` (text), `workspaces` + `overrides` + `trustedDependencies` in the root `package.json`. `pnpm-workspace.yaml` and `pnpm-lock.yaml` are gone |
| Images | `node:20.20.2-alpine` | `oven/bun:1.4.5-alpine@sha256:da816670…a3b` (manifest list, amd64 + arm64; `Dockerfile.kaneo`, `apps/api/Dockerfile`, `apps/web/Dockerfile` builder stage). The web runtime stays nginx |
| CI | pnpm/action-setup + setup-node (`cache: pnpm`) | `oven-sh/setup-bun` v2.2.0 (SHA-pinned) + setup-node 20.20.2 for Vite, Vitest and `tsc`; `actions/cache` v6.1.0 (SHA-pinned) on `~/.bun/install/cache` keyed on `bun.lock` in all five jobs that install |
| Dependabot | `npm` | `bun` (supports text `bun.lock`) |
| UI SDK | none (`@base-ui/react` + Radix; no `@ui-sdk`) | `@ui-sdk/core` + `@ui-sdk/react` `0.1.0-beta.23`, exact pins. First consumer: `components/ui/collapsible.tsx` (was `@base-ui/react/collapsible`) |
| Effect | none (`waitForDatabase` was a hand-written retry loop) | `effect@4.1.7`, used only in `apps/api/src/database/wait-for-database.ts` (`Effect.retry` + `Schedule.recurs`); the driver's own error is rethrown |

Removed dependencies: `@hono/node-server`, `@hono/node-ws`, `@sentry/node` (direct), `tsx`, API-level `esbuild`, the API-level `esbuild` override. Added: `@sentry/bun`, `@types/bun` (api, web), `typescript` in `packages/email` (it relied on pnpm hoisting), and `@standard-community/standard-json`, `@standard-community/standard-openapi`, `quansync` in `apps/api` (see the production-install decision below). `engines` keeps `node >=20.19.0` next to `bun >=1.4.5`.

## Decisions worth knowing

- **Vitest, Vite and `tsc` still run on Node.** They are test and build tooling. Only the API server and the scripts run on Bun. Forcing them onto Bun's runtime (`bun --bun`) was tried and failed: `zod` imports resolved to `undefined` and `@kaneo/permissions` did not resolve in 32 integration suites.
- **`hono/bun` is loaded only on Bun.** It reads the `Bun` global at import time, so `ws/bun-adapter.ts` imports it lazily behind `typeof Bun`. Under Vitest (Node) the WebSocket routes register and answer 426. The real upgrade path is proven by `apps/api/bun-runtime/server.test.ts`, which runs under `bun test`.
- **`idleTimeout: 255`.** Bun closes idle connections after 10 s by default, which would cut slow AI and MCP responses. 255 s is Bun's maximum.
- **Nested override for `@prisma/config`.** It needs `effect` 3.x, while the API pins 4.1.7. Bun's equivalent of the scoped pnpm override is `overrides["@prisma/config"].effect = "3.22.0"`.
- **Filtered installs need `--filter .`.** `bun install --filter @kaneo/api` alone skips the root package's own dependencies (`dotenv-mono`, `typescript`), so the image build failed with `tsc: not found`.
- **Runtime image copies `dist/` only** from the builder for `packages/email` and `packages/permissions`. Copying the whole package carried symlinks into a store path that does not exist in the `--production` stage; the API died on `Cannot find module 'better-auth/plugins/access'`. The Dockerfiles now import both workspace packages at build time so this fails the build instead of the container.
- **Production stage installs with `--omit=peer`.** Bun installs optional peer dependencies; without the flag `/app/node_modules` was 994 MB (pnpm: 200 MB) and carried `next`, `sharp`, `lightningcss`, `@rollup/*` and `@next/swc-*` binaries for the build host's CPU. With it the tree is 293 MB. Omitting peers drops three packages `hono-openapi` really loads at runtime (`@standard-community/standard-json`, `@standard-community/standard-openapi`, and `quansync`, which `standard-json` imports), so they are direct dependencies of `@kaneo/api`. Found by importing every bare specifier of `dist/index.js` from `apps/api` after the install, not by reading. Left unresolved on purpose: `@types/json-schema` and `openapi-types`, which are type-only. What remains architecture-specific is `@esbuild/linux-<build-arch>` (about 11 MB, pulled by `drizzle-kit`, not used at runtime). The tree is assembled on the build platform, so it carries the build host's esbuild binary: arm64 on the Mac, x64 on a GitHub amd64 runner.
- **UI SDK beta.23** keeps `data-open` on the collapsible, so the new `collapsible.test.tsx` (added in this change) passes; `asChild` stays on the wrapper and maps to the SDK's `render`.

## Evidence

First pass, frozen tree on the Mac (Node 22.23.4, Bun 1.4.5, Postgres 16 private instance, `TZ=UTC`), run by `gate-bun-full.sh` after a clean `bun install` that migrated the pnpm lock. This pass ran on an earlier freeze (`work.patch` sha256 `f80d179a…d633`); the second and third passes below ran on later edits and do not re-run the Vitest suites:

| Gate | Result |
|---|---|
| `bun install --frozen-lockfile` | rc 0 |
| `biome ci .` | rc 0 |
| `design-lint` | rc 0 |
| `bun run build` (whole monorepo, 6 tasks) | rc 0 |
| web typecheck | rc 0 |
| web unit | 283 files, 1710 tests passed |
| API unit with coverage | 120 files, 644 tests passed; floor held (41.82 stmts / 38.33 branches / 31.09 funcs / 42.23 lines) |
| API integration (Postgres 16) | 42 files, 307 tests passed |
| `bun test` runtime check | 3 pass: HTTP through `Bun.serve`, unauthenticated upgrade rejected, authenticated `/api/ws/user` receives a server broadcast |
| Built bundle boots (`bun dist/index.js`) | `/api/health` answers |
| `docker build -f Dockerfile.kaneo` (linux/arm64, Mac) | rc 0, in-build import of both workspace packages passes |
| Image against Postgres 16 | API ready, `/api/health` 200, nginx serves the web app |

Resolved versions in `bun.lock`: `effect` 4.1.7, `@ui-sdk/react` and `@ui-sdk/core` 0.1.0-beta.23, `@sentry/bun` 10.68.0, `hono` 4.12.31, `zod` 4.4.3, no `@hono/node-ws`.

Failures found and fixed on the way (all caught by the gates above, none by code reading): `Bun is not defined` from importing `hono/bun` under Vitest (32 integration suites); a circular `websocket` binding in `createApp`'s return; missing `@types/bun` for the web typecheck, which includes `apps/api/src/index.ts`; `tsc: not found` and `dotenv-mono` missing in the filtered Docker install; the permissions-package symlink problem above.

Second pass (same Mac; `docker` on colima 29.5.2, buildkit 0.30.0; workflow, image, deploy and sweep gates). The rows above the third-pass table ran on freeze `9ce057f1…` + `work.patch` `f80d179a…`. Final working-tree patch excluding this document: sha256 `bf9e91d2…2d58` (1,132,071 bytes, base `0ddf556f`), `bun.lock` sha256 `8163dd3a…536d`. The patch includes files other agents were still editing, so treat the hash as a snapshot, not a seal.

| Gate | Result |
|---|---|
| `actionlint` 1.7.12 (the digest `ci.yml` pins) over `.github/workflows` | rc 0, no findings |
| `zizmor` 1.32.0 (`ghcr.io/zizmorcore/zizmor:1.32.0`, offline audits) | first run: 2 high `cache-poisoning` findings, both in the render job (setup-bun and setup-node cache enabled in a job that builds an image). Fixed with `no-cache: true` / `package-manager-cache: false`. Re-run: `No findings to report (1 ignored, 19 suppressed)`, rc 0. Third pass, with the `actions/cache` steps added: one more `cache-poisoning` finding on the cache step in the render job (it also builds an image); suppressed inline with the same justification as before, then `No findings to report (2 ignored, 19 suppressed)`, rc 0, and `actionlint` rc 0 again |
| `oven-sh/setup-bun` pin `0c5077e5…57d6` | `git ls-remote` lists it as `refs/tags/v2.2.0` (and the floating `v2`); the other action SHAs in `docker.yml`, `release.yml` and `ci.yml` are unchanged from `HEAD` (diff touches only the pnpm to Bun lines) |
| `docker buildx build` `Dockerfile.kaneo`, linux/amd64 (QEMU on the arm64 colima VM) | rc 0, image `linux/amd64`; `bun --version` 1.4.5 runs in it under emulation |
| same, linux/arm64 | rc 0 |
| same, `--platform linux/amd64,linux/arm64` in one invocation | rc 0 |
| `apps/api/Dockerfile` (arm64) | rc 0 |
| `apps/web/Dockerfile` (arm64) | rc 0; runtime is `nginx/1.29.5` |
| `apps/api` image against Postgres 16.16 | `/api/health` 200; Docker `HEALTHCHECK` `healthy` |
| `Dockerfile.kaneo` image against Postgres 16.16 | `/api/health` 200, `/` 200 (nginx), Docker `HEALTHCHECK` `healthy` |
| All builds resolve the base by digest | 21 `resolve docker.io/oven/bun:1.4.5-alpine@sha256:da816670…` lines in the build logs |
| `shellcheck` 0.12.0 and `bash -n` on `deploy/entelechia/deploy-main.sh` | rc 0, no findings |
| `point_units_at` against a stubbed `$HOME` (no real systemd) | a stale `zz-compiled-api.conf` is moved to `$STATE/retired-*`; `ai.conf` is untouched; the owned drop-in carries `WorkingDirectory` + a reset `ExecStart=` + the Bun command for a tree with `bun.lock`, and the Node command for a tree without it |
| `bun install --frozen-lockfile` from clean `node_modules` | rc 0, `bun.lock` byte-identical |
| plain `bun install` afterwards | rc 0, `bun.lock` byte-identical (first-pass sha256 `d4cf4c49…05b5`; the lock changed by 3 added lines in the third pass, see below) |
| `bun run build` after that | 6 successful, 6 total |
| `vite preview` started as `bun run --cwd apps/web preview` | `/` 200 on port 35173 |
| `deploy-main.sh` backup snippet imports (`dotenv-mono`, `apps/api/node_modules/pg`) under Node | both resolve |

Third pass (reviewer findings; same Mac; colima disk had to be freed first, see Not verified):

| Gate | Result |
|---|---|
| `.husky/pre-commit` | line 1 was `bun exec biome ci .`: `bun exec` runs only its first argument, here `bun: command not found: biome`, so the hook did not lint. Now `bun run biome ci .` |
| hooks in a scratch git repo, husky v9 wiring (`core.hooksPath=.husky/_`) | commit with a lint error staged: rc 1, biome reports `src/zz-bad.js:2:15`. `bunx commitlint --edit` with `bad message without type`: rc 1 `subject may not be empty [subject-empty]`; with `feat: add ok`: rc 0; the same two through a real `git commit` and the repo's `.husky/commit-msg`: rc 1 and rc 0 |
| `bun install --production` (no flag) | `/app/node_modules` 994 MB; includes `next` 153 MB, `@next/swc-*` 128 MB, `sharp`, `lightningcss`, `@rollup/*` for the build host's CPU |
| `bun install --production --omit=peer` | 295 MB; `bun dist/index.js` died on `Cannot find package 'quansync'` (`hono-openapi` → `@standard-community/standard-json`). Fixed by declaring `@standard-community/standard-json`, `@standard-community/standard-openapi` and `quansync` in `apps/api`; the lock gained 3 lines (frozen install rc 0) |
| import of every bare specifier of `dist/index.js` after that install | 45 specifiers; the only failures are workspace names run from outside the workspace and two string false positives; no real package is missing |
| `apps/api/Dockerfile` linux/arm64 | build rc 0; image 98 MB; `node_modules` 293,300 KB; Postgres 16.16 boot: `/api/health` 200, `/api/openapi` 200 |
| `apps/api/Dockerfile` linux/amd64 | build rc 0; image 97 MB; same `node_modules`; boot under QEMU: Bun aborts (`panic(main thread): abort() called`), not boot-tested |
| `Dockerfile.kaneo` linux/arm64 | build rc 0; image 103 MB; boot: `/api/health` 200, `/api/openapi` 200, `/` 200 |
| `Dockerfile.kaneo` linux/amd64 | build rc 0; image 102 MB; boot under QEMU: same Bun abort, not boot-tested |
| arch binaries left in the tree | `@esbuild/linux-arm64` only (11 MB, from `drizzle-kit`, not used at runtime). Same in the amd64 image because `node_modules` is assembled on the build platform, here an arm64 VM; on a GitHub amd64 runner it would be `linux-x64` |

Image sizes before (`--omit=peer` absent): 288 MB in the reviewer's measurement for the unified image; now 103 MB (arm64) and 102 MB (amd64). `/app/node_modules` 994 MB to 293 MB.

Two defects found by these gates and fixed in the Dockerfiles:

- **Bun aborts under QEMU.** The build-time layout check ran `bun -e` in the *target-platform* runtime stage; for amd64 on an arm64 builder that is emulated, and Bun 1.4.5 dies there (`qemu: uncaught target signal 6`, exit 134, `panic(main thread): abort() called`). The check moved to the build-platform stage that assembles `node_modules` (`api-runtime` in `Dockerfile.kaneo`, `prod-deps` in `apps/api/Dockerfile`), which is where the tree is produced and is identical for both architectures. The runtime stage now only copies the checked tree. Real amd64 hardware (the GitHub runner) was not used, so the emulated run proves layout and `bun --version`, not throughput.
- **Unpinned base.** All three Dockerfiles used a bare tag; they now pin the manifest-list digest with the tag kept in a comment.

Leftover sweep (excluding `node_modules`, `.git`, `CHANGELOG.md`, `plans/`, `.wayfinder/`): no live `pnpm`, `corepack`, `tsx` runner, `setup-node`-only assumption, `node dist`, `@hono/node` or `@sentry/node` reference remains in files this change owns, apart from the intentional Node rollback branch in `deploy-main.sh`. Found and left, outside this change's scope: `packages/mcp` (`"start": "node dist/index.js"`, README and `apps/docs/core/integrations/mcp.mdx` `pnpm` commands; the package is a published npm CLI with a `#!/usr/bin/env node` shebang), `tests/api-integration/README.md`, `docs/agents-pipeline.md`, `docs/plans/2026-08-25-*.md` (`pnpm` command text), the tracked `apps/site/tsconfig.tsbuildinfo` (paths into `node_modules/.pnpm`), and `compose.local.yml` (`node:20-alpine` runs `npm install -g mintlify`, an npm tool, not Kaneo code). `@hono/node-server` stays in the root `overrides` and in `bun.lock` because `@modelcontextprotocol/sdk` and `@prisma/dev` depend on it.

Lockfile note: `bun install` with `bun.lock` deleted resolves fresh and produces a different file (about 1,240 `name@version` pairs differ, because ranges re-resolve to newer releases). That is how a lockfile behaves, not drift: with the committed lock, frozen and plain installs both leave it unchanged.

## Not verified, and what it blocks

- **The deploy host itself is unchanged.** Read-only `ssh talos` confirmed the state this fixes: `kaneo-dev-api.service.d/` holds `ai.conf`, `entelechia-worktree.conf`, `otel.conf` and `zz-compiled-api.conf`, and the last sets `ExecStart=` to `node --enable-source-maps apps/api/dist/index.js`; `kaneo-dev-web` runs `corepack pnpm --filter @kaneo/web preview` (base unit) with its own `entelechia-worktree.conf`; `~/.bun/bin/bun` is 1.4.5. In the repo, `deploy/entelechia/deploy-main.sh` now owns `ExecStart` as well as `WorkingDirectory`: `point_units_at` retires any foreign drop-in that sets either, and writes `ExecStart=` plus the Bun command into `entelechia-worktree.conf` for a tree with `bun.lock` (the Node command for an older tree, so a rollback target still starts). The drift check also compares `ExecStart`. Nothing was edited or restarted on talos. Installing the new script there (`install -Dm755 ... ~/.local/bin/kaneo-deploy-main`) is what activates it; until then the stale Node drop-in shadows a Bun `dist`. The first deploy after install runs the new `point_units_at` against real systemd, which no test here exercised (the check used a stubbed `$HOME`).
- **`otel.conf` on talos still preloads a Node auto-instrumentation module through `NODE_OPTIONS=--import=...`.** Bun ignores `NODE_OPTIONS`, so the API loses those traces once it runs on Bun. Not changed, outside the repo; decide whether `@sentry/bun` or a Bun-side OTEL setup replaces it.
- **No amd64 image has booted.** Both amd64 images build, but Bun 1.4.5 aborts at startup under QEMU on the arm64 colima VM (`panic(main thread): abort() called`; retried with `BUN_JSC_useJIT=0` in an earlier run, same abort), so the amd64 boot and health smoke needs real amd64 hardware (a GitHub runner, talos or fxk3s-01, both x86_64). The arm64 images of both Dockerfiles boot and answer. `docker.yml` has not run on GitHub.
- **`tests/ui-render` not run** against the Bun image, so no screenshots. The smoke test shows the API healthy and the web shell served, not that every page renders. The collapsible chevron on the integrations card is likewise unchecked visually.
- **Sentry not exercised.** `@sentry/bun` initialises only with `SENTRY_DSN`; the gates ran without one.
- **GitHub Actions not run.** `actionlint` and `zizmor` pass on the workflow edits; the workflows have not executed on GitHub.
- **Build host disk.** The Mac's colima VM disk was 100% full (406 orphaned anonymous Docker volumes, 20.46 GB, 0 containers); with the owner's approval they were pruned (`docker volume prune`) and the unused build cache dropped, leaving 18 GB free before the third-pass builds.
- **Hook coverage: `.husky/pre-commit` also runs `bun run test` and `bun run build`**, which the scratch-repo check did not exercise; only the lint line and the commit-msg hook were run for real.
- Nothing committed, pushed or opened as a PR.

## Rollback

The migration is one coherent diff; reverting it restores pnpm, Node and the old lock. The database is untouched: no schema change, and migrations are the same files run by the same drizzle migrator.

## Remaining work

Tracked in the migration map at `/home/rpw/work/kfl411-migration/MAP.md` (lane table, base `0e78b073`):

- A: UI SDK primitives — progress, switch, separator
- B: API shutdown + Maple (one PR)
- C: Ops — talos deploy-main install, OTEL under Bun, amd64 boot smoke, Sentry check (research + runbook; no deploy)
- D: Leftover cleanup — this PR
- E: UI SDK inventory: remaining base-ui wrappers with @ui-sdk parts, risk-ranked wave plan (no code)
- F: Landing-site collapsible swap + before/after shots (after A/E; needs owner visual sign-off)
- G: UI SDK waves from E's plan
