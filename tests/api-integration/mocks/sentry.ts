import { vi } from "vitest";

/**
 * Test double for @sentry/bun in the integration suite.
 *
 * The real package is only installed under apps/api, so a vi.mock in a test
 * file under tests/ never intercepts the app's own import: on-error.ts keeps
 * the real (uninitialized, silently no-op) package. Aliasing the specifier in
 * vitest.integration.config.ts (same pattern as @kaneo/email) gives every
 * importer this spy module instead. Only what the app uses is here, so a new
 * use fails loudly instead of being skipped.
 */
export const init = vi.fn();
export const captureException = vi.fn();
