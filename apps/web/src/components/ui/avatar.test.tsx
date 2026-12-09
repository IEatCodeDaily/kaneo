import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Avatar, AvatarFallback, AvatarImage } from "./avatar";

vi.mock("@/fetchers/get-api-url", () => ({
  getApiUrl: (path: string) => `https://api.test/${path}`,
}));

// jsdom never loads images. Both implementations learn the outcome from the
// browser: Base UI from a detached `new Image()`, the SDK from `load`/`error`
// events on the rendered <img>. This driver settles both the same way.
type Probe = {
  src: string;
  complete: boolean;
  naturalWidth: number;
  onload?: () => void;
  onerror?: () => void;
};
const pending: Probe[] = [];
const RealImage = window.Image;

beforeEach(() => {
  pending.length = 0;
  class FakeImage {
    src = "";
    srcset = "";
    complete = false;
    naturalWidth = 0;
    onload?: () => void;
    onerror?: () => void;
    constructor() {
      pending.push(this);
    }
  }
  window.Image = FakeImage as unknown as typeof Image;
});

afterEach(() => {
  cleanup();
  window.Image = RealImage;
});

function settle(outcome: "load" | "error") {
  act(() => {
    for (const probe of pending.splice(0)) {
      if (outcome === "load") {
        probe.complete = true;
        probe.naturalWidth = 8;
        probe.onload?.();
      } else {
        probe.complete = true;
        probe.onerror?.();
      }
    }
    for (const img of document.querySelectorAll("img")) {
      Object.defineProperty(img, "complete", {
        configurable: true,
        value: true,
      });
      Object.defineProperty(img, "naturalWidth", {
        configurable: true,
        value: outcome === "load" ? 8 : 0,
      });
      img.dispatchEvent(new Event(outcome));
    }
  });
}

function fixture(src: string | undefined, alt = "Ada Lovelace") {
  return (
    <Avatar>
      <AvatarImage alt={alt} src={src} />
      <AvatarFallback>AL</AvatarFallback>
    </Avatar>
  );
}

describe("Avatar", () => {
  it("shows the fallback and exposes no image until the picture loads", () => {
    render(fixture("https://img.test/ada.png"));

    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();

    settle("load");

    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toHaveAttribute(
      "src",
      "https://img.test/ada.png",
    );
    expect(screen.queryByText("AL")).toBeNull();
  });

  it("keeps the fallback and exposes no image when the picture fails", () => {
    render(fixture("https://img.test/broken.png"));

    settle("error");

    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("treats an empty src as no picture: fallback, no empty src attribute, no warning", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(fixture(""));

    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("img[src='']")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("resolves an /api/ picture through the API url before loading it", () => {
    render(fixture("/api/avatar/ada.png"));
    settle("load");

    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toHaveAttribute(
      "src",
      "https://api.test/avatar/ada.png",
    );
  });

  it("replaces a loaded picture with a new one once the new one loads", () => {
    const { rerender } = render(fixture("https://img.test/one.png"));
    settle("load");

    rerender(fixture("https://img.test/two.png"));
    settle("load");

    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toHaveAttribute(
      "src",
      "https://img.test/two.png",
    );
    expect(screen.queryByText("AL")).toBeNull();
  });

  it("falls back, with no stale or broken image exposed, when a replacement fails", () => {
    const { rerender } = render(fixture("https://img.test/one.png"));
    settle("load");

    rerender(fixture("https://img.test/gone.png"));
    settle("error");

    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
