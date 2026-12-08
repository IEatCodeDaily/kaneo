import { describe, expect, it } from "vitest";
import { SIDEBAR_ACTIVE_PILL } from "./use-sidebar-active";

// S1 (KFL-422): the one active treatment is the neutral fill `--nav-on`, so no
// section can bring back the primary tint (spec D1, the owner's rule); fails
// today because the pill is `bg-primary-soft` (use-sidebar-active.ts:45-46).
describe("SIDEBAR_ACTIVE_PILL", () => {
  it("the active pill never carries the primary tint", () => {
    expect(SIDEBAR_ACTIVE_PILL).toContain("bg-(--nav-on)");
    expect(SIDEBAR_ACTIVE_PILL).not.toContain("primary-soft");
  });
});
