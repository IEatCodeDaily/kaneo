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
// darkest surface in both themes. Dark is theme B (the owner's choice on the Work redesign, 2026-11-28): a true
// black sidebar. 2026-12-04: the content sits one small step above it so the two no longer merge, and every
// preset carries its own tinted surfaces (sidebar < content < card), not just its own primary colour.
describe("Cold monochrome palette", () => {
  it("dark: true-black sidebar, content one small step lighter, shared ink and hairlines (mono)", () => {
    expect(value(dark, "sidebar")).toBe("#000000");
    expect(value(dark, "background")).toBe("#080808");
    expect(value(dark, "card")).toBe("#101010");
    expect(value(dark, "border")).toBe("#222222");
    expect(value(dark, "foreground")).toBe("#ededed");
    expect(value(dark, "muted-foreground")).toBe("#8f8f8f");
  });

  it("every preset keeps sidebar < content < card in both modes, and the presets differ from each other", () => {
    const seen = new Set<string>();
    for (const preset of [
      "indigo",
      "slate",
      "graphite",
      "teal",
      "rose",
      "forest",
      "ember",
    ]) {
      for (const mode of ["light", "dark"] as const) {
        const header = mode === "dark" ? ".dark" : "";
        const block =
          css.match(
            new RegExp(
              `\\n${header.replace(".", "\\.")}\\[data-theme="${preset}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`,
            ),
          )?.[1] ?? "";
        expect(block, `${preset} ${mode}`).not.toBe("");
        const [sidebar, background, card] = [
          "sidebar",
          "background",
          "card",
        ].map((token) => value(block, token) ?? "");
        expect(sidebar, `${preset} ${mode} sidebar`).toMatch(/^#[0-9a-f]{6}$/);
        if (mode === "dark") {
          expect(luminance(sidebar), `${preset} dark sidebar`).toBeLessThan(
            luminance(background),
          );
          expect(luminance(background), `${preset} dark content`).toBeLessThan(
            luminance(card),
          );
        } else {
          expect(luminance(sidebar), `${preset} light sidebar`).toBeLessThan(
            luminance(background),
          );
          expect(luminance(background), `${preset} light content`).toBeLessThan(
            luminance(card),
          );
        }
        seen.add(`${mode}:${background}`);
      }
    }
    // seven presets x two modes, no two sharing a content colour within a mode
    expect(seen.size).toBe(14);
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
