import "@/test/no-animations";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/preview-card";

afterEach(() => cleanup());

// A card that is both the context-menu trigger and the preview trigger stays
// hoverable under the SDK's modal menu (it keeps its own trigger live), so the
// preview opened beside the menu in Chromium while the incumbent's never did.
// The wrapper refuses an open while a menu is open. Pins that refusal; the
// real-browser probe (right-click, sample 0..800ms) pins the end-to-end case.
const tree = (onOpenChange: (open: boolean, details: unknown) => void) => (
  <>
    <Menu>
      <MenuTrigger>Actions</MenuTrigger>
      <MenuPopup>
        <MenuItem>Rename</MenuItem>
      </MenuPopup>
    </Menu>
    <HoverCard onOpenChange={onOpenChange} openDelay={0}>
      <HoverCardTrigger>Card</HoverCardTrigger>
      <HoverCardContent>Preview body</HoverCardContent>
    </HoverCard>
  </>
);

// the SDK binds the trigger's hover listeners after mount; an immediate event is dropped
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("preview card beside an open menu", () => {
  it("opens on hover when no menu is open (negative control)", async () => {
    const onOpenChange = vi.fn();
    render(tree(onOpenChange));
    await settle();
    fireEvent.pointerEnter(screen.getByText("Card"));
    await waitFor(() => expect(onOpenChange.mock.calls[0]?.[0]).toBe(true));
    await screen.findByText("Preview body");
  });

  it("refuses to open while a menu is open", async () => {
    const onOpenChange = vi.fn();
    render(tree(onOpenChange));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menuitem", { hidden: true, name: "Rename" });
    await settle();
    fireEvent.pointerEnter(screen.getByText("Card"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByText("Preview body")).toBeNull();
  });

  // Pins the `open &&` half of the guard: only OPENS are refused. If the guard
  // ever drops `open &&`, it would also cancel the preview's CLOSE while a
  // menu is open and the preview would stick beside the menu.
  it("lets an already-open preview close while a menu is open", async () => {
    const onOpenChange = vi.fn();
    render(tree(onOpenChange));
    await settle();
    fireEvent.pointerEnter(screen.getByText("Card"));
    await waitFor(() => expect(onOpenChange.mock.calls[0]?.[0]).toBe(true));
    await screen.findByText("Preview body");
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menuitem", { hidden: true, name: "Rename" });
    await settle();
    fireEvent.pointerLeave(screen.getByText("Card"));
    await waitFor(() =>
      expect(onOpenChange.mock.calls.some((c) => c[0] === false)).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText("Preview body")).toBeNull());
  });

  // Pins the `[data-open]` half: a menu that is mounted but NOT open must not
  // block opens. If the selector ever loosens to `[role="menu"]`, a
  // closed-but-kept-mounted menu would block hover previews page-wide.
  it("opens while a closed menu is merely mounted", async () => {
    const onOpenChange = vi.fn();
    render(
      <>
        <div role="menu" data-testid="closed-menu-decoy" />
        {tree(onOpenChange)}
      </>,
    );
    await settle();
    fireEvent.pointerEnter(screen.getByText("Card"));
    await waitFor(() => expect(onOpenChange.mock.calls[0]?.[0]).toBe(true));
    await screen.findByText("Preview body");
  });
});
