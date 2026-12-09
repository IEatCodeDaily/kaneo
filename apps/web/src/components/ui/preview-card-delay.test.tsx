import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@ui-sdk/react/hover-card", () => ({
  HoverCard: ({
    children,
    closeDelay,
    delay,
  }: {
    children?: React.ReactNode;
    closeDelay?: number;
    delay?: number;
  }) => (
    <div
      data-close-delay={String(closeDelay)}
      data-delay={String(delay)}
      data-testid="root-spy"
    >
      {children}
    </div>
  ),
  HoverCardContent: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
  HoverCardTrigger: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

import {
  TASK_PREVIEW_CLOSE_DELAY,
  TASK_PREVIEW_OPEN_DELAY,
} from "@/components/kanban-board/task-hover-preview";
import { HoverCard, HoverCardTrigger } from "@/components/ui/preview-card";

afterEach(() => cleanup());

describe("task hover preview delay (#110)", () => {
  it("uses a snappy open delay constant", () => {
    expect(TASK_PREVIEW_OPEN_DELAY).toBeLessThanOrEqual(150);
    expect(TASK_PREVIEW_CLOSE_DELAY).toBeLessThanOrEqual(150);
  });

  it("maps the legacy root openDelay prop to the UI SDK delay prop", () => {
    render(
      <HoverCard closeDelay={80} openDelay={150}>
        <HoverCardTrigger>hover me</HoverCardTrigger>
      </HoverCard>,
    );

    const root = screen.getByTestId("root-spy");
    expect(root.getAttribute("data-delay")).toBe("150");
    expect(root.getAttribute("data-close-delay")).toBe("80");
  });

  it("does not fall back to the incumbent's 600ms default", () => {
    render(
      <HoverCard
        closeDelay={TASK_PREVIEW_CLOSE_DELAY}
        openDelay={TASK_PREVIEW_OPEN_DELAY}
      >
        <HoverCardTrigger>hover me</HoverCardTrigger>
      </HoverCard>,
    );

    const delay = Number(
      screen.getByTestId("root-spy").getAttribute("data-delay"),
    );
    expect(delay).not.toBe(600);
    expect(delay).toBe(TASK_PREVIEW_OPEN_DELAY);
  });

  it("negative control: forwards undefined when no delay is given", () => {
    render(
      <HoverCard>
        <HoverCardTrigger>hover me</HoverCardTrigger>
      </HoverCard>,
    );

    expect(screen.getByTestId("root-spy").getAttribute("data-delay")).toBe(
      "undefined",
    );
  });
});
