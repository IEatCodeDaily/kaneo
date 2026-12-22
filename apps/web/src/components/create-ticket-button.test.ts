import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "src/components/create-ticket-button.tsx"),
  "utf8",
);

describe("sidebar create-ticket shortcut (#186)", () => {
  it("reuses the existing modal and seeds it from the current board", () => {
    expect(source).toContain("<CreateTaskModal");
    expect(source).toContain("boardId={boardId}");
    expect(source).toContain('status={isBacklog ? "planned" : undefined}');
    expect(source).toContain("navigation:commandPalette.createTask");
  });
});
