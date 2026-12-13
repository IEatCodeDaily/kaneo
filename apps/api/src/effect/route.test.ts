import { Data, Effect } from "effect";
import { describe, expect, it } from "vitest";
import { HTTPException } from "hono/http-exception";
import { runRoute, toHttpException } from "./route";

class NotFound extends Data.TaggedError("NotFound")<{
  readonly id: string;
}> {
  static status = 404;
}

class Exploded extends Data.TaggedError("Exploded")<{
  readonly message: string;
}> {}

describe("toHttpException", () => {
  it("maps a tagged error to its static status", () => {
    const error = toHttpException(new NotFound({ id: "t1" }));
    expect(error).toBeInstanceOf(HTTPException);
    expect(error.status).toBe(404);
    expect(error.message).toBe("NotFound");
  });

  it("uses the error's message when it carries one", () => {
    const error = toHttpException(new Exploded({ message: "boom" }));
    expect(error.status).toBe(500);
    expect(error.message).toBe("boom");
  });

  it("defaults to 500 without a static status", () => {
    expect(toHttpException(new Exploded({ message: "boom" })).status).toBe(500);
  });

  it("passes an HTTPException through unchanged", () => {
    const original = new HTTPException(418, { message: "teapot" });
    expect(toHttpException(original)).toBe(original);
  });
});

describe("runRoute", () => {
  it("resolves with the program's success value", async () => {
    await expect(runRoute(Effect.succeed("ok"))).resolves.toBe("ok");
  });

  it("rejects with an HTTPException carrying the typed error's status", async () => {
    const failure = await runRoute(
      Effect.fail(new NotFound({ id: "t1" })),
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(HTTPException);
    expect((failure as HTTPException).status).toBe(404);
  });
});
