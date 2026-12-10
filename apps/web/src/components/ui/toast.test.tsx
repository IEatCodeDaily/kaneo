import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
// jsdom has no Web Animations API; the SDK waits on getAnimations() before it
// unmounts a leaving toast.
import "@/test/no-animations";
// The adapter 115 files go through: lib/toast.ts sits on toastManager from
// ./toast, so both sides of the migration are exercised together here.
import { toast } from "@/lib/toast";
import { ToastProvider, toastManager } from "./toast";

afterEach(() => {
  cleanup();
});

function Harness() {
  return (
    <ToastProvider position="bottom-right">
      <div>page</div>
    </ToastProvider>
  );
}

// PARITY BASELINE: green on the incumbent Base UI wrapper first, then on the
// SDK wrapper — the lib/toast.ts contract must not move.
describe("lib/toast adapter parity", () => {
  it("renders title and data-type for every variant", () => {
    render(<Harness />);
    for (const variant of ["success", "error", "info", "warning"] as const) {
      toast[variant](`t-${variant}`);
      const node = screen.getByText(`t-${variant}`);
      expect(node.closest("li")).toHaveAttribute("data-type", variant);
    }
  });

  it("an action runs its handler and closes the toast", async () => {
    render(<Harness />);
    const onAction = vi.fn();
    const id = toast.success("File deleted", {
      action: { label: "Undo", onClick: onAction },
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onAction).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByText("File deleted")).toBeNull());
    // A late dismiss of an already-closed id is a no-op, not a throw.
    toast.dismiss(id);
  });

  it("dismiss(id) removes exactly that toast", async () => {
    render(<Harness />);
    const keep = toast.info("keep");
    const gone = toast.info("gone");
    toast.dismiss(gone);
    expect(screen.getByText("keep")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("gone")).toBeNull());
    toast.dismiss(keep);
    await waitFor(() => expect(screen.queryByText("keep")).toBeNull());
  });

  it("the region renders at bottom-right for the default position", () => {
    render(<Harness />);
    const region = document.querySelector('[data-slot="toast-region"]');
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute("data-side", "bottom");
    expect(region).toHaveAttribute("data-align", "end");
  });

  it("returns an id the caller can dismiss through toastManager", async () => {
    render(<Harness />);
    const id = toastManager.add({ title: "manager", type: "success" });
    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    expect(screen.getByText("manager")).toBeInTheDocument();
    toastManager.close(id);
    await waitFor(() => expect(screen.queryByText("manager")).toBeNull());
  });
});

// SDK pin: the loading toast stays until dismissed (was: timed out like the
// rest). Fails on the incumbent's default timeout; listed in the PR deltas.
describe("toast behavior deltas (SDK)", () => {
  it("a loading toast stays until dismissed", async () => {
    vi.useFakeTimers();
    try {
      render(<Harness />);
      const id = toast.loading("Uploading");
      expect(screen.getByText("Uploading")).toBeInTheDocument();
      vi.advanceTimersByTime(20_000);
      expect(screen.getByText("Uploading")).toBeInTheDocument();
      toast.dismiss(id);
      await waitFor(() => expect(screen.queryByText("Uploading")).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});
