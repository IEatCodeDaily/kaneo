import { describe, expect, it } from "vitest";
import {
  applyNavLayout,
  HOME_NAV_KEYS,
  mergeNavLayout,
  type NavItem,
  reorderNavLayout,
} from "./nav-layout";

describe("mergeNavLayout", () => {
  it("returns the plain default order when nothing is saved", () => {
    expect(mergeNavLayout(HOME_NAV_KEYS, null)).toEqual(
      HOME_NAV_KEYS.map((key) => ({ key, hidden: false })),
    );
  });

  it("keeps the saved order and hidden flags", () => {
    const saved: NavItem[] = [
      { key: "recent", hidden: false },
      { key: "inbox", hidden: true },
      { key: "myTasks", hidden: false },
    ];
    expect(mergeNavLayout(["inbox", "myTasks", "recent"], saved)).toEqual([
      { key: "recent", hidden: false },
      { key: "inbox", hidden: true },
      { key: "myTasks", hidden: false },
    ]);
  });

  it("ignores unknown keys and duplicate entries", () => {
    const saved: NavItem[] = [
      { key: "gone-page", hidden: false },
      { key: "inbox", hidden: true },
      { key: "inbox", hidden: false },
    ];
    expect(mergeNavLayout(["inbox", "myTasks"], saved)).toEqual([
      { key: "inbox", hidden: true },
      { key: "myTasks", hidden: false },
    ]);
  });

  it("adds keys missing from the saved layout in their default place", () => {
    // A page added after this layout was saved must show up, not hidden.
    const saved: NavItem[] = [{ key: "inbox", hidden: false }];
    expect(mergeNavLayout(["inbox", "myTasks", "newPage"], saved)).toEqual([
      { key: "inbox", hidden: false },
      { key: "myTasks", hidden: false },
      { key: "newPage", hidden: false },
    ]);
    // ... in its own place, not at the end.
    expect(
      mergeNavLayout(
        ["first", "inbox", "newPage", "recent"],
        [
          { key: "recent", hidden: false },
          { key: "inbox", hidden: true },
        ],
      ).map((item) => item.key),
    ).toEqual(["first", "recent", "inbox", "newPage"]);
  });
});

describe("reorderNavLayout", () => {
  it("moves only the given keys, and keeps their hidden flags", () => {
    const layout: NavItem[] = [
      { key: "inbox", hidden: false },
      { key: "off", hidden: true },
      { key: "recent", hidden: true },
    ];
    expect(reorderNavLayout(layout, ["recent", "inbox"])).toEqual([
      { key: "recent", hidden: true },
      { key: "off", hidden: true },
      { key: "inbox", hidden: false },
    ]);
  });
});

describe("applyNavLayout", () => {
  const items = [
    { key: "inbox", label: "Inbox" },
    { key: "myTasks", label: "My Tickets" },
    { key: "recent", label: "Recent" },
  ];

  it("reorders and drops hidden items", () => {
    const layout: NavItem[] = [
      { key: "recent", hidden: false },
      { key: "inbox", hidden: true },
      { key: "myTasks", hidden: false },
    ];
    expect(applyNavLayout(items, layout).map((item) => item.key)).toEqual([
      "recent",
      "myTasks",
    ]);
  });

  it("keeps entries the layout does not mention, in their incoming order", () => {
    // Feature switches change the concrete list per organization; the layout
    // never resurrects a page the caller removed before applying it.
    const layout = [{ key: "inbox", hidden: false }];
    expect(applyNavLayout([items[1]], layout).map((item) => item.key)).toEqual([
      "myTasks",
    ]);
  });

  it("is the identity for an empty layout", () => {
    expect(applyNavLayout(items, [])).toEqual(items);
  });
});
