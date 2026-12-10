// jsdom has no Web Animations API. The UI SDK reads `getAnimations()` to wait
// for exit animations before it unmounts or hides a part; with none running
// that is an empty list, which is what a browser returns for an unanimated
// node. The SDK's modal scroll lock (a modal Menu, after paint) also calls
// `CSS.supports`, which jsdom lacks; an unhandled throw there fails the run.
// Import this per test file, only where SDK parts render: Base UI reads
// the same method, and a global stub changes when its dialogs unmount.
if (
  typeof Element !== "undefined" &&
  typeof Element.prototype.getAnimations !== "function"
) {
  Element.prototype.getAnimations = () => [];
}

if (typeof CSS === "undefined" || typeof CSS.supports !== "function") {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { supports: () => false },
  });
}
