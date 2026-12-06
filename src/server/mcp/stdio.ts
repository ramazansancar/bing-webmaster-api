import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "../config.js";
import { createMcpServer } from "./server.js";

try {
  const server = createMcpServer(loadConfig());
  await server.connect(new StdioServerTransport());
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not start the MCP server.");
  process.exitCode = 1;
}
