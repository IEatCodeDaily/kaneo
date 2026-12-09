import { cleanup, render, screen, within } from "@testing-library/react";
// ponytail: the wrapper no longer exports ToolbarButton/Input/Link (no caller
// imports them), so the keyboard matrix takes its items straight from the part
// library. The parity baseline on the incumbent swaps ONLY this block for
// Base UI's Toolbar.Button/Link/Input; the wrapper under test is the root,
// group and separator.

// ITEMS-BEGIN
import {
  ToolbarButton,
  ToolbarInput,
  ToolbarLink,
} from "@ui-sdk/react/toolbar";
// ITEMS-END

import { afterEach, describe, expect, it } from "vitest";
import { focused, press } from "@/test/press";
import { Toolbar, ToolbarGroup, ToolbarSeparator } from "./toolbar";

afterEach(cleanup);

function Bar() {
  return (
    <Toolbar aria-label="Bulk actions">
      <ToolbarGroup aria-label="Edit">
        <ToolbarButton>Move</ToolbarButton>
        <ToolbarButton>Archive</ToolbarButton>
      </ToolbarGroup>
      <ToolbarSeparator orientation="vertical" />
      <ToolbarGroup aria-label="Go">
        <ToolbarLink href="#open">Open</ToolbarLink>
        <ToolbarInput aria-label="Find" />
      </ToolbarGroup>
    </Toolbar>
  );
}

describe("Toolbar", () => {
  it("is a named toolbar whose groups and separator keep their roles and slots", async () => {
    render(<Bar />);

    const toolbar = screen.getByRole("toolbar", { name: "Bulk actions" });
    expect(toolbar).toHaveAttribute("data-slot", "toolbar");
    expect(screen.getByRole("group", { name: "Edit" })).toHaveAttribute(
      "data-slot",
      "toolbar-group",
    );
    const separator = within(toolbar).getByRole("separator");
    expect(separator).toHaveAttribute("data-slot", "toolbar-separator");
    expect(separator.previousElementSibling).toBe(
      screen.getByRole("group", { name: "Edit" }),
    );
    expect(separator.nextElementSibling).toBe(
      screen.getByRole("group", { name: "Go" }),
    );
  });

  it("is one tab stop, and arrows cross groups and the separator", async () => {
    render(<Bar />);
    const move = screen.getByRole("button", { name: "Move" });
    const archive = screen.getByRole("button", { name: "Archive" });
    const open = screen.getByRole("link", { name: "Open" });
    const find = screen.getByRole("textbox", { name: "Find" });

    expect(move).toHaveAttribute("tabindex", "0");
    for (const other of [archive, open, find]) {
      expect(other).toHaveAttribute("tabindex", "-1");
    }

    move.focus();
    press(move, "ArrowRight");
    await focused(archive);
    press(archive, "ArrowRight");
    await focused(open);
    press(open, "ArrowRight");
    await focused(find);
  });

  it("keeps the caller's orientation prop off the separator element", () => {
    render(
      <Toolbar aria-label="Sep">
        <ToolbarGroup aria-label="A">
          <ToolbarButton>One</ToolbarButton>
        </ToolbarGroup>
        <ToolbarSeparator orientation="vertical" />
      </Toolbar>,
    );
    const separator = within(
      screen.getByRole("toolbar", { name: "Sep" }),
    ).getByRole("separator");

    expect(separator).not.toHaveAttribute("orientation");
    expect(separator).toHaveAttribute("data-orientation", "vertical");
  });

  it("activates a button on Enter and Space", async () => {
    let presses = 0;
    render(
      <Toolbar aria-label="One">
        <ToolbarButton onClick={() => presses++}>Go</ToolbarButton>
      </Toolbar>,
    );
    const go = screen.getByRole("button", { name: "Go" });
    go.focus();

    press(go, "Enter");
    press(go, " ");

    expect(presses).toBe(2);
  });
});
