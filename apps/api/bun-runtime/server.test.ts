// Runs under `bun test` (not vitest): proves the API serves HTTP and both
// WebSocket routes on the real Bun runtime, using the production server factory.
// Lives in apps/api so Bun resolves packages from this workspace.
// Needs DATABASE_URL naming a database ending in _test: see setup.ts and ci.yml.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import * as Sentry from "@sentry/bun";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import db, { schema } from "../src/database";
import { createApp, createServer } from "../src/index";
import { broadcastToUser } from "../src/ws";

type Server = ReturnType<typeof createServer>;

let server: Server;
let base: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: `${import.meta.dir}/../drizzle` });
  server = createServer(0);
  base = `${server.hostname}:${server.port}`;
});

afterAll(() => {
  server.stop(true);
});

async function signUp() {
  const { app } = createApp();
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: `bun-ws-${randomUUID()}@example.com`,
      password: "correct horse battery staple",
      name: "Bun WS",
    }),
  });
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  const body = (await response.json()) as { user: { id: string } };
  await db
    .update(schema.userTable)
    .set({ role: "user" })
    .where(eq(schema.userTable.id, body.user.id));
  return { cookie, userId: body.user.id };
}

// A plain fetch with upgrade headers shows the HTTP status of a refused upgrade,
// which a WebSocket client collapses into a bare close.
function upgradeStatus(url: string, cookie?: string) {
  return fetch(url, {
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      ...(cookie ? { cookie } : {}),
    },
  }).then((r) => r.status);
}

function open(url: string, cookie?: string) {
  const headers = cookie ? { cookie } : undefined;
  // Bun's WebSocket accepts request headers as a second-argument option.
  return new WebSocket(url, { headers } as never);
}

describe("API on the Bun runtime", () => {
  it("serves plain HTTP through Bun.serve", async () => {
    const response = await fetch(`http://${base}/api/health`);
    expect(response.status).toBe(200);
  });

  it("rejects a WebSocket upgrade without a session with 401", async () => {
    expect(await upgradeStatus(`http://${base}/api/ws/user`)).toBe(401);
    expect(await upgradeStatus(`http://${base}/api/ws/some-board`)).toBe(401);
  });

  it("answers a plain GET without an upgrade as it does today", async () => {
    // Anonymous plain GETs are 401 on both WebSocket routes.
    for (const path of ["/api/ws/user", "/api/ws/some-board"]) {
      const response = await fetch(`http://${base}${path}`);
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("Unauthorized");
    }

    // Signed in, the plain GETs do not upgrade either. Today the user route
    // answers 401 and the board route 404 (no websocket handshake on a plain
    // GET); recorded so the Hono exit cannot silently turn these into 101s
    // or 500s.
    const member = await signUp();
    const organizationId = `organization-${randomUUID()}`;
    await db.insert(schema.organizationTable).values({
      id: organizationId,
      createdAt: new Date(),
      name: "Plain GET org",
      slug: organizationId,
    });
    await db.insert(schema.organizationMemberTable).values({
      organizationId,
      userId: member.userId,
      role: "member",
      joinedAt: new Date(),
    });
    const [board] = await db
      .insert(schema.boardTable)
      .values({
        organizationId,
        name: "Plain GET board",
        icon: "Folder",
        slug: `board-${randomUUID()}`,
      })
      .returning();

    const userResponse = await fetch(`http://${base}/api/ws/user`, {
      headers: { cookie: member.cookie },
    });
    expect(userResponse.status).toBe(401);

    const boardResponse = await fetch(`http://${base}/api/ws/${board.id}`, {
      headers: { cookie: member.cookie },
    });
    expect(boardResponse.status).toBe(404);

    // No view right returns 404 before upgrade; an unknown board returns 401.
    await db
      .update(schema.boardTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.boardTable.id, board.id));
    const denied = await fetch(`http://${base}/api/ws/${board.id}`, {
      headers: {
        cookie: member.cookie,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    expect(denied.status).toBe(404);
    expect(await denied.text()).toBe("Board not found");
  });

  it("serves the board WebSocket to a member and refuses everyone else", async () => {
    const member = await signUp();
    const outsider = await signUp();
    const organizationId = `organization-${randomUUID()}`;
    await db.insert(schema.organizationTable).values({
      id: organizationId,
      createdAt: new Date(),
      name: "Bun WS org",
      slug: organizationId,
    });
    await db.insert(schema.organizationMemberTable).values({
      organizationId,
      userId: member.userId,
      role: "member",
      joinedAt: new Date(),
    });
    const [board] = await db
      .insert(schema.boardTable)
      .values({
        organizationId,
        name: "Bun WS board",
        icon: "Folder",
        slug: `board-${randomUUID()}`,
      })
      .returning();
    const url = `${base}/api/ws/${board.id}`;

    const socket = open(`ws://${url}`, member.cookie);
    const first = await new Promise<{ type: string; boardId: string }>(
      (resolve, reject) => {
        socket.onmessage = (e) => resolve(JSON.parse(String(e.data)));
        socket.onerror = () => reject(new Error("board upgrade failed"));
      },
    );
    expect(first).toMatchObject({
      type: "PRESENCE_SNAPSHOT",
      boardId: board.id,
    });
    socket.close();

    // not a member of the organization: refused, and never upgraded
    expect(await upgradeStatus(`http://${url}`, outsider.cookie)).toBe(403);
    // unknown board
    expect(
      await upgradeStatus(
        `http://${base}/api/ws/${randomUUID()}`,
        member.cookie,
      ),
    ).toBe(401);
  });

  it("delivers a user broadcast over an authenticated WebSocket", async () => {
    const { cookie, userId } = await signUp();
    const socket = open(`ws://${base}/api/ws/user`, cookie);

    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("upgrade failed"));
    });

    const received = new Promise<{ type: string }>((resolve) => {
      socket.onmessage = (event) => resolve(JSON.parse(String(event.data)));
    });
    // onOpen registers the connection asynchronously after the upgrade.
    await Bun.sleep(50);
    broadcastToUser(userId, { type: "bun-runtime-check" });

    expect((await received).type).toBe("bun-runtime-check");
    socket.close();
  });

  it("keeps the socket open for binary and text pings", async () => {
    const { cookie, userId } = await signUp();
    const socket = open(`ws://${base}/api/ws/user`, cookie);
    let closed = false;
    socket.onclose = () => {
      closed = true;
    };
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("upgrade failed"));
    });

    const ping = JSON.stringify({ type: "ping" });
    socket.send(new TextEncoder().encode(ping)); // binary frame
    socket.send(ping); // text frame
    socket.send(new Uint8Array([0xff, 0x00, 0xfe])); // binary garbage
    await Bun.sleep(100);
    expect(closed).toBe(false);

    // still registered and delivering after the pings
    const received = new Promise<{ type: string }>((resolve) => {
      socket.onmessage = (event) => resolve(JSON.parse(String(event.data)));
    });
    broadcastToUser(userId, { type: "after-ping" });
    expect((await received).type).toBe("after-ping");
    socket.close();
  });
});

describe("Sentry on the Bun runtime", () => {
  it("initialises with a DSN and a 500 still answers", async () => {
    expect(Sentry.isInitialized()).toBe(true);

    const { app } = createApp();
    // Adapt this Hono-only route injection at the switch.
    app.get("/boom", () => {
      throw new Error("sentry-bun-check");
    });
    const started = Date.now();
    const response = await app.request("/boom");

    expect(response.status).toBe(500);
    expect(((await response.json()) as { message: string }).message).toBe(
      "Internal Server Error",
    );
    expect(Date.now() - started).toBeLessThan(2000);
    // flushing to the dead DSN must neither throw nor hang
    await Sentry.flush(500);
  });

  it("captures an unexpected failure exactly once", async () => {
    await Sentry.withScope(async (scope) => {
      let injected: Error;
      const captured: unknown[] = [];
      scope.addEventProcessor((event, hint) => {
        captured.push(hint.originalException);
        return event;
      });
      const { app } = createApp();
      // Adapt this Hono-only route injection at the switch.
      app.get("/boom-once", () => {
        injected = new Error("sentry-captured-once");
        throw injected;
      });
      for (let request = 0; request < 2; request++) {
        const failure = await app.request("/boom-once");
        expect(failure.status).toBe(500);
        await Sentry.flush(500);
        expect(captured.filter((error) => error === injected)).toHaveLength(1);
      }
      const before = captured.length;
      const notFound = await app.request("/api/asset/no-such-asset");
      expect(notFound.status).toBe(404);
      expect(await notFound.text()).toBe("Asset not found");
      await Sentry.flush(500);
      expect(captured).toHaveLength(before);
    });
  });
});

describe("MCP routes are exempt from the idle timeout", () => {
  // Bun applies idleTimeout to streaming bodies too, and MCP uses SSE: a stream
  // that goes quiet must stay open under /api/mcp and be cut anywhere else.
  const quiet = () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("data: hi\n\n"));
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );

  async function staysOpen(port: number, path: string) {
    let closed = false;
    const socket = await Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        data() {},
        close() {
          closed = true;
        },
        error() {
          closed = true;
        },
        open(s) {
          s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`);
        },
      },
    });
    await Bun.sleep(6000); // Bun cuts at about 2x idleTimeout
    const open = !closed; // read before end(): our own end() fires close()
    socket.end();
    return open;
  }

  it("cuts a quiet stream elsewhere but not under /api/mcp", async () => {
    const short = createServer(0, 2, quiet);
    try {
      expect(await staysOpen(short.port, "/api/other")).toBe(false);
      expect(await staysOpen(short.port, "/api/mcp")).toBe(true);
    } finally {
      short.stop(true);
    }
  }, 30_000);
});

async function eventually(check: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 3_000;
  while (performance.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(10);
  }
  throw new Error("shutdown fixture did not reach its next barrier");
}

function bootDrain() {
  const ready = Promise.withResolvers<number>();
  const trace: string[] = [];
  const child = Bun.spawn(
    [process.execPath, `${import.meta.dir}/shutdown-drain.ts`],
    {
      env: { ...process.env },
      stdout: "inherit",
      stderr: "pipe",
      timeout: 12_000,
      killSignal: "SIGKILL",
      ipc(message) {
        if (typeof message === "number") ready.resolve(message);
        else if (typeof message === "string") trace.push(message);
      },
    },
  );
  const stderr = new Response(child.stderr).text();
  const port = Promise.race([
    ready.promise,
    child.exited.then(async (code) => {
      throw new Error(
        `shutdown fixture failed to boot (${code}): ${await stderr}`,
      );
    }),
  ]);
  return { child, port, trace, stderr };
}

describe("API shutdown", () => {
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    for (const rollsPastDeadline of [false, true]) {
      it(`drains an admitted task and its assignee notification on ${signal}${rollsPastDeadline ? " (deadline exceeded)" : ""}`, async () => {
        const actor = await signUp();
        const assignee = await signUp();
        const organizationId = randomUUID();
        await db.insert(schema.organizationTable).values({
          id: organizationId,
          name: "Shutdown fixture",
          slug: organizationId,
          createdAt: new Date(),
        });
        await db.insert(schema.organizationMemberTable).values([
          {
            organizationId,
            userId: actor.userId,
            role: "owner",
            joinedAt: new Date(),
          },
          {
            organizationId,
            userId: assignee.userId,
            role: "member",
            joinedAt: new Date(),
          },
        ]);
        const [board] = await db
          .insert(schema.boardTable)
          .values({
            organizationId,
            name: "Shutdown fixture",
            slug: organizationId,
            icon: "Folder",
          })
          .returning();
        const boardLock = new Client({
          connectionString: process.env.DATABASE_URL,
        });
        const notificationLock = new Client({
          connectionString: process.env.DATABASE_URL,
        });
        const { child, port, trace, stderr } = bootDrain();
        let socket: WebSocket | undefined;
        try {
          const origin = `http://localhost:${await port}`;
          const received: { type: string; taskId?: string }[] = [];
          socket = open(
            `${origin.replace("http", "ws")}/api/ws/${board.id}`,
            assignee.cookie,
          );
          socket.onmessage = ({ data }) =>
            received.push(JSON.parse(String(data)));
          let upgradeFailed = false;
          socket.onerror = () => {
            upgradeFailed = true;
          };
          await eventually(
            () =>
              upgradeFailed ||
              received.some(({ type }) => type === "PRESENCE_SNAPSHOT"),
          );
          if (upgradeFailed) {
            const status = await upgradeStatus(
              `${origin}/api/ws/${board.id}`,
              assignee.cookie,
            );
            throw new Error(`board upgrade failed (${status})`);
          }

          await boardLock.connect();
          await notificationLock.connect();
          await boardLock.query("BEGIN");
          await boardLock.query(
            "SELECT id FROM board WHERE id = $1 FOR UPDATE",
            [board.id],
          );
          await notificationLock.query("BEGIN");
          await notificationLock.query(
            "LOCK TABLE notification IN ACCESS EXCLUSIVE MODE",
          );
          const waitingOn = async (lock: Client, query: string) => {
            await lock.query("SELECT pg_stat_clear_snapshot()");
            const {
              rows: [{ blocked }],
            } = await lock.query(
              "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)) AND query LIKE $2) AS blocked",
              [
                (await lock.query("SELECT pg_backend_pid() AS pid")).rows[0]
                  .pid,
                query,
              ],
            );
            return blocked === true;
          };
          const writing = fetch(`${origin}/api/task/${board.id}`, {
            method: "POST",
            headers: {
              cookie: actor.cookie,
              origin: process.env.KANEO_CLIENT_URL ?? "",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              title: "Admitted task",
              description: "",
              status: "to-do",
              priority: "no-priority",
              userId: assignee.userId,
            }),
          });
          let earlyResponse: Response | undefined;
          void writing.then(
            (response) => {
              earlyResponse = response;
            },
            () => {},
          );
          await eventually(
            async () =>
              !!earlyResponse ||
              (await waitingOn(
                boardLock,
                'update "board" set "last_task_number"%',
              )),
          );
          if (earlyResponse)
            throw new Error(
              `write did not reach PostgreSQL lock (${earlyResponse.status}): ${await earlyResponse.text()}`,
            );
          child.kill(signal);
          await eventually(() => trace.includes("shutdown-started"));
          child.kill(signal === "SIGTERM" ? "SIGINT" : "SIGTERM");

          const [httpStatus, wsStatus] = await Promise.all([
            fetch(`${origin}/api/health`).then((r) => r.status),
            upgradeStatus(`${origin}/api/ws/user`),
          ]);
          const adapterStoppedWhileWriting = trace.includes("adapter-stop");
          if (rollsPastDeadline) {
            if (adapterStoppedWhileWriting) child.send("finish-adapter");
            expect(await child.exited).toBe(1);
            expect(await stderr).toContain("API work drain timed out");
            expect(trace).toEqual(["shutdown-started", "http-stop:true"]);
            await expect(writing).rejects.toBeDefined();
            await boardLock.query("COMMIT");
            expect(
              await db.query.taskTable.findFirst({
                where: eq(schema.taskTable.boardId, board.id),
              }),
            ).toBeUndefined();
            return;
          }
          await boardLock.query("COMMIT");
          const response = await writing;
          expect(response.status).toBe(200);
          const { id } = (await response.json()) as { id: string };
          expect(id).toBeTruthy();
          const task = await db.query.taskTable.findFirst({
            where: eq(schema.taskTable.id, id),
          });
          expect(task).toMatchObject({
            title: "Admitted task",
            userId: assignee.userId,
          });

          // The subscriber is detached from the HTTP result. Its actual INSERT
          // must be joined, not inferred from a response or synchronous emit.
          await eventually(
            async () =>
              trace.includes("adapter-stop") ||
              (await waitingOn(
                notificationLock,
                'insert into "notification"%',
              )),
          );
          const adapterStoppedWhileNotifying = trace.includes("adapter-stop");
          await notificationLock.query("COMMIT");
          await eventually(() => trace.includes("adapter-stop"));
          const includesBroadcast = () =>
            received.some(
              (msg) => msg.type === "TASK_CREATED" && msg.taskId === id,
            );
          if (!adapterStoppedWhileWriting && !adapterStoppedWhileNotifying) {
            await eventually(includesBroadcast);
          }
          const broadcastBeforeStop = includesBroadcast();
          child.send("finish-adapter");
          expect(await child.exited).toBe(0);
          expect(await stderr).not.toContain("API shutdown failed");
          const notification = await db.query.notificationTable.findFirst({
            where: and(
              eq(schema.notificationTable.resourceId, id),
              eq(schema.notificationTable.userId, assignee.userId),
            ),
          });
          expect({
            httpStatus,
            wsStatus,
            adapterStoppedWhileWriting,
            adapterStoppedWhileNotifying,
            notification: notification?.type,
            broadcast: broadcastBeforeStop,
            trace,
          }).toEqual({
            httpStatus: 503,
            wsStatus: 503,
            adapterStoppedWhileWriting: false,
            adapterStoppedWhileNotifying: false,
            notification: "task_created",
            broadcast: true,
            trace: ["shutdown-started", "adapter-stop", "http-stop:true"],
          });
        } finally {
          socket?.close();
          if (child.exitCode === null) child.kill("SIGKILL");
          await Promise.all([
            child.exited,
            boardLock.end(),
            notificationLock.end(),
          ]);
        }
      }, 14_000);
    }

    it(`fails boundedly when WebSocket cleanup does not settle on ${signal}`, async () => {
      const { child, port, trace, stderr } = bootDrain();
      try {
        await port;
        child.kill(signal);
        await eventually(() => trace.includes("adapter-stop"));
        expect(await child.exited).toBe(1);
        expect(await stderr).toContain("WebSocket shutdown timed out");
        expect(trace).toEqual([
          "shutdown-started",
          "adapter-stop",
          "http-stop:true",
        ]);
      } finally {
        if (child.exitCode === null) child.kill("SIGKILL");
        await child.exited;
      }
    }, 14_000);

    for (const mode of ["queued", "in-flight", "before-signal"]) {
      it(`handles a rejected Redis publish (${mode}) on ${signal}`, async () => {
        const child = Bun.spawn(
          [
            process.execPath,
            `${import.meta.dir}/shutdown-publish.ts`,
            signal,
            mode,
          ],
          {
            stdout: "pipe",
            stderr: "pipe",
            timeout: 8_000,
            killSignal: "SIGKILL",
          },
        );
        try {
          const [code, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
          ]);
          expect(stdout.match(/^fixture:.*$/gm)).toEqual([
            "fixture:bad-started",
            "fixture:sibling-settled",
            "fixture:adapter-stop",
            "fixture:http-stop:true",
          ]);
          expect(stderr).toContain("fixture:publish-rejected");
          const failedBeforeSignal = mode === "before-signal";
          expect(code).toBe(failedBeforeSignal ? 0 : 1);
          expect(stderr.includes("WebSocket broadcast drain failed")).toBe(
            !failedBeforeSignal,
          );
        } finally {
          if (child.exitCode === null) child.kill("SIGKILL");
          await child.exited;
        }
      }, 10_000);
    }

    it(`finishes shutdown after WebSocket cleanup rejects on ${signal}`, async () => {
      const child = Bun.spawn(
        [process.execPath, `${import.meta.dir}/shutdown-fault.ts`, signal],
        {
          stdout: "pipe",
          stderr: "pipe",
          timeout: 8_000,
          killSignal: "SIGKILL",
        },
      );
      try {
        const [code, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        expect(stdout.match(/^fixture:.*$/gm)).toEqual([
          "fixture:pending-broadcast-delivered",
          "fixture:adapter-stop",
          "fixture:http-stop:true",
        ]);
        expect(stderr).toContain("fixture:adapter-rejected");
        expect(code).toBe(1);
      } finally {
        if (child.exitCode === null) child.kill("SIGKILL");
        await child.exited;
      }
    }, 10_000);
  }
});

describe("the entry bundle", () => {
  const dist = mkdtempSync(`${import.meta.dir}/../dist.test-`);
  const children: ReturnType<typeof Bun.spawn>[] = [];
  let port = 0;

  async function boot(env: Record<string, string> = {}) {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    port = probe.port;
    probe.stop(true);
    const child = Bun.spawn([process.execPath, `${dist}/index.js`], {
      cwd: dist,
      env: { ...process.env, ...env, KANEO_API_PORT: String(port) },
      stdout: "ignore",
      stderr: "ignore",
    });
    children.push(child);
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) break;
      const up = await fetch(`http://127.0.0.1:${port}/api/health`).then(
        (r) => r.ok,
        () => false,
      );
      if (up) return child;
      await Bun.sleep(500);
    }
    throw new Error(
      `entry bundle never became healthy (exit ${child.exitCode})`,
    );
  }

  beforeAll(async () => {
    const built = await Bun.build({
      entrypoints: [`${import.meta.dir}/../src/index.ts`],
      target: "bun",
      packages: "external",
      outdir: dist,
    });
    expect(built.success).toBe(true);
  });

  afterAll(() => {
    for (const c of children) c.kill("SIGKILL");
    rmSync(dist, { recursive: true, force: true });
  });

  it("starts one server: nothing listens on Bun's :3000 auto-serve port", async () => {
    // precondition, so a stray process on :3000 cannot masquerade as the bug
    Bun.serve({ port: 3000, fetch: () => new Response() }).stop(true);
    const started = await boot();
    expect(started.exitCode).toBeNull();
    const refused = await fetch("http://127.0.0.1:3000/api/health").then(
      () => false,
      () => true,
    );
    expect(refused).toBe(true);
    expect(started.exitCode).toBeNull();
    started.kill("SIGKILL");
    await started.exited;
  });

  it("exits within 5s of SIGTERM with a WebSocket still open and flushes metrics", async () => {
    let exported = false;
    const collector = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const payload = JSON.stringify(await request.json());
        exported =
          new URL(request.url).pathname === "/v1/metrics" &&
          request.headers.get("authorization") === "Bearer fixture-key" &&
          payload.includes('"name":"kaneo.api.requests"');
        return Response.json({});
      },
    });
    try {
      const started = await boot({
        MAPLE_METRICS_URL: `http://127.0.0.1:${collector.port}/v1/metrics`,
        MAPLE_METRICS_KEY: "fixture-key",
      });
      await checkShutdown(started);
      expect(exported).toBe(true);
    } finally {
      collector.stop(true);
    }
  }, 15_000);

  async function checkShutdown(started: Awaited<ReturnType<typeof boot>>) {
    const { cookie } = await signUp();
    const socket = open(`ws://127.0.0.1:${port}/api/ws/user`, cookie);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("upgrade failed"));
    });
    await Bun.sleep(100);

    started.kill("SIGTERM");
    const outcome = await Promise.race([
      started.exited.then((code) => `exit ${code}`),
      Bun.sleep(5000).then(() => "hung"),
    ]);
    expect(outcome).toBe("exit 0");
  }
});
