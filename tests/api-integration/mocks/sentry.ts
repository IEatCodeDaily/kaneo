import { vi } from "vitest";

/**
 * Test double for @sentry/bun in the integration suite.
 *
 * The real package is only installed under apps/api, so a vi.mock in a test
 * file under tests/ never intercepts the app's own import: on-error.ts keeps
 * the real (uninitialized, silently no-op) package. Aliasing the specifier in
 * vitest.integration.config.ts (same pattern as @kaneo/email) gives every
 * importer this spy module instead.
 */
export const init = vi.fn();
export const isInitialized = vi.fn(() => true);
export const captureException = vi.fn();
export const captureMessage = vi.fn();
export const flush = vi.fn(async () => true);
export const withScope = vi.fn();
