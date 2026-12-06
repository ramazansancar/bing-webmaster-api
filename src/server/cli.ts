import { loadConfig } from "./config.js";
import { publicError, ServiceError } from "./lib/errors.js";
import { operations, queryInput, type Operation } from "./lib/operations.js";
import { WebmasterService } from "./lib/service.js";

function readArgs(operation: Operation, args: string[]): unknown {
  if (args[0] === "--json") {
    if (args.length === 2) {
      try {
        return JSON.parse(args[1] ?? "") as unknown;
      } catch {
        throw new ServiceError(400, "invalid_json", "Expected a JSON object after --json.");
      }
    }
    throw new ServiceError(400, "invalid_input", "Pass one JSON object after --json.");
  }
  const pairs = new URLSearchParams();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag?.startsWith("--") || value === undefined) {
      throw new ServiceError(400, "invalid_input", "Use --name value flags or --json.");
    }
    pairs.append(flag.slice(2), value);
  }
  return queryInput(operation, pairs);
}

async function main([command, ...args]: string[]) {
  if (!command || command === "--help" || command === "-h") {
    console.log("Usage: pnpm cli <command> [--name value ... | --json '<object>']");
    for (const operation of operations) console.log("  " + operation.name.padEnd(22) + operation.summary);
    return;
  }
  const operation = operations.find((item) => item.name === command);
  if (!operation) {
    console.error("Unknown command. Run pnpm cli --help.");
    process.exitCode = 1;
    return;
  }
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not load configuration.");
    process.exitCode = 1;
    return;
  }
  const service = new WebmasterService(config);
  const result = await service.run(operation, readArgs(operation, args));
  console.log(JSON.stringify({ data: result.data }, null, 2));
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(JSON.stringify(publicError(error).body));
  process.exitCode = 1;
}
