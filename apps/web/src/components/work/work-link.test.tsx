import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  // the real Link needs a router; an anchor that shows where it goes is what the test has to read
  Link: ({
    to,
    params,
    children,
  }: {
    to: string;
    params?: Record<string, string | null>;
    children?: ReactNode;
  }) => (
    <a
      href={`${to}?${Object.entries(params ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join("&")}`}
    >
      {children}
    </a>
  ),
}));

import { WorkLink } from "./work-link";

afterEach(cleanup);

const organizationSlug = "acme";

describe("WorkLink", () => {
  it("opens an initiative and a project at their own pages", () => {
    const { container } = render(
      <>
        <WorkLink
          kind="initiative"
          name="Faster customer onboarding"
          slug="onboarding"
          organizationSlug={organizationSlug}
        />
        <WorkLink
          kind="project"
          name="Installer pilot"
          slug="installer-pilot"
          organizationSlug={organizationSlug}
        />
      </>,
    );
    const [initiative, project] = container.querySelectorAll("a");
    expect(initiative?.getAttribute("href")).toBe(
      "/dashboard/organization/$organizationSlug/initiatives/$initiativeSlug?organizationSlug=acme&initiativeSlug=onboarding",
    );
    expect(project?.getAttribute("href")).toBe(
      "/dashboard/organization/$organizationSlug/projects/$projectSlug?organizationSlug=acme&projectSlug=installer-pilot",
    );
    expect(container.textContent).toBe(
      "Faster customer onboardingInstaller pilot",
    );
  });

  it("opens a milestone at its project and names the project beside it", () => {
    const { container } = render(
      <WorkLink
        kind="milestone"
        name="Signed Windows binaries"
        slug="installer-pilot"
        projectName="Installer pilot"
        organizationSlug={organizationSlug}
      />,
    );
    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toContain(
      "projectSlug=installer-pilot",
    );
    expect(container.textContent).toBe(
      "Signed Windows binaries · Installer pilot",
    );
  });

  it("shows only the name when there is nowhere to go", () => {
    const { container } = render(
      <WorkLink
        kind="milestone"
        name="Signed Windows binaries"
        slug={null}
        projectName="Installer pilot"
        organizationSlug={organizationSlug}
      />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe(
      "Signed Windows binaries · Installer pilot",
    );
  });
});
