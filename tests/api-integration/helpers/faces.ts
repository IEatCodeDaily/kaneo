import { createFetch } from "../../../apps/api/src/app-fetch";

/**
 * C1a: the face of the API. Since D1 there is only the plain fetch path
 * (app-fetch.ts); the Hono composition it was compared against is gone.
 */
export type Face = (path: string, init?: RequestInit) => Promise<Response>;

export const fetchFace = (): Face => {
  const fetch = createFetch();
  return (path, init) =>
    fetch(new Request(new URL(path, "http://localhost"), init));
};

export const faces = (): Array<[string, Face]> => [["fetch", fetchFace()]];
