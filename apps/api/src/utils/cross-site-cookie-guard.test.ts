import { describe, expect, it } from "vitest";
import { isBlockedCrossSiteRequest } from "./cross-site-cookie-guard";

const base = {
  method: "GET",
  path: "/api/boards",
};

describe("isBlockedCrossSiteRequest", () => {
  it("exempts auth callback paths", () => {
    expect(
      isBlockedCrossSiteRequest(
        { ...base, path: "/api/auth/callback/github", method: "POST" },
        [],
      ),
    ).toBe(false);
  });

  it("allows requests from a trusted origin", () => {
    expect(
      isBlockedCrossSiteRequest(
        { ...base, origin: "https://app.example.com" },
        ["https://app.example.com"],
      ),
    ).toBe(false);
  });

  it("blocks unsafe methods from a cross-site context", () => {
    expect(
      isBlockedCrossSiteRequest(
        {
          method: "POST",
          path: "/api/boards",
          secFetchSite: "cross-site",
          secFetchMode: "cors",
        },
        [],
      ),
    ).toBe(true);
  });

  it("blocks cookie-bearing cross-site fetches", () => {
    expect(
      isBlockedCrossSiteRequest(
        {
          ...base,
          cookie: "session=abc",
          secFetchSite: "cross-site",
          secFetchMode: "cors",
        },
        [],
      ),
    ).toBe(true);
  });

  it("allows cookie-free cross-site GETs", () => {
    expect(
      isBlockedCrossSiteRequest(
        { ...base, secFetchSite: "cross-site", secFetchMode: "cors" },
        [],
      ),
    ).toBe(false);
  });

  it("allows top-level cross-site navigations even with a cookie", () => {
    expect(
      isBlockedCrossSiteRequest(
        {
          ...base,
          cookie: "session=abc",
          secFetchSite: "cross-site",
          secFetchMode: "navigate",
        },
        [],
      ),
    ).toBe(false);
  });

  it("falls back to Origin: blocks unsafe cookie-bearing requests", () => {
    expect(
      isBlockedCrossSiteRequest(
        {
          method: "DELETE",
          path: "/api/boards/1",
          cookie: "session=abc",
          origin: "https://evil.example",
        },
        [],
      ),
    ).toBe(true);
  });

  it("falls back to Origin: allows safe requests without a cookie", () => {
    expect(
      isBlockedCrossSiteRequest(
        { ...base, origin: "https://evil.example" },
        [],
      ),
    ).toBe(false);
  });

  it("allows same-origin and none fetch metadata", () => {
    for (const site of ["same-origin", "none"]) {
      expect(
        isBlockedCrossSiteRequest(
          {
            method: "POST",
            path: "/api/boards",
            cookie: "session=abc",
            secFetchSite: site,
          },
          [],
        ),
      ).toBe(false);
    }
  });
});
