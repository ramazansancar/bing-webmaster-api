import { z } from "zod";
import type { Config } from "../config.js";
import { inputSchema, operations } from "../lib/operations.js";

const json = (schema: unknown) => ({ "application/json": { schema } });
const response = (description: string, schema: unknown = {}) => ({ description, content: json(schema) });
const dataResponse = response("Bing payload", {
  type: "object", required: ["data"], properties: { data: {} },
});
const errors = {
  400: response("Invalid input"), 401: response("Missing or invalid local API bearer token"),
  403: response("Operation disabled or forbidden"), 404: response("Resource not found"),
  409: response("Resource conflict"),
  415: response("Unsupported media type"), 422: response("IndexNow rejected the URL host or key format"),
  429: response("Upstream request throttled"),
  502: response("Bing upstream error"), 504: response("Bing upstream timeout"),
  503: response("IndexNow not configured"),
};

export function openApi(config: Config) {
  const paths: Record<string, Record<string, unknown>> = {
    "/": { get: { summary: "Get service details", responses: { 200: response("Service details") } } },
    "/health": { get: { summary: "Check local liveness", security: [], responses: { 200: response("Service is running") } } },
    "/openapi.json": { get: { summary: "Get the OpenAPI document", responses: { 200: response("OpenAPI document") } } },
    "/limits": { get: { summary: "Show the submission batch limit", responses: { 200: response("Limits") } } },
    "/cache": {
      get: { summary: "Inspect the HTTP process cache", responses: { 200: response("Cache statistics") } },
      delete: { summary: "Clear the HTTP process cache", responses: { 200: response("Cache cleared") } },
    },
  };
  for (const operation of operations) {
    if ((operation.write && !config.allowWrites) || (operation.indexNow && !config.indexNowKey)) continue;
    const { $schema: _schema, ...schema } = z.toJSONSchema(inputSchema(operation, config.siteUrl), { io: "input" });
    const required = schema.required ?? [];
    const input = operation.httpMethod === "GET"
      ? { parameters: Object.entries(schema.properties ?? {}).map(([name, field]) => ({
          name, in: "query", required: required.includes(name), schema: field,
        })) }
      : { requestBody: { required: true, content: json({ ...schema, required }) } };
    const methods = paths[operation.path] ??= {};
    methods[operation.httpMethod.toLowerCase()] = {
      summary: operation.summary,
      operationId: "bing_" + operation.name,
      ...input,
      responses: {
        200: {
          ...dataResponse,
          headers: { "X-Cache": { schema: { type: "string", enum: ["HIT", "MISS", "BYPASS"] } } },
        },
        ...errors,
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Bing Webmaster API", version: "1.0.0" },
    paths,
    ...(config.apiToken ? {
      components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } } },
      security: [{ bearerAuth: [] }],
    } : {}),
  };
}
