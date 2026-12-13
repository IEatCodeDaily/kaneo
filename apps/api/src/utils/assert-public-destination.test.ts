import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { expectEffectFailure } from "../effect/test";
import { assertPublicDestinationEffect } from "./assert-public-destination";

const publicLookup = async () => [{ address: "93.184.216.34" }];

describe("assertPublicDestinationEffect", () => {
  it("rejects non-http protocols", async () => {
    const error = await expectEffectFailure(
      assertPublicDestinationEffect("ftp://example.com/file", "Webhook"),
      "PublicDestinationError",
    );
    expect(error.message).toBe("Webhook URL must use http or https");
  });

  it("rejects localhost destinations", async () => {
    const error = await expectEffectFailure(
      assertPublicDestinationEffect("http://localhost:1337/hook", "Webhook"),
      "PublicDestinationError",
    );
    expect(error.message).toBe(
      "Webhook destination resolves to a non-routable address",
    );
  });

  it("rejects destinations whose DNS resolves private", async () => {
    const error = await expectEffectFailure(
      assertPublicDestinationEffect(
        "http://internal.example.com/hook",
        "Webhook",
        {
          lookup: async () => [{ address: "10.0.0.7" }],
        },
      ),
      "PublicDestinationError",
    );
    expect(error.message).toBe(
      "Webhook destination resolves to a non-routable address",
    );
  });

  it("rejects unresolvable destinations", async () => {
    const error = await expectEffectFailure(
      assertPublicDestinationEffect("http://void.example.com/hook", "Webhook", {
        lookup: async () => [],
      }),
      "PublicDestinationError",
    );
    expect(error.message).toBe("Webhook destination could not be resolved");
  });

  it("passes a public destination", async () => {
    await expect(
      Effect.runPromise(
        assertPublicDestinationEffect("https://example.com/hook", "Webhook", {
          lookup: publicLookup,
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it("allows private destinations when the guard is disabled by env", async () => {
    vi.stubEnv("KANEO_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS", "true");
    await expect(
      Effect.runPromise(
        assertPublicDestinationEffect("http://10.0.0.7:1337/hook", "Webhook"),
      ),
    ).resolves.toBeUndefined();
    vi.unstubAllEnvs();
  });
});
