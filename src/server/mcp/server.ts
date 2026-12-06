import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "../config.js";
import { publicError } from "../lib/errors.js";
import { inputSchema, operations } from "../lib/operations.js";
import { WebmasterService } from "../lib/service.js";

export function createMcpServer(config: Config, service = new WebmasterService(config)) {
  const server = new McpServer({ name: "bing-webmaster-api", version: "1.0.0" });
  for (const operation of operations) {
    if (operation.write && !config.allowWrites) continue;
    const name = "bing_" + operation.name;
    server.registerTool(name, {
      description: operation.summary,
      inputSchema: inputSchema(operation, config.siteUrl),
      annotations: { readOnlyHint: !operation.write, destructiveHint: !!operation.destructive, openWorldHint: true },
    }, async (input) => {
      try {
        const result = await service.run(operation, input);
        const output = { data: result.data };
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
