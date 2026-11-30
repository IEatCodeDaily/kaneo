import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
// the app's locale is initialised by importing it, as the app's entry does; without it t() returns the key
import "./work-test-strings";
import { WorkHealth, WorkReason, WorkStatus } from "./work-status";

afterEach(cleanup);

const icon = (container: HTMLElement) =>
  container.querySelector("svg") as SVGSVGElement;

describe("WorkStatus", () => {
  it.each([
    ["initiative", "active", false, "Active", "text-tone-blue", "half"],
    ["initiative", "planned", false, "Planned", "text-tone-gray", "dashed"],
    ["initiative", "completed", false, "Completed", "text-tone-green", "tick"],
    ["project", "started", false, "Started", "text-tone-blue", "half"],
    ["project", "canceled", false, "Canceled", "text-tone-gray", "cross"],
    [
      "milestone",
      "in-progress",
      false,
      "In progress",
      "text-tone-blue",
      "half",
    ],
    [
      "milestone",
      "not-started",
      false,
      "Not started",
      "text-tone-gray",
      "dashed",
    ],
    ["milestone", "completed", false, "Completed", "text-tone-green", "tick"],
    // a ticket says what its board says: grey until begun, blue while being worked on, green when done
    ["ticket", "to-do", false, "To Do", "text-tone-gray", "dashed"],
    ["ticket", "in-progress", false, "In Progress", "text-tone-blue", "half"],
    ["ticket", "in-review", false, "In Review", "text-tone-blue", "half"],
    ["ticket", "done", false, "Done", "text-tone-green", "tick"],
    ["ticket", "canceled", false, "Canceled", "text-tone-gray", "cross"],
  ] as const)(
    "$kind $status reads $word, its icon in $tone",
    (kind, status, archived, word, tone, shape) => {
      const { container } = render(
        <WorkStatus kind={kind} status={status} archived={archived} />,
      );
      expect(screen.getByText(word)).toBeInTheDocument();
      const svg = icon(container);
      expect(svg).toHaveClass(tone);
      expect(svg).toHaveAttribute("data-icon", shape);
      // the word itself stays plain: only the icon wears the tone
      expect(screen.getByText(word)).not.toHaveClass(tone);
    },
  );

  it("an archived item reads Archived in grey, whatever it was", () => {
    const { container } = render(
      <WorkStatus kind="project" status="completed" archived />,
    );
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(icon(container)).toHaveClass("text-tone-gray");
    expect(icon(container)).toHaveAttribute("data-icon", "dashed");
  });
});

describe("WorkHealth", () => {
  it.each([
    ["on-track", "On track", "text-tone-green", "tick"],
    ["at-risk", "At risk", "text-tone-amber", "alert"],
    ["off-track", "Off track", "text-tone-red", "cross"],
  ] as const)(
    "%s reads %s, word and icon in its tone",
    (health, word, tone, shape) => {
      const { container } = render(<WorkHealth health={health} />);
      expect(screen.getByText(word)).toHaveClass(tone);
      expect(icon(container)).toHaveClass(tone);
      expect(icon(container)).toHaveAttribute("data-icon", shape);
    },
  );

  it("work without a report reads No update in grey", () => {
    const { container } = render(<WorkHealth health={null} />);
    expect(screen.getByText("No update")).toBeInTheDocument();
    expect(icon(container)).toHaveClass("text-tone-gray");
  });

  it("can show the icon alone where room is short, and the icon still says the word", () => {
    const { container } = render(<WorkHealth health="at-risk" iconOnly />);
    expect(screen.getByRole("img", { name: "At risk" })).toHaveClass(
      "text-tone-amber",
    );
    // nothing is written beside it
    expect(container.textContent).toBe("");
  });
});

describe("WorkReason", () => {
  it.each([
    ["overdue", "Overdue", "text-tone-red"],
    ["off-track", "Off track", "text-tone-red"],
    ["at-risk", "At risk", "text-tone-amber"],
    ["due", "Due soon", "text-tone-amber"],
    ["no-update", "No update", "text-tone-gray"],
    ["stale", "Stale update", "text-tone-gray"],
  ] as const)(
    "%s reads %s, word and icon in its tone",
    (reason, word, tone) => {
      const { container } = render(<WorkReason reason={reason} />);
      expect(screen.getByText(word)).toHaveClass(tone);
      expect(icon(container)).toHaveClass(tone);
    },
  );
});
