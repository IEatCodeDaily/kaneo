import { afterAll, vi } from "vitest";

/**
 * Cross-site deployment env for cross-site-and-teams.test.ts, applied before
 * any module of the app is imported: https API + ALLOW_EMBEDDING (so the
 * cross-site cookie guard mounts) and Teams configured (so /api/teams/*
 * mounts). Import this module FIRST — the app reads these at module scope.
 */
vi.stubEnv("KANEO_API_URL", "https://api.example.com");
vi.stubEnv("ALLOW_EMBEDDING", "true");
vi.stubEnv("TEAMS_BOT_APP_ID", "teams-app-id");
vi.stubEnv("TEAMS_SSO_TENANT_ID", "teams-tenant-id");

afterAll(() => {
  vi.unstubAllEnvs();
});
