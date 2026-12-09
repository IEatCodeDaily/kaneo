import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// S2 (KFL-423): the frozen "socket-driven refetch of every Work query" (spec
// section 3, the gap at use-user-websocket.ts:104-107): a project push that names
// an organization invalidates ["work", organizationId]; one that does not, does
// not. No test named it at the pin.
// NOTE for the chair: S2 leaves this hook alone, so the test pins today's
// behaviour and is expected GREEN on today's code (a characterization test).
vi.mock("@kaneo/libs", () => ({ windowId: "test-window-id" }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u1" } } }) },
}));

/** A stand-in socket that lets a test push a message through the hook's handler. */
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }
  send() {}
  close() {}
  addEventListener() {}
}

import { useUserWebSocket } from "./use-user-websocket";

function mount() {
  const client = new QueryClient();
  const spy = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useUserWebSocket(), { wrapper });
  const push = (message: object) =>
    FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify(message) });
  const keys = () => spy.mock.calls.map(([filters]) => filters?.queryKey);
  return { hook, push, keys };
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubEnv("VITE_API_URL", "http://localhost:1337");
  vi.stubGlobal("WebSocket", FakeWebSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("useUserWebSocket: the Work queries", () => {
  it.each([
    "PROJECT_CREATED",
    "PROJECT_UPDATED",
    "PROJECT_ARCHIVED",
    "PROJECT_UPDATE_CREATED",
  ])(
    "a %s push with an organizationId invalidates the Work queries",
    (type) => {
      const { hook, push, keys } = mount();
      push({ type, projectId: "p1", organizationId: "o1" });
      expect(keys()).toContainEqual(["work", "o1"]);
      hook.unmount();
    },
  );

  it("a project push with an organizationId invalidates the Work queries", () => {
    const { hook, push, keys } = mount();
    push({ type: "PROJECT_UPDATED", projectId: "p1", organizationId: "o1" });
    expect(keys()).toContainEqual(["work", "o1"]);
    // the project's own queries go with it
    expect(keys()).toContainEqual(["project", "p1"]);
    hook.unmount();
  });

  it("a project push without an organizationId leaves the Work queries alone", () => {
    const { hook, push, keys } = mount();
    push({ type: "PROJECT_UPDATED", projectId: "p1" });
    expect(keys().some((key) => key?.[0] === "work")).toBe(false);
    hook.unmount();
  });

  it("an initiative push invalidates only its own organization's Work queries", () => {
    const { hook, push, keys } = mount();
    push({ type: "INITIATIVE_CHANGED", organizationId: "o2" });
    expect(keys()).toContainEqual(["work", "o2"]);
    expect(keys()).not.toContainEqual(["work", "o1"]);
    hook.unmount();
  });
});
