import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "../config.js";
import { publicError } from "../lib/errors.js";
import { inputSchema, operations } from "../lib/operations.js";
import { WebmasterService } from "../lib/service.js";

const verificationFields = new Set(["AuthenticationCode", "DnsVerificationCode", "DelegatedCode"]);

function hideVerificationFields(data: unknown): unknown {
  if (!Array.isArray(data)) return data;
  return data.map((item: unknown) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).filter(([name]) => !verificationFields.has(name)));
  });
}

export function createMcpServer(config: Config, service = new WebmasterService(config)) {
  const server = new McpServer({ name: "bing-webmaster-api", version: "1.0.0" });
  for (const operation of operations) {
    if ((operation.write && !config.allowWrites) || (operation.indexNow && !config.indexNowKey)) continue;
    const name = "bing_" + operation.name;
    server.registerTool(name, {
      description: operation.summary,
      inputSchema: inputSchema(operation, config.siteUrl),
      annotations: { readOnlyHint: !operation.write, destructiveHint: !!operation.destructive, openWorldHint: true },
    }, async (input) => {
      try {
        const result = await service.run(operation, input);
        const data = operation.name === "sites" || operation.name === "site_roles"
          ? hideVerificationFields(result.data)
          : result.data;
        const output = { data };
        if (config.logLevel === "info") console.error("MCP", name, result.cache);
        return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
      } catch (error) {
        const failure = publicError(error);
        if (config.logLevel !== "silent") console.error("MCP", name, failure.body.error.code);
        return { content: [{ type: "text", text: JSON.stringify(failure.body) }], isError: true };
      }
    });
  }
  return server;
}
