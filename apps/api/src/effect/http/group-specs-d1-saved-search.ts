import { Effect } from "effect";
import * as v from "valibot";
import {
  createSavedSearchEffect,
  deleteSavedSearchEffect,
  listSavedSearchesEffect,
  type SavedSearchScope,
  updateSavedSearchEffect,
} from "../../saved-search/controllers";
import type { GroupSpec } from "./group-factory";
import { wireJson } from "./wire";

/**
 * Saved searches (KFL-445). New group, no Hono face: the routes exist only
 * as this Effect spec, registered in both app-fetch.ts and
 * legacy-hono-app.ts, so there is no `checked` contract guard and no
 * wire-parity suite. PATCH/DELETE resolve their organization from the row
 * (:id) inside the core — orgAccess stays off there so the 404/403
 * no-leak faces are exactly the core's.
 */

const nameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1, "Name is required"),
  v.maxLength(80, "Name is too long"),
);
const searchQuerySchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1, "Query is required"),
  v.maxLength(1000, "Query is too long"),
);
const scopeSchema = v.picklist(["me", "team", "organization"]);

const createBody = v.object({
  organizationId: v.string(),
  name: nameSchema,
  query: searchQuerySchema,
  scope: scopeSchema,
  teamId: v.optional(v.string()),
});

const updateBody = v.object({
  name: v.optional(nameSchema),
  query: v.optional(searchQuerySchema),
  scope: v.optional(scopeSchema),
  teamId: v.optional(v.string()),
});

export const savedSearchSpec: GroupSpec = {
  id: "saved-search",
  prefix: "/api/saved-search",
  endpoints: [
    {
      id: "listSavedSearches",
      method: "GET",
      path: "/",
      querySchema: v.object({ organizationId: v.string() }),
      orgSources: [{ type: "query", key: "organizationId" }],
      core: ({ organizationId, userId, context }) =>
        listSavedSearchesEffect(organizationId, userId, context),
    },
    {
      id: "createSavedSearch",
      method: "POST",
      path: "/",
      bodySchema: createBody,
      orgSources: [{ type: "body", key: "organizationId" }],
      core: ({ body, userId, context }) =>
        Effect.map(
          createSavedSearchEffect(
            {
              organizationId: body.organizationId as string,
              userId,
              name: body.name as string,
              query: body.query as string,
              scope: body.scope as SavedSearchScope,
              teamId: body.teamId as string | undefined,
            },
            context,
          ),
          (item) => wireJson(item, 201),
        ),
    },
    {
      id: "updateSavedSearch",
      method: "PATCH",
      path: "/:id",
      bodySchema: updateBody,
      orgSources: [],
      orgAccess: false,
      core: ({ params, body, userId, context }) =>
        updateSavedSearchEffect(
          params.id ?? "",
          userId,
          {
            name: body.name as string | undefined,
            query: body.query as string | undefined,
            scope: body.scope as SavedSearchScope | undefined,
            teamId: body.teamId as string | undefined,
          },
          context,
        ),
    },
    {
      id: "deleteSavedSearch",
      method: "DELETE",
      path: "/:id",
      orgSources: [],
      orgAccess: false,
      core: ({ params, userId, context }) =>
        deleteSavedSearchEffect(params.id ?? "", userId, context),
    },
  ],
};
