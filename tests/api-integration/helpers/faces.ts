import { createFetch } from "../../../apps/api/src/app-fetch";
import { createLegacyHonoApp } from "../../../apps/api/src/legacy-hono-app";

/**
 * C1a: the two faces of the API. `hono` is today's app (createLegacyHonoApp),
 * `fetch` is the plain fetch path that replaces it in C1b. A pin that runs on
 * both holds today and must still hold after the switch.
 */
export type Face = (path: string, init?: RequestInit) => Promise<Response>;

export const honoFace = (): Face => {
  const { app } = createLegacyHonoApp();
  return (path, init) => app.request(path, init);
};

export const fetchFace = (): Face => {
  const fetch = createFetch();
  return (path, init) =>
    fetch(new Request(new URL(path, "http://localhost"), init));
};

export const bothFaces = (): Array<[string, Face]> => [
  ["hono", honoFace()],
  ["fetch", fetchFace()],
];
