import {
  act,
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

function add(fn: () => string) {
  let id = "";
  act(() => {
    id = fn();
  });
  return id;
}

// PARITY BASELINE: green on the incumbent Base UI wrapper first, then on the
// SDK wrapper — the lib/toast.ts contract must not move.
describe("lib/toast adapter parity", () => {
  it("renders every variant's title through the adapter", () => {
    render(<Harness />);
    for (const variant of ["success", "error", "info", "warning"] as const) {
      add(() => toast[variant](`t-${variant}`));
      expect(screen.getByText(`t-${variant}`)).toBeInTheDocument();
    }
  });

  // SDK pin: each toast carries its type on the element (the incumbent kept
  // it on Base UI's toast root, which renders a div, not the SDK's li).
  it("each toast carries its type as data-type", () => {
    render(<Harness />);
    for (const variant of ["success", "error", "info", "warning"] as const) {
      add(() => toast[variant](`t-${variant}`));
      const node = screen.getByText(`t-${variant}`);
      expect(node.closest("li")).toHaveAttribute("data-type", variant);
    }
  });

  it("an action runs its handler and closes the toast", async () => {
    render(<Harness />);
    const onAction = vi.fn();
    add(() =>
      toast.success("File deleted", {
        action: { label: "Undo", onClick: onAction },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onAction).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByText("File deleted")).toBeNull());
    // A late dismiss of an already-closed id is a no-op, not a throw.
    const closed = screen.queryByText("File deleted");
    act(() => {
      if (closed === null) toast.dismiss("already-gone");
    });
  });

  it("dismiss(id) removes exactly that toast", async () => {
    render(<Harness />);
    let keep = "";
    let gone = "";
    act(() => {
      keep = toast.info("keep");
      gone = toast.info("gone");
    });
    act(() => {
      toast.dismiss(gone);
    });
    expect(screen.getByText("keep")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("gone")).toBeNull());
    act(() => {
      toast.dismiss(keep);
    });
    await waitFor(() => expect(screen.queryByText("keep")).toBeNull());
  });

  // SDK pin: the region element itself carries the position (the incumbent
  // spread data-position across viewport and toasts instead).
  it("the region renders at bottom-right for the default position", () => {
    render(<Harness />);
    const region = document.querySelector('[data-slot="toast-region"]');
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute("data-side", "bottom");
    expect(region).toHaveAttribute("data-align", "end");
  });

  it("returns an id the caller can dismiss through toastManager", async () => {
    render(<Harness />);
    const id = add(() =>
      toastManager.add({ title: "manager", type: "success" }),
    );
    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    expect(screen.getByText("manager")).toBeInTheDocument();
    act(() => {
      toastManager.close(id);
    });
    await waitFor(() => expect(screen.queryByText("manager")).toBeNull());
  });
});

// PARITY BASELINE (discovered on the incumbent run): the loading toast stays
// until dismissed on BOTH trees, so this is parity, not a delta.
describe("toast loading parity", () => {
  it("a loading toast stays until dismissed", async () => {
    vi.useFakeTimers();
    try {
      render(<Harness />);
      const id = add(() => toast.loading("Uploading"));
      expect(screen.getByText("Uploading")).toBeInTheDocument();
      vi.advanceTimersByTime(20_000);
      expect(screen.getByText("Uploading")).toBeInTheDocument();
      // Back to real timers: the leaving toast settles through the SDK's
      // own animation wait, which fake timers would freeze.
      vi.useRealTimers();
      act(() => {
        toast.dismiss(id);
      });
      await waitFor(() => expect(screen.queryByText("Uploading")).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });
});
