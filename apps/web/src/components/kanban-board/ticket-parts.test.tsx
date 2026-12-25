import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TaskFlagBadges from "@/components/flag/task-flag-badges";
import TaskAssigneeAvatar from "@/components/task/task-assignee-avatar";
import TaskDueDateBadge from "@/components/task/task-due-date-badge";
import type { TaskFlag } from "@/fetchers/flag/get-task-flags";
import { getPriorityIcon } from "@/lib/priority";
import type Task from "@/types/task";
import TaskCardLabels from "./task-labels";

/**
 * The parts every ticket line and card is built from (KFL-448). They are plain
 * text and glyphs: a box round each fact is what made the board read as noise.
 */

afterEach(cleanup);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { target?: string }) =>
      values?.target ? `Flagged to ${values.target}` : key,
  }),
}));

const boxed = (element: Element) =>
  element.className
    .split(/\s+/)
    .filter((name) => /^(border|bg-|shadow|p[xy]?-)/.test(name));

const bars = (priority: string) => {
  const { container } = render(getPriorityIcon(priority));
  const rects = [...container.querySelectorAll("rect")];
  const on = rects.filter((rect) => !rect.hasAttribute("opacity")).length;
  cleanup();
  return [on, rects.length];
};

describe("ticket parts", () => {
  it("draws priority as signal bars, one more per step", () => {
    expect(bars("low")).toEqual([1, 3]);
    expect(bars("medium")).toEqual([2, 3]);
    expect(bars("high")).toEqual([3, 3]);
    expect(bars("no-priority")).toEqual([0, 3]);
    expect(bars("")).toEqual([0, 3]);
  });

  it("gives urgent its own shape, not a fourth bar", () => {
    expect(bars("urgent")).toEqual([1, 1]);
  });

  it("shows a label as a dot and its name, without a box", () => {
    render(
      <TaskCardLabels labels={[{ id: "l1", name: "bug", color: "red" }]} />,
    );
    const label = screen.getByText("bug").parentElement as HTMLElement;
    expect(boxed(label)).toEqual([]);
  });

  it("shows a due date without a box and still says when it is late", () => {
    render(<TaskDueDateBadge dueDate="2020-01-05T00:00:00.000Z" />);
    const due = screen.getByTestId("task-due-date");
    expect(boxed(due)).toEqual([]);
    expect(due).toHaveAttribute("data-due-state", "overdue");
    expect(due).toHaveClass("text-destructive-foreground");
  });

  it("shows a flag as an icon that keeps the flag's name and target", () => {
    render(
      <TaskFlagBadges
        flags={[
          {
            id: "f1",
            flagTypeName: "Blocked",
            flagTypeColor: "#e5484d",
            targetUserName: "Raka",
          } as TaskFlag,
          {
            id: "f2",
            flagTypeName: "Old",
            resolvedAt: "2026-01-01",
          } as TaskFlag,
        ]}
      />,
    );
    const flags = screen.getAllByRole("img");
    expect(flags).toHaveLength(1);
    expect(flags[0]).toHaveAccessibleName("Blocked: Flagged to Raka");
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("marks a ticket nobody owns with a dashed ring, not a question mark", () => {
    render(<TaskAssigneeAvatar task={{ userId: null } as unknown as Task} />);
    const none = screen.getByTestId("task-assignee-unassigned");
    expect(none).toHaveClass("border-dashed");
    expect(none).not.toHaveTextContent("?");
    expect(none).toHaveAccessibleName("tasks:assignee.unassigned");
    expect(none).toHaveClass("text-warning-foreground");
  });

  it("does not warn about a finished ticket nobody owns", () => {
    render(
      <TaskAssigneeAvatar
        task={{ userId: null, status: "done" } as unknown as Task}
      />,
    );
    const none = screen.getByTestId("task-assignee-unassigned");
    expect(none).toHaveClass("border-dashed", "text-muted-foreground");
    expect(none).not.toHaveClass("text-warning-foreground");
  });
});
