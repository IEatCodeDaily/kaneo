// Preload for `bun test` (apps/api/bun-runtime): same explicit environment as the
// vitest integration setup, minus vitest-only APIs. DATABASE_URL must come from
// the caller and name a database ending in _test.
const url = process.env.DATABASE_URL?.trim() ?? "";
if (!new URL(url || "postgresql://x/none").pathname.endsWith("_test")) {
  throw new Error("bun-runtime tests need DATABASE_URL ending in _test");
}

Object.assign(process.env, {
  NODE_ENV: "test",
  AUTH_SECRET: "test-secret-with-at-least-32-chars",
  KANEO_API_URL: "http://localhost:1337",
  KANEO_CLIENT_URL: "http://localhost:5173",
  DISABLE_GUEST_ACCESS: "false",
  DISABLE_REGISTRATION: "false",
  DISABLE_PASSWORD_REGISTRATION: "false",
  DISABLE_EMAIL_OTP_SIGN_IN: "false",
  DEMO_MODE: "false",
  SMTP_HOST: "",
  // Unreachable on purpose: proves @sentry/bun initialises and never blocks a 500.
  SENTRY_DSN: "https://public@localhost:9/1",
});
