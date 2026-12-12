import "@testing-library/jest-dom/vitest";

// jsdom exposes a partial popover API but never puts the element in a real
// top layer; its popover UA rule keeps the part display:none forever, which
// hides every SDK dialog from role queries. Drop the attribute when the SDK
// asks to show it. Its visibility check is also layout-backed, so ordinary
// controls look invisible in jsdom even though a browser would lay them out.
// Approximate the browser contract for style and connection state, without
// pretending hidden or display:none nodes are seen. The incumbent (Base UI)
// never calls these, so the shims are inert on pre-migration trees.
if (typeof HTMLElement !== "undefined") {
  HTMLElement.prototype.showPopover = function showPopover() {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = () => {};
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (!this.isConnected) {
      return false;
    }
    for (let node: Element | null = this; node; node = node.parentElement) {
      if (node.hasAttribute("hidden")) {
        return false;
      }
      const style = node.ownerDocument.defaultView?.getComputedStyle(node);
      if (
        style?.display === "none" ||
        style?.visibility === "hidden" ||
        style?.visibility === "collapse"
      ) {
        return false;
      }
    }
    return true;
  };
}

// The modal implementations lock scroll through CSS containment APIs that
// jsdom does not implement (CSS.supports is called from a post-paint timer;
// an unhandled throw there lands in whichever file runs next).
if (
  typeof window !== "undefined" &&
  typeof window.CSS?.supports !== "function"
) {
  window.CSS = { ...window.CSS, supports: () => true } as typeof CSS;
}

// jsdom has no matchMedia; hooks like useIsMobile (popovers, sidebar) need it.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom lacks two browser APIs the UI SDK popup primitives use. These are
// environment polyfills, not behavior mocks: real browsers expose both.
if (typeof Element !== "undefined") {
  if (!Element.prototype.getAnimations) {
    Element.prototype.getAnimations = () => [];
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
}

// The SDK's modal scroll lock (a modal Menu, after paint) calls CSS.supports;
// jsdom lacks it, so any test that opens a menu and ends before the timer
// fires dies with an unhandled throw in whichever file runs next.
if (typeof CSS === "undefined" || typeof CSS.supports !== "function") {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { supports: () => false },
  });
}

// Same family: @ui-sdk/core's labelsOf calls CSS.escape from a post-open
// timer (form.js) — jsdom lacks it, so the timer kills whichever file is
// running when it lands (uncaught TypeError, exit 1, all tests green).
if (typeof CSS !== "undefined" && typeof CSS.escape !== "function") {
  (CSS as { escape: (value: string) => string }).escape = (value: string) =>
    String(value).replace(/([^a-zA-Z0-9_\u00A0-\uFFFF-])/g, "\\$1");
}

// jsdom hides `[popover]` content but does not implement the popover
// methods. Visibility in this environment follows the primitives' open state
// attributes instead, matching what a browser exposes while the popup is open.
if (typeof document !== "undefined") {
  const style = document.createElement("style");
  style.textContent =
    "[popover][data-open],[popover][data-popup-open]{display:block!important}[data-slot$=popup][data-closed],[data-slot$=content][data-closed]{display:none!important}";
  document.head.appendChild(style);
}
