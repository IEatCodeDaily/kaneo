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
      // stmts / 53.86 branch / 60.3 funcs / 64.66 lines); the E2-final repo
      // continuation raised it to 68/58/62/68 (measured 69.2 stmts / 59.86
      // branch / 63.35 funcs / 69.65 lines); E3 raised it with the identity &
      // access migration suites (measured 71.84 stmts / 61.91 branch / 66.01
      // funcs / 72.26 lines). E4's data-table controllers suite measured
      // 70.09/59.68/65.64/70.7 on its own pre-E3 tree (floors hold at the
      // E3 ratchet on the combined tree); E5 raises it to 70/60/64/70 with
      // the integrations migration suites (measured 71.49 stmts / 61.01
      // branch / 66 funcs / 72.07 lines). Ratchet UP as coverage grows;
      // never down.
      thresholds: {
        statements: 70,
        branches: 60,
        functions: 64,
        lines: 70,
      },
    },
  },
  esbuild: {
    target: "node18",
  },
});
