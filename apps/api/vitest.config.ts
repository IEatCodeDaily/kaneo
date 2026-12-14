import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["../../tests/api/**/*.test.ts", "src/**/*.test.ts"],
    coverage: {
      enabled: false,
      provider: "v8",
      reporter: ["text", "html"],
      reportsDirectory: "./coverage",
      // Regression floor, not a target. E0 (KFL-429) raised it from
      // 40/30/30/40 to just under the new baseline (~46.5 stmts / ~40.6
      // branch); E1 raised it again with the task/board/column/label/comment
      // migration suites (measured 53.99 stmts / 45.87 branch / 49.9 funcs /
      // 54.54 lines). Ratchet UP as coverage grows; never down.
      thresholds: {
        statements: 53,
        branches: 45,
        functions: 49,
        lines: 54,
      },
    },
  },
  esbuild: {
    target: "node18",
  },
});
