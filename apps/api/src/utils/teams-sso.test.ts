import { Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  TEAMS_CLIENT_IDS,
  identityFromTeamsClaims,
  type TeamsSsoConfig,
} from "./teams-sso";

const config: TeamsSsoConfig = {
  tenantId: "tenant-1",
  clientId: "client-1",
  allowedDomains: ["example.com"],
};

const validClaims = {
  tid: "tenant-1",
  azp: TEAMS_CLIENT_IDS[0],
  scp: "access_as_user",
  oid: "0123456789abcdef0123456789abcdef0123",
  preferred_username: "User@Example.com",
};

describe("identityFromTeamsClaims", () => {
  it("returns the identity for valid Teams claims", () => {
    const result = identityFromTeamsClaims(validClaims, config);
    expect(Result.isSuccess(result)).toBe(true);
    if (Result.isSuccess(result)) {
      expect(result.success).toEqual({
        oid: "0123456789abcdef0123456789abcdef0123",
        email: "user@example.com",
      });
    }
  });

  it("fails on a foreign tenant", () => {
    const result = identityFromTeamsClaims(
      { ...validClaims, tid: "other-tenant" },
      config,
    );
    expect(Result.isFailure(result)).toBe(true);
  });

  it("fails when the token was not requested by a Teams client", () => {
    const result = identityFromTeamsClaims(
      { ...validClaims, azp: "some-other-app" },
      config,
    );
    expect(Result.isFailure(result)).toBe(true);
  });

  it("fails without the access_as_user scope", () => {
    const result = identityFromTeamsClaims(
      { ...validClaims, scp: "openid profile" },
      config,
    );
    expect(Result.isFailure(result)).toBe(true);
  });

  it("fails on a malformed oid", () => {
    const result = identityFromTeamsClaims(
      { ...validClaims, oid: "not-a-guid" },
      config,
    );
    expect(Result.isFailure(result)).toBe(true);
  });

  it("fails when the email domain is not allowed", () => {
    const result = identityFromTeamsClaims(
      { ...validClaims, preferred_username: "user@elsewhere.org" },
      config,
    );
    expect(Result.isFailure(result)).toBe(true);
  });
});
