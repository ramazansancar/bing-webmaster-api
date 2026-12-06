import { readFileSync } from "node:fs";
import { loadConfig } from "./config.js";
import { publicError, ServiceError } from "./lib/errors.js";
import { operations, queryInput, type Operation } from "./lib/operations.js";
import { WebmasterService } from "./lib/service.js";

function readArgs(operation: Operation, args: string[]): unknown {
  const [format, value] = args;
  if (format === "--json" || format === "--json-file") {
    if (args.length !== 2 || value === undefined) {
      throw new ServiceError(400, "invalid_input", "Pass one argument after " + format + ".");
    }
    let json = value;
    if (format === "--json-file") {
      try {
        json = readFileSync(value === "-" ? 0 : value, "utf8");
      } catch {
        throw new ServiceError(400, "json_input_unreadable", "Could not read the JSON input.");
      }
    }
    try {
      return JSON.parse(json.replace(/^\uFEFF/, "")) as unknown;
    } catch {
      throw new ServiceError(400, "invalid_json", "Expected a JSON input object.");
    }
  }
  const pairs = new URLSearchParams();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag?.startsWith("--") || value === undefined) {
      throw new ServiceError(400, "invalid_input", "Use --name value flags, --json, or --json-file.");
    }
    pairs.append(flag.slice(2), value);
  }
  return queryInput(operation, pairs);
}

async function main([command, ...args]: string[]) {
  if (!command || command === "--help" || command === "-h") {
    console.log("Usage: pnpm cli <command> [--name value ... | --json '<object>' | --json-file <file|->]");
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
