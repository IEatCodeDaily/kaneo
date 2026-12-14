import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";
import { handleAppError } from "./on-error";

/**
 * Pinning tests for the central Hono error handler (KFL-429 cross-family
 * review B1). Migrated controllers reject with tagged Effect errors; Hono
 * dispatches unmigrated-route rejections to app.onError. Without the
 * tagged-error branch every such rejection flattened to 500 + Sentry —
 * e.g. an AI-supplied invalid task status that was `HTTPException(400)`
 * pre-migration surfaced as "Internal Server Error".
 */

class TaskValidationError extends Error {
  static status = 400;
  _tag = "TaskValidationError";
}

class DatabaseError extends Error {
  static status = 500;
  _tag = "DatabaseError";
}

function makeContext() {
  const json = vi.fn(
    (data: unknown, status: number) =>
      new Response(JSON.stringify(data), { status }),
  );
  return { json } as unknown as Parameters<typeof handleAppError>[1];
}

describe("handleAppError", () => {
  it("maps a tagged 400 error to its declared status, not 500", () => {
    const res = handleAppError(
      new TaskValidationError("Invalid status"),
      makeContext(),
    );
    expect(res.status).toBe(400);
  });

  it("maps a tagged 500 error to 500 (still a real failure)", () => {
    const res = handleAppError(new DatabaseError("db down"), makeContext());
    expect(res.status).toBe(500);
  });

  it("passes HTTPException through unchanged", () => {
    const res = handleAppError(
      new HTTPException(404, { message: "nope" }),
      makeContext(),
    );
    expect(res.status).toBe(404);
  });

  it("falls back to 500 JSON for errors with no tagged status", () => {
    const res = handleAppError(new Error("boom"), makeContext());
    expect(res.status).toBe(500);
  });
});
