import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { runRoute } from "../effect/route";
import { isInstanceAdmin } from "../utils/is-instance-admin";
import {
  adminStatusEffect,
  listAdminOrganizationsEffect,
} from "./controllers/admin-queries";

const admin = new Hono<{
  Variables: {
    user: { role?: string | null } | null;
    userId: string;
  };
}>();

admin.use("*", async (c, next) => {
  if (!(await isInstanceAdmin(c))) {
    throw new HTTPException(403, {
      message: "Instance administrator required",
    });
  }
  await next();
});

admin.get("/status", async (c) => c.json(await runRoute(adminStatusEffect())));

admin.get("/organizations", async (c) =>
  c.json(await runRoute(listAdminOrganizationsEffect())),
);

export default admin;
