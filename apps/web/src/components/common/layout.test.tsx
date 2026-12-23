import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Layout from "@/components/common/layout";
import { useSidebar } from "@/components/ui/sidebar";

const view = vi.hoisted(() => ({ mobile: true, open: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => view.mobile }));
vi.mock("@/components/common/mobile-user-fab", () => ({
  MobileUserFab: () => null,
}));
vi.mock("@/components/demo-alert", () => ({ DemoAlert: () => null }));
vi.mock("@/store/user-preferences", () => ({
  useUserPreferencesStore: () => ({
    setSidebarDefaultOpen: vi.fn(),
    sidebarDefaultOpen: view.open,
  }),
}));
vi.mock("@/components/app-sidebar", () => ({
  AppSidebar: () => {
    const { openMobile } = useSidebar();
    return (
      <output data-testid="mobile-sidebar-state">{String(openMobile)}</output>
    );
  },
}));

afterEach(cleanup);

describe("Layout.Header", () => {
  it.each([
    [true, true],
    [false, false],
  ])(
    "on desktop, sidebar open %s hides the header button %s",
    (open, hidden) => {
      Object.assign(view, { mobile: false, open });
      render(
        <Layout>
          <Layout.Header>Repository</Layout.Header>
        </Layout>,
      );
      expect(
        screen
          .getByTestId("mobile-sidebar-toggle")
          .classList.contains("md:hidden"),
      ).toBe(hidden);
      Object.assign(view, { mobile: true, open: false });
    },
  );

  it("mounts a mobile sidebar trigger that opens the sidebar", () => {
    render(
      <Layout>
        <Layout.Header>Repository</Layout.Header>
      </Layout>,
    );

    fireEvent.click(screen.getByTestId("mobile-sidebar-toggle"));

    expect(screen.getByTestId("mobile-sidebar-state")).toHaveTextContent(
      "true",
    );
  });
});
