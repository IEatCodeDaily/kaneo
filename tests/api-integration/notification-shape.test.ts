import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createOrganizationMember } from "./helpers/fixtures";

/**
 * Electric-compatible shape endpoint contract (KFL-433 lane F1).
 *
 * The TanStack Electric collection syncs from GET /api/notification/shape:
 *  - initial request carries offset=-1 and expects every visible row as an
 *    insert change message followed by an up-to-date control message,
 *  - resume requests carry the last electric-offset (and a handle) and expect
 *    only the changes since that offset,
 *  - an offset the server can no longer serve must answer 409 must-refetch so
 *    the client resets and refetches the full shape,
 *  - live=true long-polls: the request must resolve as soon as a change for
 *    the user appears (that is how a mark-read in one tab reaches another).
 */

type ShapeMessage = {
  key?: string;
  value?: Record<string, unknown>;
  headers: { operation?: string; control?: string };
};

async function requestShape(
  query: string,
  init?: RequestInit,
): Promise<Response> {
  return createApp().app.request(`/api/notification/shape?${query}`, init);
}

function changeMessages(messages: ShapeMessage[]): ShapeMessage[] {
  return messages.filter((message) => Boolean(message.headers.operation));
}

function upToDate(messages: ShapeMessage[]): boolean {
  return (
    messages.length > 0 &&
    messages[messages.length - 1]?.headers.control === "up-to-date"
  );
}

async function createNotificationViaApi(
  overrides?: Partial<{ type: string; content: string }>,
): Promise<{ id: string }> {
  const response = await createApp().app.request("/api/notification", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "info",
      content: "shape test",
      ...overrides,
    }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { id: string };
}

describe("notification shape endpoint", () => {
  beforeEach(resetTestDatabase);

  it("requires authentication", async () => {
    mockAnonymousSession();
    const response = await requestShape("offset=-1&table=notification");
    expect(response.status).toBe(401);
  });

  it("serves the initial shape with insert messages and an up-to-date marker", async () => {
    const owner = await createOrganizationMember();
    const other = await createOrganizationMember();
    await db.insert(schema.notificationTable).values([
      {
        id: `n-${randomUUID()}`,
        userId: owner.user.id,
        type: "task_mention",
        content: "first",
      },
      {
        id: `n-${randomUUID()}`,
        userId: other.user.id,
        type: "task_mention",
        content: "someone else's",
      },
    ]);
    mockAuthenticatedSession(owner.user);

    const response = await requestShape("offset=-1&table=notification");
    expect(response.status).toBe(200);
    expect(response.headers.get("electric-handle")).toBeTruthy();
    const offset = response.headers.get("electric-offset");
    expect(offset).toBeTruthy();
    // The Electric client validates these headers by name over CORS: the
    // schema must travel with every response, and the expose list must make
    // the electric headers readable cross-origin (dev: :5173 -> :1337).
    expect(response.headers.get("electric-schema")).toContain('"type"');
    expect(
      response.headers
        .get("access-control-expose-headers")
        ?.includes("electric-offset"),
    ).toBe(true);

    const messages = (await response.json()) as ShapeMessage[];
    const inserts = changeMessages(messages);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].headers.operation).toBe("insert");
    expect(inserts[0].key).toBe(inserts[0].value?.id);
    expect(inserts[0].value?.userId).toBe(owner.user.id);
    expect(inserts[0].value?.content).toBe("first");
    // Rows travel as JSON: timestamps are strings, ready for client storage.
    expect(typeof inserts[0].value?.createdAt).toBe("string");
    expect(upToDate(messages)).toBe(true);
  });

  it("streams only changes since the last offset", async () => {
    const owner = await createOrganizationMember();
    await db.insert(schema.notificationTable).values({
      id: `n-${randomUUID()}`,
      userId: owner.user.id,
      type: "info",
      content: "seed",
    });
    mockAuthenticatedSession(owner.user);

    const initial = await requestShape("offset=-1&table=notification");
    const offset = initial.headers.get("electric-offset") as string;
    expect(
      changeMessages((await initial.json()) as ShapeMessage[]),
    ).toHaveLength(1);

    // insert (created and marked read before the next poll: one insert
    // message carrying the final state — a row cannot be updated into
    // existence for a client that has never seen it)
    const created = await createNotificationViaApi();

    // update (mark read) through the existing endpoint
    const readResponse = await createApp().app.request(
      `/api/notification/${created.id}/read`,
      { method: "PATCH" },
    );
    expect(readResponse.status).toBe(200);

    const incremental = await requestShape(
      `offset=${encodeURIComponent(offset)}&handle=some-handle&table=notification`,
    );
    expect(incremental.status).toBe(200);
    const messages = (await incremental.json()) as ShapeMessage[];
    const ops = changeMessages(messages);
    expect(ops.map((message) => message.headers.operation)).toEqual(["insert"]);
    expect(ops[0].key).toBe(created.id);
    expect(ops[0].value?.isRead).toBe(true);
    expect(upToDate(messages)).toBe(true);
    expect(incremental.headers.get("electric-offset")).not.toBe(offset);

    // a later mark-unread on a row the client already holds is an update
    const unreadResponse = await createApp().app.request(
      `/api/notification/${created.id}/unread`,
      { method: "PATCH" },
    );
    expect(unreadResponse.status).toBe(200);
    const afterUnread = await requestShape(
      `offset=${encodeURIComponent(incremental.headers.get("electric-offset") as string)}&handle=some-handle&table=notification`,
    );
    const unreadMessages = (await afterUnread.json()) as ShapeMessage[];
    const updates = changeMessages(unreadMessages);
    expect(updates.map((message) => message.headers.operation)).toEqual([
      "update",
    ]);
    expect(updates[0].value?.id).toBe(created.id);
    expect(updates[0].value?.isRead).toBe(false);

    // delete through the existing endpoint
    const deleteResponse = await createApp().app.request(
      `/api/notification/${created.id}`,
      { method: "DELETE" },
    );
    expect(deleteResponse.status).toBe(200);

    const afterDelete = await requestShape(
      `offset=${encodeURIComponent(afterUnread.headers.get("electric-offset") as string)}&handle=some-handle&table=notification`,
    );
    expect(afterDelete.status).toBe(200);
    const deleteMessages = (await afterDelete.json()) as ShapeMessage[];
    const deletes = changeMessages(deleteMessages);
    expect(deletes).toHaveLength(1);
    expect(deletes[0].headers.operation).toBe("delete");
    expect(deletes[0].key).toBe(created.id);
    expect(upToDate(deleteMessages)).toBe(true);
  });

  it("answers must-refetch for an offset it can no longer serve", async () => {
    const owner = await createOrganizationMember();
    mockAuthenticatedSession(owner.user);

    const response = await requestShape(
      "offset=999999999&handle=stale-handle&table=notification",
    );
    expect(response.status).toBe(409);
    const messages = (await response.json()) as ShapeMessage[];
    expect(messages).toHaveLength(1);
    expect(messages[0].headers.control).toBe("must-refetch");
  });

  it("scopes the shape to the session user", async () => {
    const owner = await createOrganizationMember();
    const other = await createOrganizationMember();
    await db.insert(schema.notificationTable).values({
      id: `n-${randomUUID()}`,
      userId: other.user.id,
      type: "info",
      content: "not yours",
    });
    mockAuthenticatedSession(owner.user);

    const response = await requestShape("offset=-1&table=notification");
    const messages = (await response.json()) as ShapeMessage[];
    expect(changeMessages(messages)).toHaveLength(0);
    expect(upToDate(messages)).toBe(true);
  });

  it("resolves a live long-poll as soon as a change lands", async () => {
    const owner = await createOrganizationMember();
    await db.insert(schema.notificationTable).values({
      id: `n-${randomUUID()}`,
      userId: owner.user.id,
      type: "info",
      content: "seed",
    });
    mockAuthenticatedSession(owner.user);

    const initial = await requestShape("offset=-1&table=notification");
    await initial.json();

    const created = await createNotificationViaApi();
    // Drain the insert so the live request below starts with nothing pending.
    const drained = await createApp().app.request(
      `/api/notification/${created.id}/read`,
      { method: "PATCH" },
    );
    expect(drained.status).toBe(200);
    const settled = await requestShape("offset=-1&table=notification");
    const settledOffset = settled.headers.get("electric-offset") as string;
    await settled.json();
    const idle = await requestShape(
      `offset=${encodeURIComponent(settledOffset)}&handle=some-handle&table=notification`,
    );
    const idleOffset = idle.headers.get("electric-offset") as string;
    expect(changeMessages((await idle.json()) as ShapeMessage[])).toHaveLength(
      0,
    );

    // Start the long-poll with no pending changes, then mark the row read
    // while it holds: the response can only carry the update if the server
    // woke up on the change (a non-holding server would return up-to-date
    // with no messages and fail this assertion).
    const livePromise = requestShape(
      `offset=${encodeURIComponent(idleOffset)}&handle=some-handle&table=notification&live=true`,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    const readResponse = await createApp().app.request(
      `/api/notification/${created.id}/unread`,
      { method: "PATCH" },
    );
    expect(readResponse.status).toBe(200);

    const live = await livePromise;
    expect(live.status).toBe(200);
    const messages = (await live.json()) as ShapeMessage[];
    const ops = changeMessages(messages);
    expect(
      ops.some(
        (message) =>
          message.headers.operation === "update" &&
          message.value?.id === created.id &&
          message.value?.isRead === false,
      ),
    ).toBe(true);
    expect(upToDate(messages)).toBe(true);
  });
});
