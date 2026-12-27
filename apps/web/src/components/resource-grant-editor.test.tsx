import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/fetchers/get-api-url", () => ({
  getApiUrl: (path: string) => `/api/${path}`,
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    organization: {
      listTeams: async () => ({ data: [{ id: "t-1", name: "Platform" }] }),
      listMembers: async () => ({ data: { members: [] } }),
    },
  },
}));

import { ResourceGrantEditor } from "./resource-grant-editor";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["board", "repo"] as const)(
  "marks the lists of every team as changed when access to a %s changes",
  async (resourceType) => {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        url.endsWith("org-privilege")
          ? { orgPrivilege: null }
          : [{ id: "g-1", userId: null, teamId: "t-1", privilege: "view" }],
      ),
    );
    const client = new QueryClient();
    const list = [`${resourceType}s`, "org-1", "t-1"];
    client.setQueryData(list, []);
    render(
      <QueryClientProvider client={client}>
        <ResourceGrantEditor
          organizationId="org-1"
          resourceId="r-1"
          resourceType={resourceType}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove access" }),
    );
    await waitFor(() =>
      expect(client.getQueryState(list)?.isInvalidated).toBe(true),
    );
  },
);
