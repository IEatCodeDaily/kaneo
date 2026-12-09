import { fireEvent, waitFor } from "@testing-library/react";
import { expect } from "vitest";

// Drives one key the way Chromium does: keydown, then the native activation of
// a button (Enter on keydown, Space on keyup) or link (Enter) unless a handler
// prevented it. jsdom fires no click from a key, so tests that claim a keyboard
// result must model it here or they only exercise the handlers.
export function press(element: Element, key: string) {
  const init = { key, bubbles: true, cancelable: true };
  const button = element instanceof HTMLButtonElement;
  const link = element instanceof HTMLAnchorElement;
  const allowedDown = fireEvent.keyDown(element, init);
  if (key === "Enter" && allowedDown && (button || link)) {
    fireEvent.click(element);
  }
  const allowedUp = fireEvent.keyUp(element, init);
  if (key === " " && allowedDown && allowedUp && button) {
    fireEvent.click(element);
  }
}

// Roving focus lands after a state update on some implementations, so assert it
// with a bounded wait rather than a same-tick read.
export function focused(element: Element) {
  return waitFor(() => expect(element).toHaveFocus());
}
