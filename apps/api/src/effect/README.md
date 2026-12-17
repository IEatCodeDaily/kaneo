# Effect conventions (KFL-429)

The contract every later wave (E1–E6) follows when migrating code to Effect.
Written in E0; the `database/` + `utils/` files in this PR are the working
reference implementation of everything below.

Effect version: **4.1.7** (pinned). Effect 4 renamed `Context.Tag` →
`Context.Service` / `Context.Reference`; this doc uses the Effect 4 names.

## What Effect owns / what stays framework

- **Effect owns**: services and business logic, the error model, data-access
  flow, scheduling/jobs, config values with failure modes, and the test style.
- **Stays framework**: Hono (routes — Effect runs inside handlers), Drizzle
  (SQL — wrapped in Effect, see `database/service.ts`), Better Auth + its
  plugins tree, Sentry, the Bun runtime.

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
