// The Work routes by their full paths. The page header's path and the digest's links are built from them.
export const listRoute =
  "/dashboard/organization/$organizationSlug/initiatives";
export const detailRoute = `${listRoute}/$initiativeSlug`;
export const projectRoute =
  "/dashboard/organization/$organizationSlug/projects/$projectSlug";
