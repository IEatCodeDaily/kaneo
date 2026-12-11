import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The date tests assert exact UTC instants. CI runs in UTC; pin it so a
// contributor's local zone (the pre-commit hook runs these) cannot fail them.
process.env.TZ = "UTC";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: [
      "src/**/*.test.{ts,tsx}",
      // The web-perf guards read the real dist/ (built before tests in CI's
      // unit job); they live outside src so the app suite stays jsdom-only.
      "../../tests/api/web-perf/**/*.test.ts",
    ],
    coverage: {
      enabled: false,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@i18n": path.resolve(__dirname, "../../i18n"),
    },
  },
});
