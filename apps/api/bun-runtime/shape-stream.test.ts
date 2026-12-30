// Runs under `bun test`: drives the REAL @electric-sql/client ShapeStream
// against the REAL route on a real server on an ephemeral port (SF7 review
// round). Pins the wire contract end to end: the snapshot round trip, a live
// long-poll waking on a notification mutation, and both fail-closed 409s
// (stale handle, offset from a previous boot). Lives in apps/api so Bun
// resolves workspace packages from this tree.
// Needs DATABASE_URL naming a database ending in _test: see setup.ts and ci.yml.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import type { Message } from "@electric-sql/client";
import { ShapeStream } from "@electric-sql/client";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import db, { schema } from "../src/database";
import { createServer } from "../src/index";
import { resetShapeLogForTests } from "../src/notification/shape-log";

type Server = ReturnType<typeof createServer>;

let server: Server;
let base: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: `${import.meta.dir}/../drizzle` });
  server = createServer(0);
  // Bun.serve on port 0 binds every interface: the hostname can be null or
  // 0.0.0.0, neither of which is fetchable — always probe via localhost.
  const hostname =
    !server.hostname ||
    server.hostname === "0.0.0.0" ||
    server.hostname === "::"
      ? "localhost"
      : server.hostname;
  base = `http://${hostname}:${server.port}`;
});

afterAll(async () => {
  await server.stop(true);
});

async function signUp() {
  const { createApp } = await import("../src/index");
  const response = await createApp().app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: `bun-shape-${randomUUID()}@example.com`,
      password: "correct horse battery staple",
      name: "Bun Shape",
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

// Same boundary cast as the web collection: Bun's lib types give
// `typeof fetch` a preconnect member the client's FetchClient lacks.
const plainFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, init)) as typeof fetch;

async function createNotification(cookie: string, content: string) {
  const response = await fetch(`${base}/api/notification`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      type: "info",
      content,
      eventData: { boardId: "board-1" },
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { id: string };
}

async function until(condition: () => boolean, label: string, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe("ShapeStream against the real notification shape route", () => {
  it("delivers the snapshot, then a live mutation, and 409s fail closed", async () => {
    const { cookie } = await signUp();
    const seeded = await createNotification(cookie, "before subscribe");
    const read = await fetch(`${base}/api/notification/${seeded.id}/read`, {
      method: "PATCH",
      headers: { cookie },
    });
    expect(read.status).toBe(200);

    const messages: Message<Record<string, unknown>>[] = [];
    let streamError: Error | undefined;
    let sawUpToDate = false;
    const stream = new ShapeStream<Record<string, unknown>>({
      url: `${base}/api/notification/shape`,
      params: { table: "notification" },
      headers: { cookie },
      fetchClient: plainFetch,
    });
    const unsubscribe = stream.subscribe(
      (batch) => {
        messages.push(...batch);
        if (
          batch.some((message) => message.headers?.control === "up-to-date")
        ) {
          sawUpToDate = true;
        }
      },
      (error) => {
        streamError = error;
      },
    );

    // 1. The snapshot round trip: the seeded row arrives as an insert and the
    //    terminal up-to-date control closes the initial request. A live=true
    //    200 without electric-cursor would have thrown MissingHeadersError
    //    into streamError before this line.
    await until(
      () => Boolean(streamError) || sawUpToDate,
      "the snapshot up-to-date marker",
    );
    expect(streamError).toBeUndefined();
    // The values must survive the client's parser too: real notifications carry
    // eventData, and a read one has to arrive as read (KFL-450).
    expect(
      messages.find(
        (message) =>
          message.headers?.operation === "insert" &&
          message.value?.id === seeded.id,
      )?.value,
    ).toMatchObject({ isRead: true, eventData: { boardId: "board-1" } });

    // 2. Live wake-up: a notification created while the stream long-polls
    //    lands on the subscriber without any refetch.
    const created = await createNotification(cookie, "while streaming");
    await until(
      () =>
        messages.some(
          (message) =>
            message.headers?.operation === "insert" &&
            message.value?.id === created.id,
        ),
      "the live insert",
    );
    unsubscribe();

    // 3. Handle mismatch fails closed: 409 must-refetch carrying the CURRENT
    //    handle so the client's reset resumes against this process.
    const snapshot = await fetch(
      `${base}/api/notification/shape?offset=-1&table=notification`,
      { headers: { cookie } },
    );
    const offset = snapshot.headers.get("electric-offset") as string;
    const handle = snapshot.headers.get("electric-handle") as string;
    await snapshot.json();
    const stale = await fetch(
      `${base}/api/notification/shape?offset=${encodeURIComponent(offset)}&handle=handle-from-another-process&table=notification`,
      { headers: { cookie } },
    );
    expect(stale.status).toBe(409);
    expect(stale.headers.get("electric-handle")).toBe(handle);
    expect(
      ((await stale.json()) as Array<{ headers: { control?: string } }>)[0]
        .headers.control,
    ).toBe("must-refetch");

    // 4. An offset minted by a previous boot fails closed even though the
    //    new log's head has passed its seq.
    resetShapeLogForTests();
    await createNotification(cookie, "after reboot");
    await createNotification(cookie, "after reboot two");
    // Isolate the epoch rule: resume with the OLD offset but the NEW boot's
    // handle (a fresh snapshot mints it). Resuming with the stale handle
    // would 409 on the handle rule and prove nothing about the epoch.
    const reboot = await fetch(
      `${base}/api/notification/shape?offset=-1&table=notification`,
      { headers: { cookie } },
    );
    const rebootHandle = reboot.headers.get("electric-handle") as string;
    await reboot.json();
    const resumed = await fetch(
      `${base}/api/notification/shape?offset=${encodeURIComponent(offset)}&handle=${encodeURIComponent(rebootHandle)}&table=notification`,
      { headers: { cookie } },
    );
    expect(resumed.status).toBe(409);
    expect(
      ((await resumed.json()) as Array<{ headers: { control?: string } }>)[0]
        .headers.control,
    ).toBe("must-refetch");
  }, 60_000);
});
