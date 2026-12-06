import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { createApp } from "./http/app.js";

try {
  const config = loadConfig();
  const app = createApp(config);
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (address) => {
    if (config.logLevel !== "silent") console.error("Bing Webmaster API listening on", address.address, address.port);
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error("HTTP server failed to listen.", error.code ?? "");
    process.exitCode = 1;
  });
  process.once("SIGINT", () => server.close());
  process.once("SIGTERM", () => server.close());
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not start the HTTP server.");
  process.exitCode = 1;
}
