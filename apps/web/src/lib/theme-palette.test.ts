import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
const dark = css.match(/\.dark\s*\{([\s\S]*?)color-scheme: dark/)?.[1] ?? "";

function value(source: string, token: string) {
  return source.match(new RegExp(`--${token}:\\s*(#[0-9a-f]+)`))?.[1];
}

function luminance(hex: string) {
  const [r, g, b] =
    hex.match(/\w\w/g)?.map((part) => Number.parseInt(part, 16)) ?? [];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Design v3 (docs/plans/2026-11-12-design-v3-implementation.md) set the light values and made the sidebar the
// darkest surface in both themes. Dark is now theme B (the owner's choice on the Work redesign, 2026-11-28):
// a true black viewport and sidebar, so that rule holds for the light theme only.
describe("Cold monochrome palette", () => {
  it("dark is true black, and every dark preset shares its neutrals (theme B)", () => {
    expect(value(dark, "background")).toBe("#000000");
    expect(value(dark, "sidebar")).toBe("#000000");
    expect(value(dark, "border")).toBe("#222222");
    expect(value(dark, "foreground")).toBe("#ededed");
    expect(value(dark, "muted-foreground")).toBe("#8f8f8f");
    for (const preset of ["indigo", "slate", "graphite", "teal"]) {
      const block =
        css.match(
          new RegExp(
            `\\.dark\\[data-theme="${preset}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`,
          ),
        )?.[1] ?? "";
      expect(block, preset).not.toBe("");
      for (const [token, hex] of [
        ["background", "#000000"],
        ["sidebar", "#000000"],
        ["border", "#222222"],
        ["foreground", "#ededed"],
        ["muted-foreground", "#8f8f8f"],
      ]) {
        expect(value(block, token), `${preset} ${token}`).toBe(hex);
      }
    }
  });

  it("uses cool off-white tokens and keeps the sidebar darker than the viewport", () => {
    expect(value(css, "background")).toBe("#f8f9fb");
    expect(value(css, "sidebar")).toBe("#eef0f4");
    expect(value(css, "border")).toBe("#e0e3e8");
    expect(value(css, "foreground")).toBe("#181b20");
    expect(value(css, "muted-foreground")).toBe("#555e6b");
    expect(luminance("#eef0f4")).toBeLessThan(luminance("#f8f9fb"));
  });
});
