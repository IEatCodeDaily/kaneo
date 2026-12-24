# Effect conventions (KFL-429)

The contract every later wave (E1–E6) follows when migrating code to Effect.
Written in E0; the `database/` + `utils/` files in this PR are the working
reference implementation of everything below.

Effect version: **4.2.1** (pinned). Effect 4 renamed `Context.Tag` →
`Context.Service` / `Context.Reference`; this doc uses the Effect 4 names.

## What Effect owns / what stays framework

- **Effect owns**: services and business logic, the error model, data-access
  flow, scheduling/jobs, config values with failure modes, and the test style.
- **Stays framework**: the plain fetch dispatcher (`app-fetch.ts`, serving
  the Effect HttpApi group faces and the edge handlers), Drizzle
  (SQL — wrapped in Effect, see `database/service.ts`), Better Auth + its
  plugins tree, Sentry, the Bun runtime. The Hono app the groups were
  migrated out of was deleted in D1 (KFL-438).
- **Streaming carve-out (F1 review round)**: the notification shape route
  (`notification/controllers/get-shape.ts`) is a long-poll Electric wire —
  a held request whose control flow (reset-vs-ok) is a discriminated result,
  not a typed error channel, and `runRoute` does not wrap it. Its reads go
  through the Effect-migrated `getNotificationsEffect`; this boundary is
  sanctioned the same way the tx-scoped carve-outs are (census still 238/67).

Every migration is behavior-preserving: same routes, same valibot schemas,
same OpenAPI output, same responses.

## Error model

1. One `Data.TaggedError` per domain error, co-located with the module that
   raises it (e.g. `DatabaseError` in `database/service.ts`).

   ```ts
   import { Data } from "effect";

   export class DatabaseError extends Data.TaggedError("DatabaseError")<{
     readonly cause: unknown;
   }> {
     static status = 500;
   }
   ```

2. `static status` carries the HTTP status the Hono bridge maps to
   (see `effect/route.ts`). Add it to every error that can reach a route.
3. **No naked `throw`, no `new Error(...)` in migrated code.** Raise with
   `return yield* new MyError({...})` inside `Effect.gen`, or
   `Effect.fail(new MyError({...}))`.
4. Unwrapping at a Promise boundary is the one sanctioned way an Effect error
   escapes into non-Effect code: `Effect.runPromise` / `Effect.runSync` /
   `Effect.runPromiseExit` + `Cause.squash`. The thrown value is always the
   tagged error — never a bare `Error`.
5. `Schema.TaggedError` is deliberately NOT used: this repo validates with
   valibot; Effect Schema would be a second validation stack. `Data.TaggedError`
   gives the same `_tag` / `Effect.catchTag` behavior with no schema.
6. Pure decision code that reports failure without IO may return
   `Result<T, E>` instead (see `identityFromTeamsClaims` in
   `utils/teams-sso.ts`).

## Services

Two forms, by need:

### `Context.Reference` — swappable infrastructure with a production default

Used when plain call sites must keep working without a runtime (E0's
signature-compatible utils). Production code runs bare
(`Effect.runPromise(program)` — the default kicks in); tests override with
`Effect.provideService` or a Layer.

```ts
export const Database = Context.Reference<DatabaseShape>(
  "kaneo/database/Database",
  { defaultValue: () => liveDatabase },
);
```

The string key is global runtime identity: `"kaneo/<module>/<Name>"`, unique.

### `Context.Service` class + static layer — composed services (E1+)

When a service needs its own construction (config, connections, finalizers):

```ts
export class TaskService extends Context.Service<TaskService, TaskShape>()(
  "kaneo/task/TaskService",
) {
  static readonly layer = Layer.effect(TaskService, Effect.gen(function* () {
    // build dependencies, return TaskService.of({...})
  }));
}
```

Compose with `Layer.provide` / `Layer.provideMerge`; one `ManagedRuntime` per
process (see `maple-metrics.ts` for the existing pattern, and the
`Layer.makeMemoMapUnsafe()` shared memo map if a second runtime ever appears).

### Config

Values with failure modes (missing/invalid must fail loudly) read via
`Config` (`Config.string`, `Config.option`, `Config.withDefault`, …) inside a
Layer. Plain boolean feature flags (`process.env.X === "true"`) stay plain
env reads — no Effect-for-nothing (see `get-settings.ts`).

## Database access

Drizzle stays; it is wrapped, not replaced (`database/service.ts`):

- The service seam is `query<T>(run: (db: DatabaseInstance) => Promise<T>)`:
  hand the drizzle instance a callback, get `Effect<T, DatabaseError>`.
  Wrapping at the IO boundary keeps query-builder ergonomics and gives one
  error-mapping seam.
- `DatabaseLive` — production Layer. `databaseLayerMock(client)` — test Layer
  around a fake/in-memory client. Tests swap with
  `Effect.provide(Layer.succeed(Database, ...))` or
  `Effect.provideService(Database, mock)`.
- The legacy face stays until its consumers migrate: `database/index.ts`'s
  `db` proxy / `getDatabase()` remain exported for unmigrated modules; both
  faces share the same singleton pool. E1+ routes consumers onto the service
  and shrinks the proxy's reach.

## Hono bridge

Handlers stay Hono-shaped; the program runs via `runRoute`
(`effect/route.ts`), which maps typed errors to `HTTPException` using each
error class's `static status` (unknown tags → 500):

```ts
import { runRoute } from "../effect/route";
import { TaskNotFoundError } from "./errors";

app.get("/tasks/:id", (c) =>
  runRoute(
    Effect.gen(function* () {
      const tasks = yield* TaskService;
      const task = yield* tasks.getById(c.req.param("id"));
      if (task === null) return yield* new TaskNotFoundError({ id: c.req.param("id") });
      return c.json(task); // Hono context is fine inside the program
    }),
  ),
);
```

`runRoute` rejects with an `HTTPException`, so Hono's error handling works
unchanged. Middleware that must run regardless of Effect (`authenticate`,
permission guards) stays plain Hono middleware until its consumers migrate.

## Testing

Plain vitest (the repo's runner is vitest 4; `@effect/vitest` peers on
vitest 5, so E0 ships the same shape as a local helper instead of the
package — revisit if the repo upgrades vitest):

- `itEffect(name, program)` — `it.effect`-style: runs the program, fails the
  test with the squashed cause on any failure (`effect/test.ts`).
- `expectEffectFailure(program, tag)` — asserts the program fails with the
  named `_tag` and returns the error.
- `fakeDb({ select, rows })` — minimal drizzle-shaped in-memory client
  (select/from/where/limit/execute/insert/values chains) for unit tests.
- `databaseLayerMock(client)` — the db-swap Layer for the Database service.
- Unit tests mock at the Database seam; the real-Postgres integration suite
  (`vitest.integration.config.ts`) stays the place for true SQL behavior.
- Two test homes, both collected by `vitest.config.ts`: the root
  `tests/api/…` suites that already exist (cross-cutting/boundary contracts)
   stay where they are; new module suites live next to the code
   (`apps/api/src/<module>/*.test.ts`). When both homes cover one unit, the
   root suite pins the Promise boundary and the colocated suite pins the
   Effect core — different exports, no duplication of the same assertion.
- RED first: the test commit precedes the implementation commit and its
  failing output is the negative control (repo AGENTS §2).

## Naming and structure

- Module layout (match what exists today): `index.ts` (Hono routes),
  `controllers/` (request-shaped operations), `services/` (business logic).
  New Effect code follows the same split; Effect service files sit inside
  their module (`database/service.ts`), not in a global folder.
- Cross-cutting Effect helpers live in `src/effect/`: `route.ts` (bridge),
  `test.ts` (test utilities), this README.
- Errors co-locate with their module; cross-module reuse goes through
  imports, never a global errors barrel.
- Effect functions use `Effect.fn("Module.function")` (tracing) or
  `Effect.fnUntraced` (hot paths, no span).
- Files: kebab-case, one concern per file, exports kept minimal.

## Migration rules per file

1. Signature compatibility first: utils are leaf dependencies of every
   module. Keep every export's signature unless the migration REQUIRES a
   change (then list every touched consumer in the PR body). Non-breaking
   extensions (optional trailing params) are fine.
2. The standard shape for a migrated leaf util is **core Effect + boundary
   wrapper**: export the Effect-returning core (`verifyApiKeyEffect`) for
   tests and future Effect callers, and keep the old async export as a thin
   `Effect.runPromise(core(...))` boundary. The Promise boundary rejects with
   the tagged error. Unmigrated Hono routes do not try/catch — Hono
   dispatches rejections to `app.onError`, which maps any tagged error with a
   numeric `static status` through `toHttpException` (`src/on-error.ts`), so
   the pre-migration HTTP status survives the boundary. Consumers that DID
   try/catch keep working: tagged errors are `Error` subclasses.
3. No-Effect-for-nothing: pure re-exports, types, string transforms, env flag
   reads, and schema definitions stay untouched and are listed as such in the
   PR's per-file table.
4. After migrating a file, `grep -n "throw " <file>` must return nothing
   (boundary unwrapping excepted) and `biome ci` must pass.
5. Tests first, and the shipped artifact is what's tested: mock at the
   Database seam, never mock what you could run against the real integration
   suite.
6. Credential-bearing strings (connection strings, tokens) must keep their
   real values in code — masked placeholders only in log output. The read
   views used while editing may redact them; port from `patch`/`git show`
   ground truth, never from a redacted display.

## Patterns as practiced (E1 — binding for later waves)

These are the patterns E1 actually used across task/board/column/label/
task-relation/comment; they amend the rules above where the two could
diverge.

1. **fakeDb (effect/test.ts) is extended additively**: `selectQueue`,
   `returningRows`, `query` (findFirst/findMany), `transaction`, chainable
   `orderBy`, the query-builder `.execute()` vs raw `db.execute().rows` dual
   face, and insert onConflict builders. The E0 pins are preserved (e.g.
   `values()` stays thenable resolving `{}`). Extend, never reshape.
2. **Awaited side-promises** (publishEvent, notifications, resource-access)
   run as `Effect.promise(() => Promise.resolve(fn(...)))`. The
   `Promise.resolve` wrap keeps `await`-on-`undefined` semantics for mocks
   and fire-and-forget paths.
3. **Typed errors must never throw through a drizzle transaction callback** —
   a throw aborts the tx and resurfaces as a `DatabaseError`, corrupting the
   error surface. Use the **result-flag pattern** inside tx: return a flag
   from the tx callback and raise the tagged error after, outside the tx.
   Reference implementations: update-task-title, update-label, create-task,
   move-task.
4. **Sanctioned sync throws: pure validators** (`assertValidPriority`,
   `parseMilestoneName`, and any other pure input validator) — their
   `HTTPException` passes through the runRoute bridge byte-identically
   (`toHttpException` passthrough). Effect programs consume the `*Effect`
   twin (`assertValidPriorityEffect`, `parseMilestoneNameEffect`) instead of
   calling the sync validator and losing the typed channel.
   E4-fix amendment — generator-body guards: a `throw` inside an `Effect.fn`
   generator body (outside a tx carve-out) dies as a defect, not a typed
   failure. Convert those to `return yield* Effect.fail(httpError())` — same
   client face, typed channel; data-table `views.ts` `listViewsEffect` is the
   reference. Sanctioned throws remain: pure validators, tx-guard carve-outs,
   and the declared `throw result.error` rethrows after a carve-out.
5. **Effect 4 rename in practice**: `Effect.catchAll` → `Effect.catch`
   (see import-tasks per-row isolation).
6. **fakeDb parallel-select ceiling**: a single `pendingRows` slot is
   last-write-wins — parallel (`Promise.all` / `Effect.all`) selects read the
   LAST queued rows. Colocate tests so rows are queued accordingly; do not
   "fix" the fake in a wave PR without coordinating (E2 amends this with
   per-call builders + `selectDistinctOn`).
7. **Error classes are per domain concept, imported across modules when the
   failure belongs to another domain** (e.g. a missing label in a task bulk
   update raises the label module's `LabelNotFoundError`, not a task error
   wearing a label's message).
8. **Failure-as-data in 4.1.7 is `Effect.result` + `Result.isSuccess` /
   `Result.isFailure`** (`Effect.either` / `Either` do not exist in v4).
   Convert a raw rejection into the typed channel with
   `Effect.tryPromise({ try, catch: (cause) => new OpError({ cause }) })`,
   branch on the Result, and rethrow the captured failure with
   `return yield* result.failure` to preserve it. Best-effort fallbacks
   degrade through the same shape: `Result.isFailure` → `console.warn` +
   mirror/fallback return (repo `get-repo-issue` enrichment). Pattern 8 is
   for branching fallbacks only — a capture→rethrow with no branch in
   between is ceremony; use a plain `yield*` (media-upload).
9. **`Effect.all` is sequential by default in 4.1.7** (`resolveConcurrency`
   defaults to 1). Where the pre-migration code fanned out with
   `Promise.all`, pass `{ concurrency: "unbounded" }`; a bare `Effect.all`
   silently serializes independent requests (issue-detail enrichment,
   sub-issue parent/child lookups, initiative projection/detail/digest
   fan-outs). Check the PRE-migration source for concurrency at every
   fan-out — a sequential-looking migration is a behavior change.

## The `plugins/` boundary (E6 audit — binding)

`apps/api/src/plugins/` is the **integration-plugin framework** (github,
gitea, slack, discord, telegram, generic-webhook) — not Better Auth
configuration (that lives entirely in `src/auth.ts`). The E6 audit
classified all 81 files — **24 pure framework config (a), 57 boundary
glue with documented carve-outs (c), 0 worth migrating (b)** — and
migrated **nothing**: the subsystem is
fire-and-forget end to end, so Effect's typed error channel has no
consumer on this path.

The swallow chain, by design (verified E6):

1. the event bus (`events/index.ts` `subscribeToEvent`) wraps every
   subscriber in try/catch — a throwing handler never propagates;
2. `plugins/registry.ts` broadcasts fan out per-plugin with per-plugin
   try/catch — one failing Slack webhook must not fail the task creation
   that triggered it;
3. webhook ingress (`handleGitHubWebhook`, `handleGiteaWebhookRequest`)
   already returns `{ success, error }` result objects, and config
   validators return `{ valid, errors }` — failure-as-data at the seam.

Rules for later waves:

- **Do not migrate `plugins/` piecemeal.** Its Promise faces are the
  sanctioned seam consumed by migrated Effect code (repo services consume
  `getInstallationOctokit`, task's Promise twins are consumed in the
  reverse direction) and by the `*-integration` controller modules. An
  internal-Effect-with-Promise-wrapper rewrite is no-Effect-for-nothing.
- **Sanctioned carve-outs inside `plugins/`** (naked throws that stay —
  exactly 35 sites: `grep -rn 'throw new' apps/api/src/plugins
  --include='*.ts' | grep -v '\.test\.' | wc -l`):
  client/config guards (`assertPublicWebhookDestination`,
  `normalizeGiteaBaseUrl`, the per-provider HTTP clients — their throws
  feed result-faced validators or the broadcast swallow),
  `getInstallationOctokit`/`getInstallationIdForRepo`,
  `createExternalLink`'s empty-returning guard, and the boot-time
  `registerPlugin` duplicate guard.
- If `plugins/` ever migrates, migrate registry + handlers + their event
  consumers as one unit and preserve the swallow semantics byte-for-byte;
  the broadcast's console.error-on-failure is a behavior contract, not
  noise to clean up.

## The naked-throw census (final sweep — binding)

End of program (KFL-429 final sweep, post E0–E5 merge). The census
`grep -rn 'throw new' apps/api/src --include='*.ts' | grep -v '\.test\.'`
measures **253 sites in 78 files**, and every one of them is sanctioned in
the table below — there is **no unclassified naked throw** in the API tree.
This table consolidates and supersedes the per-wave declaration lists
(E0–E6 PR bodies and state briefs): a future diff that adds a `throw new`
outside these classes (or removes one without migrating its group per
conventions) is a review blocker. Groups lose their throws only by
migrating the whole group (core + typed channel with real consumers),
never piecemeal.

Sweep method: the census was re-measured on merged main (per the E6
brief's instruction to re-measure after E3+E4+E5, not diff the base list);
the E6 §2 straggler list was resolved site-by-site — task's bulk-op
defensive guards and asset-upload routes sanctioned over the declared-plain
storage boundary, task-relation/project/repo inline guards sanctioned as
the Hono contract layer, pure validators pattern-4-confirmed (each already
has its Effect twin), `sync-gitea-repo.ts` verified as the error channel of
`syncOnceEffect`'s `Effect.tryPromise`, and `maple.ts` receipt guards
verified as fire-and-forget telemetry (`trackTaskCreated` invoked
directly by `publishEvent` under `void`, contained by its own
catch-warn).

| File(s) | Sites | Class | Authority |
|---|---|---|---|
| `plugins/discord/client.ts`, `plugins/generic-webhook/client.ts`, `plugins/generic-webhook/config.ts`, `plugins/gitea/config.ts`, `plugins/gitea/utils/gitea-api.ts`, `plugins/github/services/link-manager.ts`, `plugins/github/utils/github-app.ts`, `plugins/registry.ts`, `plugins/slack/client.ts`, `plugins/telegram/client.ts` | 35 | integration-plugin boundary — fire-and-forget, swallow chain verified | E6 audit (README section above) |
| `auth.ts`, `utils/authenticate-api-request.ts`, `utils/organization-access-middleware.ts`, `utils/require-organization-permission.ts`, `utils/teams-sso.ts`, `utils/teams-unfurl.ts`, `utils/validate-organization-access.ts` | 42 | Better Auth request glue + permission guard middleware (+3 for the KFL-438 task-relation promotion: the sourceTask/taskRelation lookup cases throw the tagged 404 faces the former inline resolvers threw) | E3 carve-outs (README 'Migrated modules stay honest') + F2-final wave A3 |
| `effect/test.ts` | 1 | test fake guard (unmocked-seam assertion) | E1 |
| `repo/require-repos-enabled.ts` | 1 | Hono guard middleware | self-declared README carve-out (E2) |
| `data-table/controllers.ts`, `data-table/csv.ts`, `data-table/fields.ts`, `data-table/index.ts`, `data-table/link-controllers.ts`, `data-table/migrate-links.ts`, `data-table/relations.ts`, `data-table/require-tables-enabled.ts`, `data-table/row-query.ts`, `data-table/store.ts`, `data-table/views.ts` | 41 | no-Effect-for-nothing: tx-scoped orchestration (typed errors must not throw through drizzle tx), rollback-control-flow SQL engines, pure validators, CsvResult pattern-8 marker (captured by importCsv core's Effect.try), feature-flag guard middleware | E4 PR #151 module table + tx carve-out rule |
| `mcp/controllers/oauth-consent.ts`, `mcp/index.ts`, `mcp/tools.ts` | 11 | framework carve-outs: MCP SDK callback shape (errors structured as CallToolResult), transport handler, consent OAuth faces | E4 PR #151 module table |
| `redis/index.ts` | 6 | no-Effect-for-nothing (client plumbing) | E4 PR #151 declared list |
| `ws/index.ts` | 2 | no-Effect-for-nothing (WebSocket upgrade framework) | E4 PR #151 declared list (all 7 ws files) |
| `storage/s3.ts` | 6 | no-Effect-for-nothing (S3 client plumbing; upload/input guards) | E4 PR #151 declared list |
| `ai/index.ts`, `ai/secrets.ts` | 4 | provider JSON-parse guards keeping the pre-migration 500 face (raw-cause passthrough, declared) + env-key config guard | E4 PR #151 flagged deltas + env-flag rule |
| `agent/index.ts` | 3 | `validatePermissions` sanctioned sync throw (pure input validation) | E4 PR #151 module table |
| `notification-preferences/secrets.ts` | 3 | env-key config guards (500) | E4 module (same class as ai/secrets) |
| `notification-preferences/delivery.ts` | 3 | delivery dispatch errors feed the notification fan-out; `deliverNotification` is a plain Promise face consumed by migrated `notification/controllers/create-notification.ts` (sanctioned seam) | E4 consumer map + seam rule |
| `user/avatar.ts` | 5 | pure validator (`decodeAvatarUpload`) — pattern-4 sync throw | conventions rule 4 |
| `user/controllers/delete-account-data.ts` | 2 | declared boundary faces: `RefusedDeletion` guard + `APIError CONFLICT` contract preserved | E3 PR #148 |
| `organization/index.ts` | 2 | instance-admin route guard + declared null→404 face over `saveOrganizationAvatarEffect` (the ticket-identity control-flow throw moved out with the A5 promotion) | E3 PR #148 + seam rule |
| `organization/controllers/resolve-accessible-ticket-identity.ts` | 1 | Effect.try-captured control-flow throw (adjacent catch maps to `IdentityNotFoundError`), promoted out of the hono face by the A5 ticket-identity promotion | F2-final wave A5 + seam rule |
| `organization-github/index.ts`, `organization-github/install-callback.ts` | 8 | install-callback state/HMAC/session/redirect glue + not-configured 503 guard | E3 PR #148 carve-out |
| `oidc-team-sync/index.ts` | 2 | guard middleware stays plain Hono | E3 PR #148 module table |
| `admin/index.ts` | 1 | `isInstanceAdmin` middleware stays plain Hono | E3 PR #148 module table |
| `github-delegation/index.ts` | 5 | declared verbatim faces: `configuredClient` 503 (pattern 4), `currentSession` TaggedError throw in redirect faces, token-refresh/identity-lookup plain boundaries | E5 PR #150 |
| `gitea-integration/controllers/import-gitea-issues.ts`, `gitea-integration/index.ts`, `github-integration/controllers/import-issues.ts`, `github-integration/index.ts` | 7 | inline import-guard middleware (plain Hono) + pagination/per-row loop bodies plain inside ONE `Effect.tryPromise` (per-row failures land in `errors[]`, never an HTTP face) | E5 PR #150 flagged deltas 3 + boundary list |
| `telegram-integration/controllers/telegram-controller.ts`, `telegram-integration/index.ts` | 2 | `parseTelegramIntegrationConfig`/config-guard 500 faces (pattern 4), controller config guard | E5 PR #150 |
| `index.ts` | 14 | public-form 413 trust cap (pre-parse byte cap on an anonymous endpoint), asset/avatar serving family (Better Auth bearer-or-cookie glue + declared-plain storage boundary + deliberate 404-masking privacy authz), `authenticateApiRequest` catch-mapping 500s in auth middleware and ws upgrade handlers (ws files declared no-Effect) | final sweep (this section) |
| `task/index.ts` | 2 | bulk-ops handler's defensive 401 duplicate of upstream middleware guarantees + value-required request-shape guard ahead of the migrated `bulkUpdateTasksEffect` core (asset-upload faces moved to the promoted wave-A6 controllers) | final sweep (this section) |
| `task/controllers/create-task-image-upload.ts`, `task/controllers/finalize-task-image-upload.ts` | 6 | asset-upload request/finalize faces (400 validation, 404 task context, 503 storage, 400 key-context) verbatim-moved out of the hono face by the wave-A6 code-motion promotion — both faces replay the same controllers | F2-final wave A6 |
| `effect/http/group-specs-a5-org.ts` | 2 | the slug route's inline instance-admin gate (403 "Instance administrator required") replayed at the spec site, as A6's bulk guards | F2-final wave A5 (sanctioned spec-site class) |
| `effect/http/group-specs-a6-task.ts` | 2 | the bulk guards replayed at the spec site (the hono face kept its inline originals (that face was deleted in D1); each face runs its own copy of one shared logic, pinned by the parity suite) | F2-final wave A6 (sanctioned spec-site class, as A5's instance-admin gate) |
| `effect/http/group-specs-b2-data-table.ts` | 1 | the table-privilege 404 masking face ("Data table not found") replayed at the spec site inside the shared requireTablePrivilege helper — the hono face kept its `tablePrivilege()` middleware original (deleted in D1) | F2-final wave B2 (sanctioned spec-site class) |
| `effect/http/group-specs-c4-notification.ts` | 2 | param-validation 400 replay (:46); GitHub-configuration 503 replay (:316) | F2-final wave C4 (sanctioned spec-site class) |
| `effect/http/group-specs-c5-small.ts` | 4 | validator/gate replay helpers in the C5 spec (HTTPException, pattern 4) | F2-final wave C5 (sanctioned spec-site class) |
| `effect/http/group-specs-c2-repo.ts` | 1 | the param-validation replay throw carrying the byte-exact standard-validator failure body at the spec site | F2-final wave C2 (sanctioned spec-site class) |
| `effect/http/group-specs-c1-project.ts` | 1 | the milestone-membership 404 masking face ("Project not found") replayed at the spec site inside the shared milestone privilege probe | F2-final wave C1 (sanctioned spec-site class) |
| `effect/http/group-specs-c3-initiative.ts` | 2 | the probe-position late-validator replays: the malformed-JSON 400 and the standard-validator failure body (byte-exact) thrown at the probe position — the hono faces kept their inline validator originals (deleted in D1) | F2-final wave C3 (sanctioned spec-site class) |
| `github-delegation/controllers/wire.ts` | 1 | the `configuredClient` 503 face copied verbatim into the shared wire core — the hono face kept its inline original (zero-diff; deleted in D1), pinned by the parity suite | F2-final wave C3 (sanctioned promoted-core class) |
| `effect/http/group-specs-b1-integrations.ts` | 1 | telegram create's inline `validateTelegramConfig` -> 400 replay at the spec site (the hono face kept its inline original; pinned by the parity suite's validation case) | F2-final wave B1 (sanctioned spec-site class) |
| `project/index.ts`, `repo/repo-organization-access.ts`, `task-relation/index.ts` | 10 | inline `(c, next)` guard middleware resolving org context for the downstream permission middleware — the Hono contract layer permission middleware consumes | final sweep (this section) |
| `project/controllers/create-project.ts`, `project/controllers/milestone-fields.ts`, `task/validate-task-fields.ts` | 8 | pure sync validators, each with its Effect twin (pattern 4 — twins consumed by the migrated cores) | conventions rule 4 |
| `repo/services/sync-gitea-repo.ts` | 1 | plain fetch-pagination helper whose throw is the error channel of `syncOnceEffect`'s `Effect.tryPromise` — typed face by construction | final sweep (this section) |
| `maple.ts` | 2 | event-receipt guards inside fire-and-forget outbound telemetry (`trackTaskCreated`, invoked directly by `publishEvent` under `void` — containment is the function's own catch-warn, not the subscriber chain) | final sweep (this section) |

Total: **253 sites / 78 files — census equals the sanctioned set exactly.**
