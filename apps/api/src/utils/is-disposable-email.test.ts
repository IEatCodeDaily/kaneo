import { describe, expect, it } from "vitest";
import { isDisposableEmail } from "./is-disposable-email";

describe("isDisposableEmail", () => {
  it("matches a listed domain", () => {
    expect(isDisposableEmail("spam@mailinator.com")).toBe(true);
  });

  it("matches subdomains of a listed domain", () => {
    expect(isDisposableEmail("someone@dwv.dropmail.me")).toBe(true);
  });

  it("is case-insensitive on the host", () => {
    expect(isDisposableEmail("spam@MAILINATOR.COM")).toBe(true);
  });

  it("allows a real address", () => {
    expect(isDisposableEmail("person@example.com")).toBe(false);
  });

  it("allows lookalikes that merely contain a listed string", () => {
    expect(isDisposableEmail("person@example.com.notmailinator.com")).toBe(
      false,
    );
  });

  it("returns false without an @", () => {
    expect(isDisposableEmail("no-at-sign")).toBe(false);
  });

  it("returns false when the domain is empty", () => {
    expect(isDisposableEmail("trailing@")).toBe(false);
  });
});
