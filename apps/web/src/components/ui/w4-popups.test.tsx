import "@/test/no-animations";

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/components/ui/menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { press } from "@/test/press";

afterEach(() => cleanup());

describe("wave-4 anchored popup parity", () => {
  it("opens a menu, exposes labels and menuitem roles, and activates items with pointer and keyboard", async () => {
    const picked = vi.fn();
    render(
      <Menu>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuPopup>
          <MenuGroup>
            <MenuGroupLabel>File</MenuGroupLabel>
            <MenuItem onClick={() => picked("rename")}>Rename</MenuItem>
            <MenuItem disabled>Disabled</MenuItem>
          </MenuGroup>
        </MenuPopup>
      </Menu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const item = await screen.findByRole("menuitem", {
      hidden: true,
      name: "Rename",
    });
    expect(screen.getByText("File")).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { hidden: true, name: "Disabled" }),
    ).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(item);
    expect(picked).toHaveBeenCalledWith("rename");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Actions" })).toHaveAttribute(
        "aria-expanded",
        "false",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const reopened = await screen.findByRole("menuitem", {
      hidden: true,
      name: "Rename",
    });
    press(reopened, "Enter");
    expect(picked).toHaveBeenCalledTimes(2);
  });

  it("toggles checkbox items and selects radio items without losing indicator state", async () => {
    const checked = vi.fn();
    const radio = vi.fn();
    render(
      <Menu defaultOpen>
        <MenuTrigger>View</MenuTrigger>
        <MenuPopup>
          <MenuCheckboxItem checked={false} onCheckedChange={checked}>
            Show archived
          </MenuCheckboxItem>
          <MenuRadioGroup value="list" onValueChange={radio}>
            <MenuRadioItem value="list">List</MenuRadioItem>
            <MenuRadioItem value="board">Board</MenuRadioItem>
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>,
    );

    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", {
        hidden: true,
        name: "Show archived",
      }),
    );
    expect(checked).toHaveBeenCalled();
    const trigger = screen.getByRole("button", { name: "View" });
    if (trigger.getAttribute("aria-expanded") === "false")
      fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitemradio", { hidden: true, name: "Board" }),
    );
    expect(radio).toHaveBeenCalled();
  });

  it("opens and dismisses a popover with outside press and escape", async () => {
    render(
      <div>
        <button type="button">outside</button>
        <Popover>
          <PopoverTrigger>Open details</PopoverTrigger>
          <PopoverContent>Details body</PopoverContent>
        </Popover>
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open details" }));
    expect(await screen.findByText("Details body")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "outside" }));
    fireEvent.click(screen.getByRole("button", { name: "outside" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open details" }),
      ).toHaveAttribute("aria-expanded", "false"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Open details" }));
    expect(await screen.findByText("Details body")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open details" }),
      ).toHaveAttribute("aria-expanded", "false"),
    );
  });

  it("keeps context-menu right-click and item activation behavior", async () => {
    const picked = vi.fn();
    const checked = vi.fn();
    render(
      <ContextMenu>
        <ContextMenuTrigger>
          <div>row surface</div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={() => picked("open")}>
            Open row
          </ContextMenuItem>
          <ContextMenuCheckboxItem checked={false} onCheckedChange={checked}>
            Flagged
          </ContextMenuCheckboxItem>
        </ContextMenuContent>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByText("row surface"));
    fireEvent.click(
      await screen.findByRole("menuitem", { hidden: true, name: "Open row" }),
    );
    expect(picked).toHaveBeenCalledWith("open");
    fireEvent.contextMenu(screen.getByText("row surface"));
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", {
        hidden: true,
        name: "Flagged",
      }),
    );
    expect(checked).toHaveBeenCalled();
  });

  it("opens a select, keeps trigger/value roles and selects an item", async () => {
    const changed = vi.fn();
    render(
      <Select defaultValue="todo" onValueChange={changed}>
        <SelectTrigger aria-label="Status">
          <SelectValue placeholder="Status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="todo">To do</SelectItem>
          <SelectItem value="done">Done</SelectItem>
        </SelectContent>
      </Select>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
    expect(
      document.querySelector('[data-slot="select-scroll-up-arrow"]'),
    ).toBeTruthy();
    expect(
      document.querySelector('[data-slot="select-scroll-down-arrow"]'),
    ).toBeTruthy();
    const option = await screen.findByRole("option", {
      hidden: true,
      name: "Done",
    });
    fireEvent.pointerDown(option);
    fireEvent.pointerUp(option);
    fireEvent.click(option);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(changed.mock.calls.at(-1)?.[0]).toBe("done");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Status" })).toHaveAttribute(
        "aria-expanded",
        "false",
      ),
    );
  });

  // Rich rows (icon + name spans) are what the table toolbar and field dialogs
  // render; the SDK item text alone prints the opaque value for them.
  it("draws non-string item content and labels the closed trigger from its text", async () => {
    render(
      <Select defaultValue="opaque-id-1">
        <SelectTrigger aria-label="Field">
          <SelectValue placeholder="Field" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="opaque-id-1">
            <span>
              <svg aria-hidden="true" />
              <span>Stage</span>
            </span>
          </SelectItem>
          <SelectItem value="opaque-id-2">
            <span>
              <svg aria-hidden="true" data-testid="batch-icon" />
              <span>Batch</span>
            </span>
          </SelectItem>
        </SelectContent>
      </Select>,
    );

    const trigger = screen.getByRole("combobox", { name: "Field" });
    expect(trigger.textContent).toContain("Stage");
    expect(trigger.textContent).not.toContain("opaque-id-1");
    fireEvent.click(trigger);
    const option = await screen.findByRole("option", {
      hidden: true,
      name: "Batch",
    });
    expect(option.textContent).toBe("Batch");
    expect(option.textContent).not.toContain("opaque-id-2");
    // the row's own nodes (icon) are drawn, not just its text
    expect(option.querySelector('[data-testid="batch-icon"]')).not.toBeNull();
  });

  // closeOnClick is the incumbent's prop; the SDK calls it closeOnSelect.
  it("closeOnClick={false} keeps the menu open after a pick and the default closes it", async () => {
    const picked = vi.fn();
    render(
      <Menu>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuPopup>
          <MenuItem closeOnClick={false} onClick={() => picked("keep")}>
            Keep open
          </MenuItem>
          <MenuItem onClick={() => picked("close")}>Close it</MenuItem>
        </MenuPopup>
      </Menu>,
    );

    const trigger = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { hidden: true, name: "Keep open" }),
    );
    expect(picked).toHaveBeenCalledWith("keep");
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(
      screen.getByRole("menuitem", { hidden: true, name: "Close it" }),
    );
    expect(picked).toHaveBeenCalledWith("close");
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false"),
    );
  });

  // CSS (reduced-motion rules in index.css) and the render harness select
  // popups by these slot names; the SDK reserves data-slot for its own parts.
  it("menu popup keeps the menu-popup slot on the element that holds the items", async () => {
    render(
      <Menu defaultOpen>
        <MenuTrigger>Actions</MenuTrigger>
        <MenuPopup>
          <MenuItem>Rename</MenuItem>
        </MenuPopup>
      </Menu>,
    );
    const popup = (
      await screen.findByRole("menuitem", { hidden: true, name: "Rename" })
    ).closest('[data-slot="menu-popup"]');
    expect(popup).not.toBeNull();
  });

  it("popover popup keeps the popover-popup slot on the element that holds the body", async () => {
    render(
      <Popover defaultOpen>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>Body text</PopoverContent>
      </Popover>,
    );
    const popup = (await screen.findByText("Body text")).closest(
      '[data-slot="popover-popup"]',
    );
    expect(popup).not.toBeNull();
  });

  it("select popup keeps the select-popup slot on the element that holds the list", async () => {
    render(
      <Select defaultValue="todo">
        <SelectTrigger aria-label="Status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="todo">To do</SelectItem>
        </SelectContent>
      </Select>,
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
    const popup = (
      await screen.findByRole("listbox", { hidden: true })
    ).closest('[data-slot="select-popup"]');
    expect(popup).not.toBeNull();
  });
});
