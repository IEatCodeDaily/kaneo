# AGENTS.md — Stellarc operating contract

Canonical contract for every AI agent (Claude Code, Codex, Cursor, Hermes) working
this repo. CLAUDE.md defers to this file. Read it before touching code.

This is a fork of Kaneo (IEatCodeDaily/kaneo), developed to become a prototype subsystem
of Stellarc. It is marked for deprecation and stays in use until it is merged into
Stellarc. The separate `NevrLabs/stellarc` repo is that platform, not this code.

**Naming:** write "Stellarc" in docs and in anything people read. Technical names stay
`kaneo` (`KANEO_*`, `@kaneo/*`, `X-Kaneo-*`, `kaneo_tables`, `kaneo-mcp`, image, chart,
URLs): running installs and integrations depend on them. "Kaneo" means upstream.

**Feature freeze (owner, 2026-12-31, KFL-451).** This repo takes only bug fixes, security
fixes and what the move to Stellarc needs. No new features, redesigns or refactors: they go to
`NevrLabs/stellarc`. An open KFL feature card is not permission. If asked for a feature here,
say it is frozen and ask; build it only when the owner confirms that one change.

`main` is the only long-lived branch.
Upstream is `usekaneo/kaneo`; we cherry-pick, we don't blind-merge.

---

## 1. The loop (every ticket)

KFL ticket → branch → **RED** → **GREEN** → refactor → gates → self-review → ship.

1. **Ticket first.** Work from a KFL board card (kaneo.entelechia.cloud). No card = no work.
   Read its description and comments before writing anything.
2. **Branch.** `<type>/<short-slug>` (`feat/`, `fix/`, `chore/`, …) off `origin/main`.
3. **RED — write the failing test first.** For every behaviour change, write the test
   before the implementation. Run it. **Paste the failing output** into the work log.
   A change with no test that first failed is not done.
4. **GREEN — minimum code to pass.** Only enough to make the test green. No new
   abstraction, config, or interface that the test doesn't force.
5. **Refactor.** Tests stay green. Separate step — never mixed with GREEN.
6. **Gates** (§3) must pass locally before commit.
7. **Self-review** (§4), then open a PR to `main` (§5).

## 2. TDD discipline (non-negotiable)

- **Red/green TDD.** Test first, confirm it fails, then implement. This is the single
  rule that matters most — agents default to writing tests that pass by construction
  (they verify what the code does, not what it should). Invert that.
- **Negative control.** Prove the test can fail: it must go red without your change.
  A test that's green before you write the code proves nothing. See the
  `negative-control-testing` skill.
- **Minimality check (Ponytail).** New code not exercised by a test is suspect —
  justify it or delete it. No interface with one implementation, no config for a value
  that never changes, no "for later" scaffolding. Coverage flags unexercised lines;
  treat each as "justify or delete."
- **Test the shipped artifact**, not a lookalike. Assert against real behaviour
  (see `assert-the-shipped-artifact`, `self-verification-discipline`).
- Money/security/permission paths always get a test — never skipped for "trivial."

## 3. Gates (must be green before commit)

```
bun run test           # vitest unit — RED/GREEN suite
bun run biome ci .  # lint + format, zero warnings
bun run build          # type + build across the monorepo
```
API changes also: `bun run --filter @kaneo/api test:integration` (needs a Postgres).
Pre-commit runs biome + affected tests + build; do not `--no-verify` past a real failure.
CI additionally enforces a **coverage floor** — a PR may not drop coverage below the
threshold in `vitest.config.ts`. Raise the floor when you raise coverage; never lower it.

## 4. Self-review before shipping

- Re-read the diff. Does every new line earn its place? (Ponytail ladder.)
- Did the test actually fail first? (Negative control.)
- i18n: a new UI string needs the key in BOTH `en-US.json` and `schema.json`.
- DB: schema change → new migration in `apps/api/drizzle/`, NULLable where existing
  rows have no value, no destructive default.
- Reuse before adding: a helper/pattern a few files over beats a new one.
- Load `requesting-code-review` for anything non-trivial.

## 5. Shipping: PR to main is the whole job

```
feature branch ──PR──▶ main ──auto──▶ internal copy on talos
                         ├──image + pin──▶ kaneo.entelechia.cloud   (public preview)
                         └──manual Release workflow──▶ vYYYY.MMDD.HHmm image ──▶ task.noovoleum.site
```

1. **PR to `main`.** Push your branch, `gh pr create -R IEatCodeDaily/kaneo --base main`.
   Commits carry an `Authored-by: <Agent> (AI Assistant)` trailer. Main is PR-only:
   no direct pushes; required checks are the CI jobs `lint` (biome, design lint,
   actionlint, zizmor), `unit` (full build + API coverage + package suites),
   `web-checks` (web typecheck + web suite), `integration` and `render` (builds the
   kaneo image and screenshots seeded pages, artifact `ui-shots`); the branch must be
   up to date. Merge with squash.
2. **Merging does not update kaneo.entelechia.cloud.** Talos checks main CI every
   five minutes, requests a build from fxbuilder, then verifies the artifact,
   backs up the DB, cuts over and
   health-checks (auto-rollback). That is an internal copy on the same database;
   its result is the `entelechia` commit status. Mechanism: `deploy/entelechia/`.
   The public site runs a pinned image. To update it, from main with green CI:
   `gh workflow run docker.yml --ref main -f version=<package.json version>-<N> -f latest=false`,
   then change the `# RELEASE` line of `compose/apps-web/kaneo/compose.yaml` in
   `IEatCodeDaily/infra-scripts` by PR. Check the public page, and read its log
   with `docker logs kaneo-kaneo-1` on `apps-web`; the talos log is not the live one.
   **Never deploy a branch or a worktree by hand.** To preview unmerged work, use
   the CI `render` job's screenshots (`gh workflow run ci.yml --ref <branch>` for a
   branch without a PR).
3. **Stable release = manual.** The owner runs Actions → **Release** on `main`. It
   refuses a commit whose CI did not pass, stamps `YYYY.MMDD.HHmm` (WIB), pushes
   `ghcr.io/ieatcodedaily/kaneo:<version>` (+ `latest`), tags `v<version>` and
   publishes a GitHub Release. The app footer shows that version.
4. **Production** pins the release tag in `noovoleum/infra-deploy-ucollect-internal-prod`
   → `stacks/kaneo/compose.yml` (PR there). Komodo redeploys. Only on the owner's go.

## 6. UI changes

Load `.agents/skills/kaneo-ui/SKILL.md` before touching anything under
`apps/web/src/components` or `routes`. The primitives in `components/ui/` own
inset, bar heights and radii; dialogs, sheets and confirmations take `size` and
`inset`, never `className`. CI enforces it three ways: the web typecheck,
`bun scripts/design-lint.mjs` (its baseline only shrinks), and the geometry
asserts in `tests/ui-render/render.mjs`. A review finding a machine could have
caught becomes a rule in the same PR. Rationale: `docs/ui-design-language.md`.

## 7. Upstream

Cherry-pick individual commits (`git cherry-pick -x <sha>`), never merge the branch —
the fork has diverged >1200 files. Security fixes first. Track picks as KFL cards.

## Referenced skills (load when relevant)

`test-driven-development`, `negative-control-testing`, `self-verification-discipline`,
`assert-the-shipped-artifact`, `requesting-code-review`, `code-review`, `writing-plans`,
`kaneo-development`, `komodo-compose-stack-deploys`, `kaneo-ui` (repo-local).
