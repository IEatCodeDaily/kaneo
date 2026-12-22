import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono-openapi";
import { runRoute } from "../effect/route";
import getSettings from "../utils/get-settings";
import { isInstanceAdmin } from "../utils/is-instance-admin";
import {
  listOidcTeamSyncEffect,
  oidcTeamSyncBodySchema,
  saveOidcTeamSyncEffect,
} from "./controllers/team-sync";

const oidcTeamSync = new Hono<{
  Variables: {
    user: { role?: string | null } | null;
    userId: string;
  };
}>();

oidcTeamSync.use("*", async (c, next) => {
  // Claim mapping only exists in single-org mode. Refusing here means the
  // multi-org instance cannot read or write mapping config at all, so the
  // previous all-organizations read is unreachable rather than merely unused.
  if (!getSettings().singleOrgMode) {
    throw new HTTPException(404, {
      message:
        "OIDC claim mapping is only available in single-organization mode",
    });
  }
  if (!(await isInstanceAdmin(c))) {
    throw new HTTPException(403, {
      message: "Instance administrator required",
    });
  }
  await next();
});

oidcTeamSync.get("/", async (c) => {
  const { configs, teams } = await runRoute(listOidcTeamSyncEffect());
  return c.json({ configs, teams });
});

oidcTeamSync.put("/", validator("json", oidcTeamSyncBodySchema), async (c) => {
  const saved = await runRoute(saveOidcTeamSyncEffect(c.req.valid("json")));
  return c.json(saved);
});

export default oidcTeamSync;
