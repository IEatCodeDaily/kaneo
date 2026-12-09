import "@/test/no-animations";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { press } from "@/test/press";
import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "./accordion";

afterEach(cleanup);

function Roles({ multiple = false }: { multiple?: boolean }) {
  return (
    <Accordion multiple={multiple}>
      <AccordionItem value="admin">
        <AccordionTrigger>Admin</AccordionTrigger>
        <AccordionPanel>Admin body</AccordionPanel>
      </AccordionItem>
      <AccordionItem value="member">
        <AccordionTrigger>Member</AccordionTrigger>
        <AccordionPanel>Member body</AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
}

describe("Accordion", () => {
  it("starts collapsed with headed, named triggers and no panel in the page", () => {
    render(<Roles />);
    const admin = screen.getByRole("button", { name: "Admin" });

    expect(admin).toHaveAttribute("aria-expanded", "false");
    expect(admin).toHaveAttribute("data-slot", "accordion-trigger");
    expect(admin.closest("h3")).not.toBeNull();
    expect(screen.queryByText("Admin body")).toBeNull();
  });

  it("opens on Enter and Space, marks the trigger for the chevron rule, and closes again", () => {
    render(<Roles />);
    const admin = screen.getByRole("button", { name: "Admin" });
    admin.focus();

    press(admin, "Enter");
    expect(admin).toHaveAttribute("aria-expanded", "true");
    // The chevron rule is `data-<state>:*:data-[slot=accordion-indicator]:rotate-180`.
    // The attribute it names must be set on the open trigger and cleared on close.
    const styled =
      /data-([a-z-]+):\*:data-\[slot=accordion-indicator\]:rotate-180/.exec(
        admin.className,
      )?.[1];
    expect(styled).toBeTruthy();
    const attr = `data-${styled}`;
    expect(admin.hasAttribute(attr)).toBe(true);
    expect(screen.getByText("Admin body")).toBeInTheDocument();

    press(admin, " ");
    expect(admin).toHaveAttribute("aria-expanded", "false");
    expect(admin.hasAttribute(attr)).toBe(false);
  });

  it("links the trigger and its panel by id", async () => {
    render(<Roles />);
    const admin = screen.getByRole("button", { name: "Admin" });
    press(admin, "Enter");

    const panel = screen
      .getByText("Admin body")
      .closest("[data-slot=accordion-panel]");
    expect(panel).not.toBeNull();
    await waitFor(() =>
      expect(admin.getAttribute("aria-controls")).toBe(panel?.id),
    );
    expect(panel?.id).toBeTruthy();
  });

  it("opens one at a time by default and several with multiple", () => {
    const { unmount } = render(<Roles />);
    press(screen.getByRole("button", { name: "Admin" }), "Enter");
    press(screen.getByRole("button", { name: "Member" }), "Enter");
    expect(screen.getByRole("button", { name: "Admin" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByRole("button", { name: "Member" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    unmount();

    render(<Roles multiple />);
    press(screen.getByRole("button", { name: "Admin" }), "Enter");
    press(screen.getByRole("button", { name: "Member" }), "Enter");
    expect(screen.getByRole("button", { name: "Admin" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Member" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("publishes the panel height variable the wrapper's height rule reads", async () => {
    render(<Roles />);
    press(screen.getByRole("button", { name: "Admin" }), "Enter");
    const panel = screen
      .getByText("Admin body")
      .closest<HTMLElement>("[data-slot=accordion-panel]");

    expect(panel).not.toBeNull();
    // the wrapper sizes the panel with h-(--accordion-panel-height); the live
    // part must define that variable on the same element or the panel has no height
    expect(panel?.className).toContain("h-(--accordion-panel-height)");
    await waitFor(() =>
      expect(
        panel?.style.getPropertyValue("--accordion-panel-height"),
      ).not.toBe(""),
    );
  });
});
