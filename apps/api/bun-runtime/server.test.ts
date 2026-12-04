// Runs under `bun test` (not vitest): proves the API serves HTTP and both
// WebSocket routes on the real Bun runtime, using the production server factory.
// Lives in apps/api so Bun resolves packages from this workspace.
// Needs DATABASE_URL naming a database ending in _test: see setup.ts and ci.yml.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import * as Sentry from "@sentry/bun";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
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

describe("the entry bundle", () => {
  const dist = mkdtempSync(`${import.meta.dir}/../dist.test-`);
  const children: ReturnType<typeof Bun.spawn>[] = [];
  let port = 0;

  async function boot() {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    port = probe.port;
    probe.stop(true);
    const child = Bun.spawn([process.execPath, `${dist}/index.js`], {
      cwd: dist,
      env: { ...process.env, KANEO_API_PORT: String(port) },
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

  it("exits within 5s of SIGTERM with a WebSocket still open", async () => {
    const started = await boot();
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
  });
});
