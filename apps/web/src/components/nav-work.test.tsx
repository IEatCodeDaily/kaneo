import { readFile } from "node:fs/promises";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * KFL-378 polish pass, driven by the better-ui / better-accessibility /
 * better-colors / better-layout review skills.
 *
 * Each test pins a measured live defect:
 *  - HIGH   focus: the Settings row was a raw <button> with no
 *           focus-visible ring, so keyboard users got the browser default
 *           (outline auto 1px @ 50% alpha) which is invisible on #0a0a0b.
 *  - MEDIUM disabled placeholders leaned on opacity-50 alone (~1.9:1).
 *           better-accessibility: never rely on one channel; add a text cue.
 *  - MEDIUM group rhythm: inter-group gap measured 4px against a 4px
 *           intra-group gap. better-layout wants >= 2x separation.
 *  - LOW    icon stroke was 2px beside 12px/400 text; better-ui matches
 *           1.5px stroke to regular text weight.
 */

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...props }: React.ComponentProps<"a"> & { to: string }) => (
    <a {...props} href={to} />
  ),
  useMatchRoute: () => () => false,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: "/dashboard/organization/acme/projects" }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    // the one word a test reads as a word; every other key stays a key
    t: (k: string) => (k === "navigation:sidebar.work" ? "Work" : k),
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1", slug: "acme", name: "Acme" } }),
}));
vi.mock("./nav-projects", () => ({
  NavProjects: () => <div data-testid="nav-projects" />,
}));

import { SidebarProvider } from "@/components/ui/sidebar";
import { NavWork } from "./nav-work";

// jsdom has no matchMedia; SidebarProvider -> useIsMobile needs it.
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

const renderWork = () =>
  render(
    <SidebarProvider>
      <NavWork />
    </SidebarProvider>,
  );

afterEach(cleanup);

describe("sidebar polish contracts", () => {
  it("gives disabled Work placeholders a non-colour cue and a real disabled role", () => {
    renderWork();
    for (const label of ["Views"]) {
      const row = screen.getByRole("button", { name: new RegExp(label) });
      // better-accessibility: state must not be carried by opacity alone.
      expect(row).toHaveAttribute("aria-disabled", "true");
      expect(row.textContent).toMatch(/Soon/i);
    }
  });

  it("opens Initiatives and Digest as links", () => {
    renderWork();
    expect(screen.getByRole("link", { name: /initiatives/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/initiatives"),
    );
    expect(screen.getByRole("link", { name: /digest/i })).toHaveAttribute(
      "href",
      expect.stringContaining("/digest"),
    );
  });

  it("keeps placeholder icons at the stroke weight of the label text", () => {
    renderWork();
    const row = screen.getByRole("button", { name: /Views/ });
    const svg = row.querySelector("svg");
    // better-ui: 1.5px stroke beside regular (400) 12px text.
    expect(svg?.getAttribute("stroke-width")).toBe("1.5");
  });

  it("separates sidebar groups by more than the rhythm inside them", async () => {
    // better-layout: assert the rail's real gap token, not a class on one
    // group -- padding inside a group cannot create separation between them.
    const source = await readFile(
      path.resolve(process.cwd(), "src/components/app-sidebar.tsx"),
      "utf8",
    );
    const contentClass = source.match(
      /<SidebarContent className="([^"]+)"/,
    )?.[1];
    expect(contentClass).toBeDefined();
    const gapStep = Number(contentClass?.match(/(?:^|\s)gap-(\d+)/)?.[1]);
    // rows use gap-0.5 and menus gap-1, so the group rail must exceed gap-2
    expect(gapStep).toBeGreaterThanOrEqual(3);
  });
});

// S1 (KFL-422): the Work rows at the W3 size, 32px tall in the 13px chrome
// face (candidates/W3/kit.css:87); fails today because NavWork passes
// `h-7 text-xs` (nav-work.tsx:52) over the base `md:h-7 md:!text-xs`
// (ui/sidebar.tsx:539, 531).
describe("Work navigation (S1, KFL-422)", () => {
  it("draws Work rows 32px tall in 13px type", () => {
    renderWork();
    for (const name of [/initiatives/i, /digest/i]) {
      const cls = screen.getByRole("link", { name }).className;
      expect(cls).toContain("md:h-8");
      expect(cls).toContain("text-ui");
    }
  });

  // S1 (KFL-422): the group is named "Work" above its rows, under a hairline
  // (candidates/W3/kit.css:96, home.html:83), through the existing key
  // `navigation:sidebar.work`; fails today because NavWork's group carries no
  // label (nav-work.tsx:38-40).
  it("names the group Work above its rows", () => {
    renderWork();
    const label = document.querySelector('[data-sidebar="group-label"]');
    expect(label?.textContent?.trim()).toBe("Work");
    const initiatives = screen.getByRole("link", { name: /initiatives/i });
    // document order: the label first, then the row
    expect(
      (label?.compareDocumentPosition(initiatives) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
