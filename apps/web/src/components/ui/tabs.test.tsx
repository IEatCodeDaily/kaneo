import "@/test/no-animations";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { focused, press } from "@/test/press";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./tabs";

afterEach(cleanup);

type LinkProps = React.ComponentProps<"a">;
const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(
  function Link(props, ref) {
    return <a ref={ref} {...props} />;
  },
);

function Switcher({ variant }: { variant?: "default" | "underline" }) {
  const [value, setValue] = React.useState("overview");
  return (
    <Tabs onValueChange={(next) => setValue(String(next))} value={value}>
      <TabsList aria-label="Sections" variant={variant}>
        <TabsTab value="overview">Overview</TabsTab>
        <TabsTab value="timeline">Timeline</TabsTab>
        <TabsTab disabled value="updates">
          Updates
        </TabsTab>
      </TabsList>
      <TabsPanel value="overview">Overview body</TabsPanel>
      <TabsPanel value="timeline">Timeline body</TabsPanel>
      <TabsPanel value="updates">Updates body</TabsPanel>
    </Tabs>
  );
}

describe("Tabs", () => {
  it("names the tablist and tabs, and shows only the selected panel", async () => {
    render(<Switcher />);

    expect(screen.getByRole("tablist", { name: "Sections" })).toHaveAttribute(
      "data-slot",
      "tabs-list",
    );
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Overview body");
    expect(screen.queryByText("Timeline body")).toBeNull();
  });

  it("marks the selected tab for CSS with the attribute the wrapper styles on", async () => {
    render(<Switcher />);
    const selected = screen.getByRole("tab", { name: "Overview" });
    const other = screen.getByRole("tab", { name: "Timeline" });

    // The wrapper styles the selected tab with `data-<state>:text-foreground`.
    // Whatever <state> it names must be the attribute the live part sets on
    // the selected tab and only on it, or the selected look silently dies.
    const styled = /data-(?!disabled)([a-z-]+):text-foreground/.exec(
      selected.className,
    )?.[1];
    expect(styled).toBeTruthy();
    const attr = `data-${styled}`;
    expect(selected.hasAttribute(attr)).toBe(true);
    expect(other.hasAttribute(attr)).toBe(false);

    press(other, "Enter");
    expect(other.hasAttribute(attr)).toBe(true);
    expect(selected.hasAttribute(attr)).toBe(false);
  });

  it("moves focus with ArrowRight/ArrowLeft/Home/End without selecting, and selects the focused tab on Enter or Space (manual activation)", async () => {
    render(<Switcher />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    const timeline = screen.getByRole("tab", { name: "Timeline" });
    const updates = screen.getByRole("tab", { name: "Updates" });
    overview.focus();

    press(overview, "ArrowRight");
    await focused(timeline);
    expect(timeline).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Overview body");

    press(timeline, "Enter");
    expect(timeline).toHaveAttribute("aria-selected", "true");
    // the outgoing panel may still be in the page for a frame while it exits
    await waitFor(() =>
      expect(screen.getByRole("tabpanel")).toHaveTextContent("Timeline body"),
    );

    press(timeline, "ArrowRight");
    await focused(updates);
    press(updates, "Enter");
    expect(updates).toHaveAttribute("aria-selected", "false");
    expect(timeline).toHaveAttribute("aria-selected", "true");

    press(updates, "Home");
    await focused(overview);
    expect(overview).toHaveAttribute("aria-selected", "false");
    press(overview, " ");
    expect(overview).toHaveAttribute("aria-selected", "true");

    press(overview, "End");
    await focused(updates);
  });

  it("has one tab stop: the selected tab", async () => {
    render(<Switcher />);
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    expect(screen.getByRole("tab", { name: "Timeline" })).toHaveAttribute(
      "tabindex",
      "-1",
    );
  });

  it("renders one indicator per list, switching its look with the variant and keeping the active-tab variables", () => {
    const { rerender } = render(<Switcher />);
    const list = () => screen.getByRole("tablist", { name: "Sections" });
    // the indicator is the one non-tab child of the list
    const indicatorOf = () => list().querySelector(":scope > :not([role=tab])");

    const pill = indicatorOf();
    expect(pill).not.toBeNull();
    expect(list().querySelectorAll(":scope > :not([role=tab])")).toHaveLength(
      1,
    );
    expect(pill?.className).toContain("rounded-md");
    expect(pill?.className).not.toContain("h-0.5");
    expect(pill?.className).toContain("w-(--active-tab-width)");
    expect(pill?.getAttribute("style") ?? "").toContain("--active-tab-width");

    rerender(<Switcher variant="underline" />);
    const underline = indicatorOf();
    expect(underline).not.toBeNull();
    expect(underline?.className).toContain("h-0.5");
    expect(underline?.className).toContain("bg-primary");
    expect(underline?.className).not.toContain("rounded-md");
  });

  it("renders a tab through a router Link: one anchor, tab role, href, no unknown-prop warning, Enter activates", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const onValueChange = vi.fn();
    const { container } = render(
      <Tabs onValueChange={onValueChange} value="overview">
        <TabsList aria-label="Project">
          <TabsTab
            nativeButton={false}
            render={<Link href="/overview" />}
            value="overview"
          >
            Overview
          </TabsTab>
          <TabsTab
            nativeButton={false}
            render={<Link href="/tickets" />}
            value="tickets"
          >
            Tickets
          </TabsTab>
        </TabsList>
      </Tabs>,
    );
    const overview = screen.getByRole("tab", { name: "Overview" });
    const tickets = screen.getByRole("tab", { name: "Tickets" });

    expect(overview.tagName).toBe("A");
    expect(overview).toHaveAttribute("href", "/overview");
    expect(container.querySelectorAll("button[role=tab]")).toHaveLength(0);
    expect(overview).toHaveAttribute("data-slot", "tabs-tab");

    overview.focus();
    press(overview, "ArrowRight");
    await focused(tickets);
    // focus alone never navigates: the router would otherwise change page on every arrow
    expect(onValueChange).not.toHaveBeenCalled();

    press(tickets, "Enter");
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]?.[0]).toBe("tickets");

    const unknown = error.mock.calls
      .map((call) => String(call[0]))
      .filter((text) =>
        /nativeButton|React does not recognize|unknown prop/i.test(text),
      );
    expect(unknown).toEqual([]);
    error.mockRestore();
  });
});
