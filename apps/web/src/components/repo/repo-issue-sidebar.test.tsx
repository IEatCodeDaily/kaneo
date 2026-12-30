import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RepoIssueSidebar } from "@/components/repo/repo-detail-management";

vi.mock("@/components/repo/repo-task-links", () => ({ default: () => null }));
vi.mock("@/hooks/queries/repo/use-get-repo-github-metadata", () => ({
  default: () => ({ data: undefined, isLoading: false }),
}));

afterEach(cleanup);

describe("RepoIssueSidebar", () => {
  // The labels column is nullable, and some mirrored items have no list stored.
  it.each(["issue", "pull-request"] as const)(
    "renders an %s stored without labels",
    (kind) => {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <RepoIssueSidebar
            body={null}
            kind={kind}
            labels={null}
            number={1}
            organizationId="org-1"
            repoId="repo-1"
            state="open"
            title="Old item"
          />
        </QueryClientProvider>,
      );
      expect(screen.getByText("None yet")).toBeTruthy();
      expect(screen.getByText("No assignees")).toBeTruthy();
    },
  );
});
