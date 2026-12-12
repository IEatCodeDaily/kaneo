// The web-perf guards read the REAL built artifact (apps/web/dist). They get
// their own config instead of joining the app suite: CI's web-checks job never
// builds apps/web (only its workspace deps), so a shared include fails them
// with ENOENT there. Run only from CI's unit job / a local full build:
//   cd apps/web && bunx vitest run --config ../../tests/api/web-perf/vitest.config.ts
// Plain object export: this dir is outside every node_modules root, so
// importing "vitest/config" here would not resolve. root = repo root
// (three levels up from this config file).
export default {
  root: new URL("../../../", import.meta.url).pathname,
  test: {
    environment: "node",
    include: ["tests/api/web-perf/*.test.ts"],
  },
};
