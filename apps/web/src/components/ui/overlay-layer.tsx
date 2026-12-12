"use client";

import type { RenderProp } from "@ui-sdk/react/primitive";
import * as React from "react";
import { renderWithSlot } from "@/components/ui/render-element";

type OverlayLayerNode = {
  depth: () => number;
  register: (child: OverlayLayerNode) => () => void;
  subscribe: (listener: () => void) => () => void;
};

function createOverlayLayerNode(): OverlayLayerNode {
  const children = new Set<OverlayLayerNode>();
  const listeners = new Set<() => void>();
  const childSubscriptions = new Map<OverlayLayerNode, () => void>();
  let depth = 0;

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const recalculate = () => {
    const next = children.size
      ? Math.max(...[...children].map((child) => child.depth() + 1))
      : 0;
    if (next !== depth) {
      depth = next;
      emit();
    }
  };

  return {
    depth: () => depth,
    register(child) {
      children.add(child);
      childSubscriptions.set(child, child.subscribe(recalculate));
      recalculate();
      return () => {
        childSubscriptions.get(child)?.();
        childSubscriptions.delete(child);
        children.delete(child);
        recalculate();
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function overlayContainer(
  container?: Element | DocumentFragment | null,
): Element | DocumentFragment | undefined {
  return (
    container ?? (typeof document === "undefined" ? undefined : document.body)
  );
}

const OverlayLayerContext = React.createContext<OverlayLayerNode | null>(null);

export function useOverlayPopupLayer() {
  const parent = React.useContext(OverlayLayerContext);
  const nodeRef = React.useRef<OverlayLayerNode | null>(null);
  nodeRef.current ??= createOverlayLayerNode();
  const node = nodeRef.current;
  const stack = React.useSyncExternalStore(
    node.subscribe,
    node.depth,
    node.depth,
  );
  const [ready, setReady] = React.useState(parent === null);

  // A nested overlay that is already open in the parent overlay's first commit
  // must bind after it. Otherwise passive-effect order can put the parent on
  // top of the SDK layer stack and Escape would close the wrong overlay.
  React.useEffect(() => {
    if (parent === null || ready) {
      return;
    }
    const timer = setTimeout(() => setReady(true), 0);
    return () => clearTimeout(timer);
  }, [parent, ready]);

  return {
    nested: parent !== null,
    node,
    parent,
    ready,
    stack,
  };
}

export function OverlayLayerScope({
  children,
  node,
  parent,
}: {
  children: React.ReactNode;
  node: OverlayLayerNode;
  parent: OverlayLayerNode | null;
}) {
  React.useEffect(() => parent?.register(node), [node, parent]);
  return (
    <OverlayLayerContext.Provider value={node}>
      {children}
    </OverlayLayerContext.Provider>
  );
}

// The SDK only relates nested dialogs through their trigger. Kaneo also opens
// pickers imperatively inside sheets and dialogs, so the wrapper keeps the
// incumbent nested-open state itself. Use a private custom property because
// the SDK owns --dialog-stack imperatively on the same element.
export function renderOverlayPopup<State>(
  slot: string,
  render: RenderProp<State> | undefined,
  layer: { nested: boolean; stack: number },
): RenderProp<State> {
  const base = renderWithSlot(slot, render);
  return (props, state) => {
    const next = { ...props } as Record<string, unknown>;
    if (layer.nested) {
      next["data-nested"] = "";
    }
    if (layer.stack > 0) {
      next["data-nested-open"] = "";
    }
    next.style = {
      ...(props.style as React.CSSProperties | undefined),
      "--kaneo-dialog-stack": String(layer.stack),
    } as React.CSSProperties;
    const call = base as (
      p: Record<string, unknown>,
      s: State,
    ) => React.ReactElement;
    return call(next, state);
  };
}

// A picker rendered inside an SDK overlay would take presses and Escape as
// the overlay's own outside presses: the overlay's content host is a native
// top-layer popover, and a picker the SDK portals to the body is not part of
// it. While the picker's content element is open, the wrapper registers it
// as a persistent SDK layer, which exempts it from the overlay's inert and
// outside-press treatment (and the SDK raises it above later surfaces).
//
// The SDK re-raises persistent layers above every top-layer surface that
// opens later, so a surface opened after this picker (the command palette,
// a dialog, a sheet) would otherwise paint — and take presses and Escape —
// ABOVE it. While such a surface is open, suspend the picker: click its
// trigger, which closes it through the SDK's own state machine (a UA
// hidePopover would desync the SDK — it syncs closed and tears the popup
// down). When the last covering surface closes, the shared watcher clicks
// the trigger again and the SDK reopens the picker fresh. Escape belongs to
// the SDK's layer stack, which dismisses surfaces in reverse-open order;
// the wrapper only parks focus in the popup on open so the stack takes the
// key, and never arbitrates it. Only reach for this from popup wrappers
// (popover/menu/select/…), not from feature components.

type SurfaceEntry = {
  // The content element of the CURRENT open cycle. While suspended the SDK
  // may unmount it; the entry survives keyed by the anchor.
  el: HTMLElement | null;
  anchor: HTMLElement | null;
  shownAt: number;
  suspended: boolean;
  foreign: Map<Element, number>;
};

const surfaces = new Set<SurfaceEntry>();
let sharedRelease: (() => void) | null = null;

function isPositioner(target: Element): boolean {
  try {
    return target.matches("[data-slot$='-positioner']");
  } catch {
    return false;
  }
}

function isTransient(target: Element): boolean {
  // Wave-6 moved toasts onto the SDK, and the SDK re-raises persistent
  // layers (the toast region) above every popup that opens. A toast is
  // transient and non-modal: it covers nothing and owns no Escape.
  try {
    return target.matches('[data-slot="toast-region"]');
  } catch {
    return true;
  }
}

// The anchor resolves only once the SDK has assigned the pair's ids, which
// can happen after the content element mounts — so callers resolve lazily
// and cache on the entry.
function resolveAnchor(entry: SurfaceEntry): HTMLElement | null {
  if (entry.anchor?.isConnected) {
    return entry.anchor;
  }
  const el = entry.el;
  if (!el?.id) {
    return null;
  }
  const anchor = document.querySelector(
    `[aria-controls="${CSS.escape(el.id)}"]`,
  );
  if (anchor instanceof HTMLElement && anchor.isConnected) {
    entry.anchor = anchor;
    return anchor;
  }
  return null;
}

// The SDK trigger toggles on a pointer press; a bare click does not reach
// its press handling and a trailing click would toggle a second time.
function pressTrigger(anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  const base = {
    bubbles: true,
    cancelable: true,
    clientX: Math.round(rect.left + rect.width / 2),
    clientY: Math.round(rect.top + rect.height / 2),
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
  };
  anchor.dispatchEvent(new PointerEvent("pointerdown", { ...base, buttons: 1 }));
  anchor.dispatchEvent(new PointerEvent("pointerup", { ...base, buttons: 0 }));
}

function suspend(entry: SurfaceEntry): void {
  console.log("[ovl] suspend");
  if (!entry.el) {
    return;
  }
  entry.suspended = true;
  // Drop the picker out of the top layer directly — synthesizing a press on
  // the trigger would dismiss the very surface that is opening above us.
  // The SDK observes the toggle and syncs its own state closed; the shared
  // watcher brings the picker back with a press once the surface closes.
  entry.el.hidePopover();
}

function restore(entry: SurfaceEntry): void {
  // The shared watcher's observer path fires on every DOM mutation, the
  // palette's open-cycle mutations included — and a synthesized press on the
  // trigger dismisses the very surface that is opening above us (measured:
  // the command palette died mid-open). Only restore when nothing foreign is
  // connected; the toggle-close caller double-checks, harmlessly.
  if (!entry.suspended || covering(entry)) {
    return;
  }
  console.log("[ovl] restore");
  const anchor = resolveAnchor(entry);
  if (!anchor) {
    return;
  }
  entry.suspended = false;
  pressTrigger(anchor);
}

function covering(entry: SurfaceEntry): boolean {
  for (const opened of entry.foreign.keys()) {
    if (opened.isConnected && !isPositioner(opened)) {
      return true;
    }
  }
  return false;
}

function prune(entry: SurfaceEntry): void {
  for (const opened of entry.foreign.keys()) {
    if (!opened.isConnected) {
      entry.foreign.delete(opened);
    }
  }
}

function ensureSharedWatcher(): void {
  sharedRelease ??= (() => {
    const onToggle = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const state = (event as { newState?: string }).newState;
      console.log("[ovl] toggle", state, target.getAttribute?.("data-slot"));
      for (const entry of surfaces) {
        if (target === entry.el || (entry.el && entry.el.contains(target))) {
          if (state === "open" && !entry.suspended) {
            entry.shownAt = event.timeStamp;
          }
          continue;
        }
        if (isTransient(target)) {
          continue;
        }
        let popover = false;
        try {
          // A dialog's backdrop toggles open before its popup; suspending on
          // the backdrop would dismiss the surface mid-open through the
          // press it synthesizes. The popup's own toggle follows and drives
          // the suspension.
          popover =
            !target.matches('[data-slot$="-backdrop"]') &&
            target.matches("[popover]");
        } catch {}
        if (!popover) {
          continue;
        }
        if (state === "open") {
          entry.foreign.set(target, event.timeStamp);
          if (
            !entry.suspended &&
            entry.el?.isConnected &&
            !isPositioner(target) &&
            (() => {
              try {
                return entry.el.matches(":popover-open");
              } catch {
                return false;
              }
            })()
          ) {
            suspend(entry);
          }
          continue;
        }
        entry.foreign.delete(target);
        if (
          entry.suspended &&
          !entry.el?.isConnected &&
          !covering(entry)
        ) {
          restore(entry);
        }
      }
    };
    document.addEventListener("toggle", onToggle, true);
    // A closing surface can unmount instead of toggling closed (Chrome only
    // toggles showPopover/hidePopover), so suspension release also rides
    // DOM mutations.
    const observer = new MutationObserver(() => {
      for (const entry of surfaces) {
        if (entry.suspended) {
          prune(entry);
          restore(entry);
        }
      }
    });
    observer.observe(document, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("toggle", onToggle, true);
      observer.disconnect();
    };
  })();
}

export function useOverlayPopupSurface<
  T extends HTMLElement = HTMLElement,
>() {
  const nested = React.useContext(OverlayLayerContext) !== null;
  return React.useCallback(
    (el: T | null) => {
      if (!nested || !el) {
        return;
      }
      ensureSharedWatcher();
      // Reuse the entry from a previous open cycle of this anchor (the SDK
      // tears the popup down between cycles; the anchor survives). The
      // anchor may not be resolvable yet on a first-ever mount — the entry
      // is then per-cycle and the anchor resolves lazily at suspend time.
      const anchor = el.id
        ? document.querySelector(`[aria-controls="${CSS.escape(el.id)}"]`)
        : null;
      let entry: SurfaceEntry | undefined;
      if (anchor instanceof HTMLElement) {
        for (const candidate of surfaces) {
          if (candidate.anchor === anchor) {
            entry = candidate;
            break;
          }
        }
      }
      if (!entry) {
        entry = {
          el: null,
          anchor: anchor instanceof HTMLElement ? anchor : null,
          shownAt: Number.NEGATIVE_INFINITY,
          suspended: false,
          foreign: new Map<Element, number>(),
        };
        surfaces.add(entry);
      }
      entry.el = el;
      const deactivate = () => {
        // An open picker that unmounts is simply gone; a suspended one is
        // left to the shared watcher (the element is expected to be gone).
        if (entry && entry.el === el) {
          entry.el = null;
        }
        if (entry && !entry.suspended) {
          surfaces.delete(entry);
        }
      };
      const elevate = () => {
        // The SDK's layer stack takes Escape only while focus sits inside
        // the popup (its takesEscape); the incumbent popups kept focus on
        // the trigger and were dismissed document-wide. Park focus in the
        // popup so the SDK's own reverse-open Escape order governs the
        // elevated picker.
        if (!el.contains(document.activeElement)) {
          el.focus({ preventScroll: true });
        }
      };
      elevate();
      return () => {
        deactivate();
      };
    },
    [nested],
  );
}
