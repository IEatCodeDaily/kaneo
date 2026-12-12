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
// inside it as outside presses. Escape is captured at the document while the
// popup is open and replayed pre-cancelled, so Base UI's own dismissal
// closes the picker before the SDK overlay beneath it sees the key. Only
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
      const onEscape = (event: KeyboardEvent) => {
        if (event.key !== "Escape") {
          return;
        }
        // Skip our own replay below, or it would re-enter this handler
        // until the stack gives out.
        if ((event as { sdkSurfaceReplay?: boolean }).sdkSurfaceReplay) {
          return;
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
      const host =
        (el.closest("[data-slot$='-positioner']") as HTMLElement | null) ?? el;
      try {
        // Kill the UA popover stylesheet's margin:auto; the inline left/top
        // and size from Base UI keep governing the box.
        host.style.margin = "0";
        host.setAttribute("popover", "manual");
        host.showPopover();
      } catch {}
      const release = bindPersistentLayer(host);
      document.addEventListener("keydown", onEscape, true);
      return () => {
        release();
        document.removeEventListener("keydown", onEscape, true);
        try {
          host.hidePopover();
        } catch {}
      };
    },
    [nested],
  );
}
