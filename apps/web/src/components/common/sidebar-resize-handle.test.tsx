import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { SidebarResizeHandle, useSidebarWidth } from "./sidebar-resize-handle";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.stubGlobal("cookieStore", { set: vi.fn() });

afterEach(() => {
  cleanup();
  useUserPreferencesStore.setState({ sidebarWidth: null });
});

describe("useSidebarWidth", () => {
  it("returns the saved width on the first render, so a page change that remounts the layout does not flash the default width", () => {
    useUserPreferencesStore.setState({ sidebarWidth: 320 });
    const seen: Array<string | undefined> = [];
    renderHook(() => {
      const width = useSidebarWidth();
      seen.push(width);
      return width;
    });
    expect(seen[0]).toBe("320px");
    expect(seen.every((width) => width === "320px")).toBe(true);
  });

  it("uses the CSS default when the sidebar was never resized", () => {
    const { result } = renderHook(() => useSidebarWidth());
    expect(result.current).toBeUndefined();
  });
});

describe("SidebarResizeHandle", () => {
  function State() {
    return <output>{useSidebar().state}</output>;
  }
  const show = () => {
    const { container } = render(
      <SidebarProvider
        style={{ "--sidebar-width": "300px" } as React.CSSProperties}
      >
        <State />
        <SidebarResizeHandle />
      </SidebarProvider>,
    );
    const provider = container.querySelector<HTMLElement>(
      '[data-slot="sidebar-wrapper"]',
    );
    return {
      width: () => provider?.style.getPropertyValue("--sidebar-width"),
      state: () => screen.getByRole("status").textContent,
      start: () => {
        fireEvent.pointerDown(screen.getByTestId("sidebar-resize-handle"));
      },
      move: (clientX: number) =>
        fireEvent(window, new MouseEvent("pointermove", { clientX })),
      end: () => fireEvent(window, new MouseEvent("pointerup")),
    };
  };

  it("sticks at the smallest width, then collapses when dragged well past it", () => {
    const view = show();
    view.start();
    view.move(150);
    expect([view.state(), view.width()]).toEqual(["expanded", "192px"]);
    view.move(100);
    expect(view.state()).toBe("collapsed");
    view.end();
    // Reopening gives back the width from before the drag, not the minimum.
    expect(view.width()).toBe("300px");
    expect(useUserPreferencesStore.getState().sidebarWidth).toBeNull();
  });

  it("reopens when the same drag comes back", () => {
    const view = show();
    view.start();
    view.move(100);
    view.move(260);
    view.end();
    expect([view.state(), view.width()]).toEqual(["expanded", "260px"]);
    expect(useUserPreferencesStore.getState().sidebarWidth).toBe(260);
  });
});
