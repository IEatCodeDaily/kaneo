import type { Effect } from "effect";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { eventContext } from "../../events";
import type {
  attachTaskBodySchema,
  createLabelBodySchema,
  updateLabelBodySchema,
} from "../../label/wire-schemas";
import { authenticateApiRequest } from "../../utils/authenticate-api-request";
import { organizationAccessMiddleware } from "../../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../../utils/require-organization-permission";
import { runRoute } from "../route";
import {
  errorResponse,
  JSON_BODY_CONTENT_TYPE,
  wireJson,
  wireValidationFailure,
} from "./wire";

/**
 * Dual-serve wire executor for one label endpoint (F2a/KFL-436).
 *
 * Replays the Hono face's middleware chain against a structural Context
 * shim so BOTH faces run the SAME auth/access/permission implementations:
 * authenticateApiRequest -> route validation -> organizationAccess ->
 * requireOrganizationPermission -> runRoute(core). Every failure face is
 * rendered by the same constructors as the Hono face (see wire.ts), and
 * the label wire-parity integration suite pins the byte equality.
 *
 * The shim only implements the Context surface those four functions use
 * (get/set + req.header/query/param/json); the cast at the call boundary
 * keeps the real implementations untouched.
 */

type HonoContextShim = {
  readonly vars: Map<string, unknown>;
  readonly context: Context;
};

const makeWireContext = (
  request: Request,
  params: Record<string, string>,
  bodyJson: Promise<unknown>,
): HonoContextShim => {
  const vars = new Map<string, unknown>();
  const context = {
    get: (key: string) => vars.get(key),
    set: (key: string, value: unknown) => {
      vars.set(key, value);
    },
    req: {
      raw: request,
      header: (name: string) => request.headers.get(name) ?? undefined,
      query: (key: string) =>
        new URL(request.url).searchParams.get(key) ?? undefined,
      param: (key: string) => params[key],
      json: () => bodyJson,
    },
  };
  return { vars, context: context as unknown as Context };
};

const next = () => Promise.resolve();

export type LabelEndpointConfig = {
  params: Record<string, string>;
  bodySchema?:
    | typeof createLabelBodySchema
    | typeof updateLabelBodySchema
    | typeof attachTaskBodySchema;
  orgSources: Parameters<typeof organizationAccessMiddleware>[0]["sources"];
  permission?: Record<string, string[]>;
  core: (inputs: {
    params: Record<string, string>;
    body: Record<string, unknown>;
    userId: string;
    organizationId: string;
  }) => Effect.Effect<unknown, unknown, never>;
};

/** hono/validator's malformed-json face, verbatim. */
const malformedJsonResponse = () =>
  new HTTPException(400, {
    message: "Malformed JSON in request body",
  }).getResponse();

export async function serveLabelRequest(
  request: Request,
  config: LabelEndpointConfig,
): Promise<Response> {
  // hono/validator reads the json body once, gated on content-type; the
  // validator and the organizationAccess body source share the read.
  let bodyValue: unknown = {};
  let bodyRead: Promise<unknown> | undefined;
  if (config.bodySchema) {
    const contentType = request.headers.get("content-type");
    if (contentType && JSON_BODY_CONTENT_TYPE.test(contentType)) {
      bodyRead = request.json().then((parsed) => {
        bodyValue = parsed;
        return parsed;
      });
    }
  }

  const { vars, context } = makeWireContext(
    request,
    config.params,
    bodyRead ?? Promise.resolve({}),
  );

  try {
    await authenticateApiRequest(context);
  } catch (error) {
    if (error instanceof HTTPException) return error.getResponse();
    // mirrors index.ts's api.use catch around authenticateApiRequest
    console.error("API authentication failed:", error);
    return new Response("Internal Server Error", { status: 500 });
  }

  const userId = (vars.get("userId") as string) ?? "";
  const apiKey = vars.get("apiKey") as
    | { id: string; metadata?: { type?: string } }
    | undefined;
  const windowId = request.headers.get("X-Kaneo-Window-Id");
  const initiatorId =
    apiKey?.metadata?.type === "agent"
      ? `agent:${apiKey.id}`
      : windowId
        ? `${userId}:${windowId}`
        : userId;

  return eventContext.run({ initiatorId }, async () => {
    if (config.bodySchema) {
      // validator("json", ...) face: parse failures are the malformed-json
      // 400 before schema validation even runs.
      let raw = bodyValue;
      if (bodyRead) {
        try {
          raw = await bodyRead;
        } catch {
          return malformedJsonResponse();
        }
      }
      const result = await config.bodySchema["~standard"].validate(raw);
      if (result.issues) {
        return wireValidationFailure(raw, [...result.issues]);
      }
      bodyValue = result.value;
    }

    try {
      await organizationAccessMiddleware({ sources: config.orgSources })(
        context,
        next,
      );
    } catch (error) {
      return errorResponse(error);
    }

    if (config.permission) {
      try {
        await requireOrganizationPermission(config.permission)(context, next);
      } catch (error) {
        return errorResponse(error);
      }
    }

    try {
      const result = await runRoute(
        config.core({
          params: config.params,
          body: (bodyValue as Record<string, unknown>) ?? {},
          userId,
          organizationId: (vars.get("organizationId") as string) ?? "",
        }),
      );
      return wireJson(result);
    } catch (error) {
      return errorResponse(error);
    }
  });
}
