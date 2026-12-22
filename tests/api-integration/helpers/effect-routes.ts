/// <reference types="vite/client" />
import { columnHttpApi } from "../../../apps/api/src/effect/http/column-group";
import type { GroupSpec } from "../../../apps/api/src/effect/http/group-factory";
import { labelHttpApi } from "../../../apps/api/src/effect/http/label-group";

const modules = import.meta.glob<Record<string, GroupSpec>>(
  "../../../apps/api/src/effect/http/group-specs-*.ts",
  { eager: true },
);
const factoryRoutes = Object.values(modules).flatMap((module) =>
  Object.values(module).flatMap(({ prefix, endpoints }) =>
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
