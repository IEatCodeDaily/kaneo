import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BoardPrincipalPicker } from "./board-principal-picker";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock(
  "@/hooks/queries/organization-members/use-get-organization-principals",
  () => ({
    useGetOrganizationPrincipals: () => ({
      data: [{ id: "u-1", name: "Ayu", email: "ayu@acme.test", kind: "user" }],
    }),
  }),
);
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    organization: {
      listTeams: async () => ({ data: [{ id: "t-1", name: "Platform" }] }),
    },
  },
}));

afterEach(cleanup);

function show(props: Partial<Parameters<typeof BoardPrincipalPicker>[0]> = {}) {
  const onChange = vi.fn(async () => undefined);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BoardPrincipalPicker
        canEdit
        emptyLabel="Acme"
        label="Owner"
        onChange={onChange}
        organizationId="org"
        value={{ userId: null, teamId: null }}
        {...props}
      />
    </QueryClientProvider>,
  );
  return onChange;
}

it("picks one team or one person, and can go back to nobody", async () => {
  const onChange = show({ clearable: true });
  const open = () =>
    fireEvent.click(screen.getByRole("button", { name: "Owner: Acme" }));
  open();
  fireEvent.click(await screen.findByTestId("principal-option-team-t-1"));
  expect(onChange).toHaveBeenLastCalledWith({ userId: null, teamId: "t-1" });
  await waitFor(() =>
    expect(screen.queryByTestId("principal-option-team-t-1")).toBeNull(),
  );
  open();
  fireEvent.click(await screen.findByTestId("principal-option-user-u-1"));
  expect(onChange).toHaveBeenLastCalledWith({ userId: "u-1", teamId: null });
  await waitFor(() =>
    expect(screen.queryByTestId("principal-option-user-u-1")).toBeNull(),
  );
  open();
  fireEvent.click(await screen.findByRole("button", { name: /^\?\s*Acme$/ }));
  expect(onChange).toHaveBeenLastCalledWith({ userId: null, teamId: null });
});

it("offers no empty choice when somebody is required", async () => {
  show({ emptyLabel: "Choose who" });
  fireEvent.click(screen.getByRole("button", { name: "Owner: Choose who" }));
  await screen.findByTestId("principal-option-user-u-1");
  expect(
    screen.queryByRole("button", { name: /^\?\s*Choose who$/ }),
  ).toBeNull();
});

it("names a saved team before the list is opened", async () => {
  show({ value: { userId: null, teamId: "t-1" } });
  expect(
    await screen.findByRole("button", { name: "Owner: Platform" }),
  ).toBeInTheDocument();
});
