import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavItem } from "./nav-layout";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: { name?: string }) =>
      [key.split(".").at(-1), values?.name?.split(".").at(-1)]
        .filter(Boolean)
        .join(" "),
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/queries/organization/use-active-organization", () => ({
  default: () => ({ data: { id: "org-1", slug: "acme" } }),
}));

import { CustomizeSidebarButton } from "./customize-sidebar-dialog";

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
let saved: NavItem[] | null;
let puts: Array<NavItem[] | null>;
let onGet: () => Promise<Response>;
let onPut: (items: NavItem[] | null) => Promise<Response>;

beforeEach(() => {
  saved = [
    { key: "digest", hidden: true },
    { key: "recent", hidden: true },
  ];
  puts = [];
  onGet = async () => answer({ me: saved, teams: {} });
  onPut = async (items) => {
    saved = items;
    return answer(items);
  };
  vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
    if (init?.method !== "PUT") return onGet();
    const { items } = JSON.parse(String(init.body));
    puts.push(items);
    return onPut(items);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (workEnabled = false) => {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CustomizeSidebarButton workEnabled={workEnabled} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "customizeSidebar" }));
  await screen.findByRole("dialog");
};
const toggle = (name: string) =>
  screen.getByRole("switch", { name: `showItem ${name}` });
const usable = (name: string) =>
  waitFor(() => expect(toggle(name)).not.toHaveAttribute("data-disabled"));
const hidden = (items: NavItem[] | null) =>
  items?.filter((item) => item.hidden).map((item) => item.key);

describe("Customize sidebar", () => {
  it("lists only pages the organization has, and keeps the others' settings", async () => {
    await open();
    await usable("inbox");
    expect(screen.getAllByRole("switch")).toHaveLength(4);
    fireEvent.click(toggle("inbox"));
    await waitFor(() => expect(puts).toHaveLength(1));
    // Digest is switched off here; its saved "hidden" must survive.
    expect(hidden(puts[0])?.sort()).toEqual(["digest", "inbox", "recent"]);
  });

  it("hides the handle of a page that has nowhere to move", async () => {
    await open();
    await usable("inbox");
    const handle = (name: string) =>
      screen.getByRole("button", { name: `reorderItem ${name}` });
    expect(handle("recent")).toHaveClass("invisible");
    expect(handle("inbox")).not.toHaveClass("invisible");
  });

  it("changes nothing until the saved layout is loaded", async () => {
    onGet = async () => answer("down", 500);
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent("loadFailed");
    fireEvent.click(toggle("inbox"));
    fireEvent.click(screen.getByRole("button", { name: "resetToDefault" }));
    expect(puts).toEqual([]);
  });

  it("keeps both of two quick changes, sent one after the other", async () => {
    let release = () => {};
    onPut = (items) =>
      new Promise((resolve) => {
        release = () => {
          saved = items;
          resolve(answer(items));
        };
      });
    await open(true);
    await usable("inbox");
    fireEvent.click(toggle("inbox"));
    await waitFor(() =>
      expect(toggle("inbox")).toHaveAttribute("aria-checked", "false"),
    );
    fireEvent.click(toggle("overview"));
    await waitFor(() =>
      expect(toggle("overview")).toHaveAttribute("aria-checked", "false"),
    );
    expect(puts).toHaveLength(1);
    release();
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(toggle("overview")).toHaveAttribute("aria-checked", "false");
    release();
    await waitFor(() =>
      expect(hidden(saved)?.sort()).toEqual([
        "digest",
        "inbox",
        "overview",
        "recent",
      ]),
    );
  });

  it("puts a refused change back and says so", async () => {
    onPut = async () => answer("no", 500);
    await open();
    await usable("inbox");
    fireEvent.click(toggle("inbox"));
    expect(await screen.findByRole("alert")).toHaveTextContent("saveFailed");
    expect(toggle("inbox")).toHaveAttribute("aria-checked", "true");
  });
});
