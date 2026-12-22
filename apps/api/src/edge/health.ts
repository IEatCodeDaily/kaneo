import { wireJson } from "../effect/http/wire";

export function healthHandler() {
  return wireJson({ status: "ok" });
}
