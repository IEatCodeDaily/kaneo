import * as v from "valibot";
import {
  getNavLayoutsEffect,
  type NavLayoutItem,
  saveTeamNavLayoutEffect,
  saveUserNavLayoutEffect,
  TEAM_NAV_KEYS,
  USER_NAV_KEYS,
} from "../../nav-layout/nav-layout";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * KFL-444 "Customize Home": per-person and per-team sidebar layouts. No
 * contract.ts leaf yet (the web calls these with plain fetch), so the
 * endpoints are plain specs — no `checked` wrapper.
 *
 * Validation lives in the body schemas so the wire executor replays the
 * hono validator faces: unknown keys and duplicates are 400s, `items: null`
 * means back to the default order.
 */

const fromQuery: WireEndpointConfig["orgSources"] = [
  { type: "query", key: "organizationId" },
];
const fromBody: WireEndpointConfig["orgSources"] = [
  { type: "body", key: "organizationId" },
];

const itemsSchema = (keys: readonly string[]) =>
  v.pipe(
    v.array(
      v.object({
        key: v.picklist(keys as [string, ...string[]]),
        hidden: v.boolean(),
      }),
    ),
    v.maxLength(50),
    v.check(
      (items) => new Set(items.map((item) => item.key)).size === items.length,
      "Duplicate sidebar items are not allowed",
    ),
  );

const putBody = (keys: readonly string[]) =>
  v.object({
    organizationId: v.pipe(v.string(), v.minLength(1)),
    items: v.union([v.null(), itemsSchema(keys)]),
  });

export const navLayoutSpec: GroupSpec = {
  id: "navLayout",
  prefix: "/api/nav-layout",
  endpoints: [
    {
      id: "getNavLayouts",
      method: "GET",
      path: "/",
      querySchema: v.object({
        organizationId: v.pipe(v.string(), v.minLength(1)),
      }),
      orgSources: fromQuery,
      core: ({ userId, organizationId }) =>
        getNavLayoutsEffect(userId, organizationId),
    },
    {
      id: "saveMyNavLayout",
      method: "PUT",
      path: "/me",
      bodySchema: putBody(USER_NAV_KEYS),
      orgSources: fromBody,
      core: ({ body, userId, organizationId }) =>
        saveUserNavLayoutEffect(
          userId,
          organizationId,
          (body.items as NavLayoutItem[] | null) ?? null,
        ),
    },
    {
      id: "saveTeamNavLayout",
      method: "PUT",
      path: "/team/:teamId",
      bodySchema: putBody(TEAM_NAV_KEYS),
      orgSources: fromBody,
      permission: { organization: ["manage_settings"] },
      core: ({ params, body, organizationId }) =>
        saveTeamNavLayoutEffect(
          params.teamId ?? "",
          organizationId,
          (body.items as NavLayoutItem[] | null) ?? null,
        ),
    },
  ],
};
