import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { LOOPBACK_HOSTS, type Config } from "../config.js";
import { publicError, ServiceError } from "../lib/errors.js";
import { MAX_BATCH_SIZE, MAX_CONTENT_BYTES, MAX_INDEXNOW_BATCH_SIZE, operations, queryInput } from "../lib/operations.js";
import { WebmasterService } from "../lib/service.js";
import { openApi } from "./openapi.js";

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function createApp(config: Config, service = new WebmasterService(config)) {
  // Compose can bind inside the container while publishing to host loopback only.
  const address = config.publishedHost ?? config.host;
  if (!config.apiToken && !LOOPBACK_HOSTS.includes(address)) {
    throw new Error("API_TOKEN is required when the HTTP service is exposed beyond loopback.");
  }
  const app = new Hono();
  const key = config.apiToken && digest("Bearer " + config.apiToken);

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    if (c.req.method === "GET" && c.req.path === "/health") return next();

    if (key) {
      const authorization = c.req.header("Authorization") ?? "";
      if (!timingSafeEqual(key, digest(authorization))) {
        c.header("WWW-Authenticate", "Bearer");
        throw new ServiceError(401, "unauthorized", "A valid local API bearer token is required.");
      }
    } else {
      // A public hostname resolving to loopback must not get access to a local instance.
      const requestUrl = new URL(c.req.url);
      const host = requestUrl.hostname === "[::1]" ? "::1" : requestUrl.hostname;
      const origin = c.req.header("Origin");
      if (!LOOPBACK_HOSTS.includes(host) || (origin !== undefined && origin !== requestUrl.origin) ||
          c.req.header("Sec-Fetch-Site") === "cross-site") {
        throw new ServiceError(403, "forbidden_origin", "This request cannot access the local API.");
      }
    }
    return next();
  });

  app.onError((error, c) => {
    const failure = publicError(error);
    if (failure.retryAfter) c.header("Retry-After", failure.retryAfter);
    if (config.logLevel !== "silent") console.error("HTTP", failure.status, failure.body.error.code);
    return c.json(failure.body, failure.status);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Route not found." } }, 404));

  app.get("/health", (c) => c.json({ ok: true, service: "bing-webmaster-api" }));
  app.get("/openapi.json", (c) => c.json(openApi(config)));
  app.get("/", (c) => c.json({ service: "bing-webmaster-api", openapi: "/openapi.json", writesEnabled: config.allowWrites }));
  app.get("/limits", (c) => c.json({
    maxUrlsPerBatch: MAX_BATCH_SIZE,
    siteQuota: "/submission/quota",
    maxContentBytes: MAX_CONTENT_BYTES,
    contentQuota: "/submission/content/quota",
    indexNowMaxUrlsPerBatch: MAX_INDEXNOW_BATCH_SIZE,
  }));
  app.get("/cache", (c) => c.json(service.cacheStats()));
  app.delete("/cache", (c) => {
    service.clearCache();
    return c.json({ ok: true });
  });

  for (const operation of operations) {
    app.on(operation.httpMethod, operation.path, async (c) => {
      if (operation.write && !config.allowWrites) {
        throw new ServiceError(403, "writes_disabled", "Set ALLOW_WRITES=true to enable Bing write operations.");
      }
      let input: unknown;
      if (operation.httpMethod === "GET") {
        input = queryInput(operation, new URL(c.req.url).searchParams);
      } else {
        if (!/^application\/json(?:\s*;|$)/i.test(c.req.header("Content-Type") ?? "")) {
          throw new ServiceError(415, "unsupported_media_type", "Use Content-Type: application/json.");
        }
        try {
          input = await c.req.json();
        } catch {
          throw new ServiceError(400, "invalid_json", "Expected a JSON request body.");
        }
      }
      const result = await service.run(operation, input);
      c.header("X-Cache", result.cache);
      if (config.logLevel === "info") console.error("HTTP", operation.httpMethod, operation.path, 200, result.cache);
      return c.json({ data: result.data });
    });
  }
  return app;
}
