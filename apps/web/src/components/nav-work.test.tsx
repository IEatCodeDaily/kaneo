import { readFile } from "node:fs/promises";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

let location: { pathname: string; search: { team?: string } };
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params: _params,
    ...props
  }: React.ComponentProps<"a"> & { to: string; params: unknown }) => (
    <a {...props} href={to} />
  ),
  useLocation: () => location,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1", slug: "acme", name: "Acme" } }),
}));
const layoutState = vi.hoisted(() => ({
  layouts: undefined as
    | {
        me: Array<{ key: string; hidden: boolean }> | null;
        teams: Record<string, Array<{ key: string; hidden: boolean }>>;
      }
    | undefined,
}));
vi.mock("@/components/sidebar/use-nav-layout", () => ({
  useNavLayouts: () => ({ data: layoutState.layouts }),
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

const renderWork = (workEnabled = true) =>
  render(
    <SidebarProvider>
      <NavWork workEnabled={workEnabled} />
    </SidebarProvider>,
  );

beforeEach(() => {
  location = {
    pathname: "/dashboard/organization/acme/projects",
    search: {},
  };
  layoutState.layouts = undefined;
});
afterEach(cleanup);

describe("sidebar polish contracts", () => {
  it("lists the organization's pages as single links", () => {
    renderWork();
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      [
        "navigation:sidebar.overview",
        "navigation:sidebar.initiatives",
        "navigation:sidebar.projects",
        "navigation:sidebar.digest",
      ],
    );
  });

  it("keeps only Overview when the Work feature is off", () => {
    renderWork(false);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link")).toHaveTextContent("overview");
  });
  it("follows the saved personal layout for order and hidden pages", () => {
    layoutState.layouts = {
      me: [
        { key: "digest", hidden: false },
        { key: "projects", hidden: true },
        { key: "overview", hidden: false },
      ],
      teams: {},
    };
    renderWork();
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      [
        "navigation:sidebar.digest",
        "navigation:sidebar.overview",
        "navigation:sidebar.initiatives",
      ],
    );
  });

  it("lights Projects, but not while the list is narrowed to a team", () => {
    renderWork();
    const active = () =>
      screen.getByRole("link", { name: /projects/ }).dataset.active;
    expect(active()).toBe("true");
    cleanup();
    location = { ...location, search: { team: "t-1" } };
    renderWork();
    expect(active()).toBe("false");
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
    // rows sit 1px apart, so the group rail must clearly exceed that
    expect(gapStep).toBeGreaterThanOrEqual(3);
  });
});
