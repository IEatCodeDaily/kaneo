"use client";

import { bindPersistentLayer } from "@ui-sdk/core";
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

// A Base UI popup rendered inside an SDK overlay would paint — and take
// presses — beneath the overlay: the overlay's content host is a native
// top-layer popover, and body-level popups always paint under the top layer
// no matter their z-index. While the popup element is mounted, elevate it
// into the top layer above the overlay and register it as a persistent
// layer, which keeps the overlay from inerting it and from treating presses
// inside it as outside presses.
//
// The SDK re-raises persistent layers above every top-layer surface that
// opens later, so a surface opened after this popup (the command palette,
// another dialog or sheet) would otherwise paint — and take presses and
// Escape — UNDER it. While such a surface is open, suspend the elevation
// (drop the popup out of the top layer) and restore it when the last of
// those surfaces closes. Escape is captured at the document only while this
// popup is the newest open top-layer surface, and replayed pre-cancelled, so
// Base UI's own dismissal closes the picker before the SDK overlay beneath
// it sees the key; when a later surface is open the key is left alone and
// the SDK layer stack closes that surface first (reverse-open order). Only
// reach for this from popup wrappers (popover/menu/select/…), not from
// feature components. The wrapper components render (closed) with the
// overlay, so this must attach per popup element, not per component mount.
export function useOverlayPopupSurface<
  T extends HTMLElement = HTMLDivElement,
>() {
  const nested = React.useContext(OverlayLayerContext) !== null;
  return React.useCallback(
    (el: T | null) => {
      if (!nested || !el) {
        return;
      }
      const host =
        (el.closest("[data-slot$='-positioner']") as HTMLElement | null) ?? el;
      // jsdom has no top layer, and :popover-open as a selector can throw.
      const elevated = () => {
        try {
          return host.matches(":popover-open");
        } catch {
          return false;
        }
      };
      const isPositioner = (target: Element) => {
        try {
          return target.matches("[data-slot$='-positioner']");
        } catch {
          return false;
        }
      };
      // Time this surface last entered the top layer on purpose (bind or
      // restore), plus the foreign popovers currently open with their open
      // times. A foreign popover newer than us outranks us; only full SDK
      // surfaces (sheets, dialogs, the palette — anything that is not
      // another picker positioner) also cover us while open, so those
      // suspend the elevation until the last of them closes.
      let shownAt = Number.NEGATIVE_INFINITY;
      let suspended = false;
      const foreign = new Map<Element, number>();
      // Closing a surface by unmounting it fires no toggle event (Chrome
      // only toggles showPopover/hidePopover), so dropped entries are
      // pruned by disconnect before every decision.
      const prune = () => {
        for (const opened of foreign.keys()) {
          if (!opened.isConnected) {
            foreign.delete(opened);
          }
        }
      };
      const covering = () => {
        for (const opened of foreign.keys()) {
          if (opened.isConnected && !isPositioner(opened)) {
            return true;
          }
        }
        return false;
      };
      const restore = () => {
        if (!suspended || covering()) {
          return;
        }
        suspended = false;
        try {
          host.showPopover();
        } catch {}
      };
      const observer = new MutationObserver(() => {
        if (!suspended) {
          return;
        }
        prune();
        restore();
      });
      observer.observe(document, { childList: true, subtree: true });
      const onToggle = (event: Event) => {
        const target = event.target;
        if (!(target instanceof Element)) {
          return;
        }
        if (target === host || host.contains(target)) {
          const state = (event as { newState?: string }).newState;
          if (state === "open" && !suspended) {
            shownAt = event.timeStamp;
          }
          return;
        }
        try {
          if (!target.matches("[popover]")) {
            return;
          }
        } catch {
          return;
        }
        if ((event as { newState?: string }).newState === "open") {
          foreign.set(target, event.timeStamp);
          if (!isPositioner(target) && !suspended && elevated()) {
            suspended = true;
            try {
              host.hidePopover();
            } catch {}
          }
          return;
        }
        foreign.delete(target);
        restore();
      };
      const onEscape = (event: KeyboardEvent) => {
        if (event.key !== "Escape") {
          return;
        }
        // Skip our own replay below, or it would re-enter this handler
        // until the stack gives out.
        if ((event as { sdkSurfaceReplay?: boolean }).sdkSurfaceReplay) {
          return;
        }
        // A surface opened after us owns Escape while it is open.
        prune();
        if (!elevated()) {
          if (!suspended) {
            return;
          }
          // While suspended the covering surface must close alone, but Base
          // UI's own document-level Escape dismissal ignores
          // defaultPrevented, so any yielded key would close this popup
          // alongside it. Stop the real key and dismiss the covering
          // surface through the SDK's outside-press path instead: a
          // synthetic press on this popup's anchor. The SDK (whose
          // window-capture press listener predates the guard below) then
          // dismisses exactly the surfaces above the anchor's layer, while
          // the guard keeps the synthetic press away from Base UI and the
          // app.
          event.preventDefault();
          event.stopPropagation();
          const anchor = el.id
            ? document.querySelector(`[aria-controls="${CSS.escape(el.id)}"]`)
            : null;
          if (!(anchor instanceof HTMLElement) || !anchor.isConnected) {
            return;
          }
          const rect = anchor.getBoundingClientRect();
          const guard = (press: Event) => {
            press.stopImmediatePropagation();
          };
          window.addEventListener("pointerdown", guard, true);
          window.addEventListener("pointerup", guard, true);
          try {
            for (const type of ["pointerdown", "pointerup"]) {
              anchor.dispatchEvent(
                new PointerEvent(type, {
                  bubbles: true,
                  cancelable: true,
                  clientX: Math.round(rect.left + rect.width / 2),
                  clientY: Math.round(rect.top + rect.height / 2),
                  isPrimary: true,
                  pointerId: 1,
                  pointerType: "mouse",
                  button: 0,
                  buttons: type === "pointerdown" ? 1 : 0,
                }),
              );
            }
          } finally {
            window.removeEventListener("pointerdown", guard, true);
            window.removeEventListener("pointerup", guard, true);
          }
          return;
        }
        for (const openedAt of foreign.values()) {
          if (openedAt > shownAt) {
            return;
          }
        }
        event.stopPropagation();
        const replay = new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        });
        // Pre-cancelled: the SDK layer stack ignores an already-defaulted
        // Escape, Base UI's dismissal does not, so only the picker closes.
        replay.preventDefault();
        (replay as { sdkSurfaceReplay?: boolean }).sdkSurfaceReplay = true;
        el.dispatchEvent(replay);
      };
      // Elevate the positioner, not the popup: it carries floating-ui's
      // inline viewport coordinates, which stay valid when the element is
      // hoisted into the top layer. Hoisting the popup itself re-anchors it
      // at the viewport origin and destroys the placement.
      try {
        // Kill the UA popover stylesheet's margin:auto; the inline left/top
        // and size from Base UI keep governing the box.
        host.style.margin = "0";
        host.setAttribute("popover", "manual");
        host.showPopover();
      } catch {}
      // Watch toggles before the SDK's own persistent-layer watcher binds,
      // so a surface opened later sees the elevation already suspended and
      // skips its re-raise of this popup.
      document.addEventListener("toggle", onToggle, true);
      const release = bindPersistentLayer(host);
      document.addEventListener("keydown", onEscape, true);
      return () => {
        release();
        observer.disconnect();
        document.removeEventListener("toggle", onToggle, true);
        document.removeEventListener("keydown", onEscape, true);
        try {
          host.hidePopover();
        } catch {}
      };
    },
    [nested],
  );
}
