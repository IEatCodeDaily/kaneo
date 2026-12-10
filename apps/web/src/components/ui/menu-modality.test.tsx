import "@/test/no-animations";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";

// jsdom has no CSS.supports; the SDK's scroll lock calls it when a modal opens.
if (typeof CSS === "undefined" || typeof CSS.supports !== "function") {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { supports: () => false },
  });
}

afterEach(() => cleanup());

// Base UI menus were fully modal: the page went inert while one was open. The
// SDK default is modal="pointer" (hoverable, focusable page), so the wrappers
// default `modal` to true. The SDK's modal triple is inert + scroll lock +
// focus trap; inert is the part jsdom shows (`outside.inert`), and it only
// lands after paint, hence waitFor. Pins the WRAPPER default, not the SDK
// constant: the same tree with modal="pointer" must leave the page live.
const menu = (modal?: "pointer") => (
  <>
    <Menu modal={modal}>
      <MenuTrigger>Actions</MenuTrigger>
      <MenuPopup>
        <MenuItem>Rename</MenuItem>
      </MenuPopup>
    </Menu>
    <button type="button">Outside</button>
  </>
);

const contextMenu = (modal?: "pointer") => (
  <>
    <ContextMenu modal={modal}>
      <ContextMenuTrigger>
        <div>row surface</div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Open row</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
    <button type="button">Outside</button>
  </>
);

const outside = () => screen.getByText("Outside") as HTMLButtonElement;

describe("menu modality defaults", () => {
  it("Menu makes the page inert while open", async () => {
    render(menu());
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menuitem", { hidden: true, name: "Rename" });
    await waitFor(() => expect(outside().inert).toBe(true));
  });

  it("Menu modal=pointer leaves the page live (negative control)", async () => {
    render(menu("pointer"));
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menuitem", { hidden: true, name: "Rename" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(outside().inert).not.toBe(true);
  });

  it("ContextMenu makes the page inert while open", async () => {
    render(contextMenu());
    fireEvent.contextMenu(screen.getByText("row surface"));
    await screen.findByRole("menuitem", { hidden: true, name: "Open row" });
    await waitFor(() => expect(outside().inert).toBe(true));
  });

  it("ContextMenu modal=pointer leaves the page live (negative control)", async () => {
    render(contextMenu("pointer"));
    fireEvent.contextMenu(screen.getByText("row surface"));
    await screen.findByRole("menuitem", { hidden: true, name: "Open row" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(outside().inert).not.toBe(true);
  });
});
