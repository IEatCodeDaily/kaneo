import { describe, expect, it } from "vitest";
import { slugifyResourceName, uniqueResourceSlug } from "./slug";

describe("slugifyResourceName", () => {
  it("normalizes to a lowercase dashed handle", () => {
    expect(slugifyResourceName("My Cool Repo!")).toBe("my-cool-repo");
  });

  it("collapses runs of non-alphanumerics", () => {
    expect(slugifyResourceName("A  --  B///C")).toBe("a-b-c");
  });

  it("caps at 63 characters without a trailing dash", () => {
    const slug = slugifyResourceName(`${"a".repeat(70)}-tail`);
    expect(slug.length).toBeLessThanOrEqual(63);
    expect(slug.endsWith("-")).toBe(false);
  });

  it("normalizes to nothing for symbol-only names", () => {
    expect(slugifyResourceName("日本語")).toBe("");
  });
});

describe("uniqueResourceSlug", () => {
  const table = {
    id: {} as never,
    organizationId: {} as never,
    slug: {} as never,
  } as never;

  /** The fake reports a hit for the first `takenCalls` lookups. */
  function dbTakenTimes(takenCalls: number) {
    let lookups = 0;
    return {
      select: () => {
        const chain = {
          from: () => chain,
          where: () => chain,
          limit: async () => {
            lookups += 1;
            return lookups <= takenCalls ? [{ id: "existing" }] : [];
          },
        };
        return chain;
      },
    };
  }

  it("returns the base slug when it is free", async () => {
    const slug = await uniqueResourceSlug(
      dbTakenTimes(0) as never,
      table,
      "org-1",
      "Design System",
    );
    expect(slug).toBe("design-system");
  });

  it("suffixes -2 when the base is taken", async () => {
    const slug = await uniqueResourceSlug(
      dbTakenTimes(1) as never,
      table,
      "org-1",
      "Design System",
    );
    expect(slug).toBe("design-system-2");
  });

  it("falls back to a time handle after exhausting the loop", async () => {
    const slug = await uniqueResourceSlug(
      dbTakenTimes(Number.MAX_SAFE_INTEGER) as never,
      table,
      "org-1",
      "Design System",
    );
    expect(slug).toMatch(/^design-system-[0-9a-z]+$/);
  });

  it("falls back to a time handle when normalization is empty", async () => {
    const slug = await uniqueResourceSlug(
      dbTakenTimes(0) as never,
      table,
      "org-1",
      "日本語",
    );
    expect(slug).toMatch(/^resource-[0-9a-z]+$/);
  });
});
