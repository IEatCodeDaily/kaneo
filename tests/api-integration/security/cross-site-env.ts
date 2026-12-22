/**
 * Cross-site deployment env for cross-site-and-teams.test.ts, applied before
 * any module of the app is imported: https API + ALLOW_EMBEDDING (so the
 * cross-site cookie guard mounts) and Teams configured (so /api/teams/*
 * mounts). Import this module FIRST — the app reads these at module scope.
 */
process.env.KANEO_API_URL = "https://api.example.com";
process.env.ALLOW_EMBEDDING = "true";
process.env.TEAMS_BOT_APP_ID = "teams-app-id";
process.env.TEAMS_SSO_TENANT_ID = "teams-tenant-id";
