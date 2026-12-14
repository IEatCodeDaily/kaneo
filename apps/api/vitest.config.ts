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
      // 40/30/30/40 to ~46.5/~40.6; E1 raised it to 53/45/49/54; E2 raised
      // it again with the project/repo migration suites (measured 64.19
      // stmts / 53.86 branch / 60.3 funcs / 64.66 lines). Ratchet UP as
      // coverage grows; never down.
      thresholds: {
        statements: 63,
        branches: 53,
        functions: 59,
        lines: 64,
      },
    },
  },
  esbuild: {
    target: "node18",
  },
});
