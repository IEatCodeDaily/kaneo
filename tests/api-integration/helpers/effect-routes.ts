/// <reference types="vite/client" />
import { columnHttpApi } from "../../../apps/api/src/effect/http/column-group";
import type { GroupSpec } from "../../../apps/api/src/effect/http/group-factory";
import { labelHttpApi } from "../../../apps/api/src/effect/http/label-group";

// The group-specs modules also export helpers (lateJson, lateQuery); only
// the GroupSpec values carry routes.
const isGroupSpec = (value: unknown): value is GroupSpec =>
  typeof value === "object" &&
  value !== null &&
  Array.isArray((value as GroupSpec).endpoints);

const modules = import.meta.glob<Record<string, unknown>>(
  "../../../apps/api/src/effect/http/group-specs-*.ts",
  { eager: true },
);
const factoryRoutes = Object.values(modules).flatMap((module) =>
  Object.values(module as Record<string, unknown>)
    .filter(isGroupSpec)
    .flatMap(({ prefix, endpoints }) =>
      endpoints.map(
        ({ method, path }) => `${method} ${prefix}${path === "/" ? "" : path}`,
      ),
    ),
);
const handwrittenRoutes = [labelHttpApi, columnHttpApi].flatMap((api) =>
  Object.values(api.groups).flatMap((group) =>
    Object.values(group.endpoints).map(
      ({ method, path }) => `${method} ${path.replace(/\/$/, "")}`,
    ),
  ),
);

/** Every route the Effect groups declare, as `GET /api/board/:id`. */
export const effectRoutes = [...factoryRoutes, ...handwrittenRoutes];
