import { Hono } from "hono";
import { validator } from "hono-openapi";
import { runRoute } from "../effect/route";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import {
  deleteGrantEffect,
  getOrgPrivilegeEffect,
  grantBodySchema,
  grantParamsSchema,
  listGrantsEffect,
  orgPrivilegeBodySchema,
  putGrantEffect,
  resourceParamsSchema,
  setOrgPrivilegeEffect,
  validateResourceEffect,
} from "./controllers/grants";

const resourceGrant = new Hono<{
  Variables: { userId: string; organizationId: string };
}>()
  .use(
    "/:organizationId/*",
    organizationAccess.fromParam("organizationId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
  )
  .get(
    "/:organizationId/:resourceType/:resourceId",
    validator("param", resourceParamsSchema),
    async (c) => {
      const params = c.req.valid("param");
      await runRoute(validateResourceEffect(params));
      const grants = await runRoute(listGrantsEffect(params));
      return c.json(grants);
    },
  )
  .get(
    "/:organizationId/:resourceType/:resourceId/org-privilege",
    validator("param", resourceParamsSchema),
    async (c) => {
      const params = c.req.valid("param");
      return c.json(await runRoute(getOrgPrivilegeEffect(params)));
    },
  )
  .put(
    "/:organizationId/:resourceType/:resourceId/org-privilege",
    validator("param", resourceParamsSchema),
    validator("json", orgPrivilegeBodySchema),
    async (c) => {
      const params = c.req.valid("param");
      const { orgPrivilege } = c.req.valid("json");
      return c.json(
        await runRoute(setOrgPrivilegeEffect(params, orgPrivilege)),
      );
    },
  )
  .put(
    "/:organizationId/:resourceType/:resourceId",
    validator("param", resourceParamsSchema),
    validator("json", grantBodySchema),
    async (c) => {
      const params = c.req.valid("param");
      const body = c.req.valid("json");
      return c.json(await runRoute(putGrantEffect(params, body)));
    },
  )
  .delete(
    "/:organizationId/:resourceType/:resourceId/:grantId",
    validator("param", grantParamsSchema),
    async (c) => {
      const params = c.req.valid("param");
      return c.json(await runRoute(deleteGrantEffect(params)));
    },
  );

export default resourceGrant;
