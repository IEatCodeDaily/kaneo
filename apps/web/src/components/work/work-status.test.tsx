import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
// the app's locale is initialised by importing it, as the app's entry does; without it t() returns the key
import "./work-test-strings";
import { WorkHealth, WorkReason, WorkStatus } from "./work-status";

afterEach(cleanup);

// S2: the icon is the status dot, the one element that carries role="img"
const icon = (container: HTMLElement) =>
  container.querySelector('[data-slot="work-status-dot"]') as HTMLElement;

// S2 (KFL-423): one status component, a dot and a word in the tone (spec W7,
// kit.css:150-154; D8: no tick for Completed). Fails today because every status
// draws a ring shape with data-icon (work-status.tsx:54-94, work-icons.tsx)
// and no [data-slot="work-status-dot"] exists.
describe("every status is one dot and a word in its tone, and the icon still says the word", () => {
  it.each([
    ["initiative", "active", "Active", "text-tone-blue"],
    ["initiative", "planned", "Planned", "text-tone-gray"],
    ["initiative", "completed", "Completed", "text-tone-green"],
    ["project", "started", "Started", "text-tone-blue"],
    ["project", "canceled", "Canceled", "text-tone-gray"],
    ["milestone", "in-progress", "In progress", "text-tone-blue"],
    ["milestone", "not-started", "Not started", "text-tone-gray"],
    ["milestone", "completed", "Completed", "text-tone-green"],
    ["ticket", "to-do", "To Do", "text-tone-gray"],
    ["ticket", "in-progress", "In Progress", "text-tone-blue"],
    ["ticket", "done", "Done", "text-tone-green"],
  ] as const)("%s %s reads %s, one dot in %s", (kind, status, word, tone) => {
    const { container } = render(<WorkStatus kind={kind} status={status} />);
    const dots = container.querySelectorAll('[data-slot="work-status-dot"]');
    expect(dots).toHaveLength(1);
    // the dot is the image that says the word; the visible word repeats nothing to a reader
    expect(screen.getByRole("img", { name: word })).toBe(dots[0]);
    expect(dots[0]).toHaveClass(tone);
    expect(dots[0]).toHaveClass("rounded-full");
    // no shape: no ring, tick, cross, alert or clock
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("[data-icon]")).toBeNull();
    expect(screen.getByText(word)).toBeInTheDocument();
  });

  it.each([
    ["on-track", "On track", "text-tone-green"],
    ["at-risk", "At risk", "text-tone-amber"],
    ["off-track", "Off track", "text-tone-red"],
  ] as const)(
    "health %s is one dot and a word, both in %s",
    (health, word, tone) => {
      const { container } = render(<WorkHealth health={health} />);
      expect(
        container.querySelectorAll('[data-slot="work-status-dot"]'),
      ).toHaveLength(1);
      expect(screen.getByRole("img", { name: word })).toHaveClass(tone);
      expect(screen.getByText(word)).toHaveClass(tone);
      expect(container.querySelector("[data-icon]")).toBeNull();
    },
  );

  it("a digest reason is one dot too, and the dot alone still says the word", () => {
    const { container } = render(<WorkReason reason="overdue" />);
    expect(
      container.querySelectorAll('[data-slot="work-status-dot"]'),
    ).toHaveLength(1);
    expect(container.querySelector("[data-icon]")).toBeNull();
    const alone = render(<WorkHealth health="at-risk" iconOnly />);
    expect(alone.container.textContent).toBe("");
    expect(
      within(alone.container).getByRole("img", { name: "At risk" }),
    ).toHaveClass("text-tone-amber");
  });
});

describe("WorkStatus", () => {
  it.each([
    ["initiative", "active", false, "Active", "text-tone-blue"],
    ["initiative", "planned", false, "Planned", "text-tone-gray"],
    ["initiative", "completed", false, "Completed", "text-tone-green"],
    ["project", "started", false, "Started", "text-tone-blue"],
    ["project", "canceled", false, "Canceled", "text-tone-gray"],
    ["milestone", "in-progress", false, "In progress", "text-tone-blue"],
    ["milestone", "not-started", false, "Not started", "text-tone-gray"],
    ["milestone", "completed", false, "Completed", "text-tone-green"],
    // a ticket says what its board says: grey until begun, blue while being worked on, green when done
    ["ticket", "to-do", false, "To Do", "text-tone-gray"],
    ["ticket", "in-progress", false, "In Progress", "text-tone-blue"],
    ["ticket", "in-review", false, "In Review", "text-tone-blue"],
    ["ticket", "done", false, "Done", "text-tone-green"],
    ["ticket", "canceled", false, "Canceled", "text-tone-gray"],
  ] as const)(
    "$kind $status reads $word, its dot in $tone",
    (kind, status, archived, word, tone) => {
      const { container } = render(
        <WorkStatus kind={kind} status={status} archived={archived} />,
      );
      expect(screen.getByText(word)).toBeInTheDocument();
      const svg = icon(container);
      expect(svg).toHaveClass(tone);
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
  });
});

describe("WorkHealth", () => {
  it.each([
    ["on-track", "On track", "text-tone-green"],
    ["at-risk", "At risk", "text-tone-amber"],
    ["off-track", "Off track", "text-tone-red"],
  ] as const)("%s reads %s, word and dot in its tone", (health, word, tone) => {
    const { container } = render(<WorkHealth health={health} />);
    expect(screen.getByText(word)).toHaveClass(tone);
    expect(icon(container)).toHaveClass(tone);
  });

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
