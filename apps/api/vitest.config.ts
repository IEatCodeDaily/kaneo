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
      // branch) with the Effect migration suites. Ratchet UP as coverage
      // grows; never down.
      thresholds: {
        statements: 45,
        branches: 39,
        functions: 39,
        lines: 45,
      },
    },
  },
  esbuild: {
    target: "node18",
  },
});
