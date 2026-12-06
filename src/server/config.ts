import { loadEnvFile } from "node:process";
import { z } from "zod";
import { webUrl } from "./lib/operations.js";

export type Credentials =
  | { mode: "key"; apiKey: string }
  | { mode: "bearer"; accessToken: string }
  | { mode: "oauth"; clientId: string; clientSecret: string; refreshToken: string };

export type Config = {
  credentials: Credentials;
  siteUrl?: string;
  host: string;
  port: number;
  apiToken?: string;
  indexNowKey?: string;
  publishedHost?: string;
  allowWrites: boolean;
  cacheTtlSeconds: number;
  cacheMaxEntries: number;
  logLevel: "silent" | "error" | "info";
};

export const LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];

function chooseCredentials(env: NodeJS.ProcessEnv): Credentials {
  const apiKey = env.BING_API_KEY?.trim();
  const accessToken = env.BING_ACCESS_TOKEN?.trim();
  const clientId = env.BING_CLIENT_ID?.trim();
  const clientSecret = env.BING_CLIENT_SECRET?.trim();
  const refreshToken = env.BING_REFRESH_TOKEN?.trim();
  const hasRefresh = !!(clientId || clientSecret || refreshToken);
  if (Number(!!apiKey) + Number(!!accessToken) + Number(hasRefresh) !== 1) {
    throw new Error("Configure exactly one Bing authentication mode: API key, access token, or OAuth refresh credentials.");
  }
  if (apiKey) return { mode: "key", apiKey };
  if (accessToken) {
    if (!/^[!-~]+$/.test(accessToken)) throw new Error("BING_ACCESS_TOKEN has an invalid value.");
    return { mode: "bearer", accessToken };
  }
  if (clientId && clientSecret && refreshToken) return { mode: "oauth", clientId, clientSecret, refreshToken };
  throw new Error("OAuth refresh requires BING_CLIENT_ID, BING_CLIENT_SECRET and BING_REFRESH_TOKEN.");
}

const settings = z.object({
  SITE_URL: webUrl.optional(),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8789),
  API_TOKEN: z.string().regex(/^[!-~]+$/).optional(),
  INDEXNOW_KEY: z.string().regex(/^[a-zA-Z0-9-]{8,128}$/).optional(),
  COMPOSE_HTTP_BIND_IP: z.string().min(1).optional(),
  ALLOW_WRITES: z.enum(["true", "false"]).default("false"),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(86400).default(900),
  CACHE_MAX_ENTRIES: z.coerce.number().int().min(1).max(10000).default(200),
  LOG_LEVEL: z.enum(["silent", "error", "info"]).default("info"),
});

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const result = settings.safeParse({
    ...env,
    SITE_URL: env.SITE_URL?.trim() || undefined,
    API_TOKEN: env.API_TOKEN?.trim() || undefined,
    INDEXNOW_KEY: env.INDEXNOW_KEY?.trim() || undefined,
  });
  if (!result.success) {
    throw new Error("Invalid configuration: " + result.error.issues.map((issue) => issue.path.join(".")).join(", ") + ".");
  }
  const data = result.data;
  return {
    credentials: chooseCredentials(env),
    siteUrl: data.SITE_URL,
    host: data.HOST,
    port: data.PORT,
    apiToken: data.API_TOKEN,
    indexNowKey: data.INDEXNOW_KEY,
    publishedHost: data.COMPOSE_HTTP_BIND_IP,
    allowWrites: data.ALLOW_WRITES === "true",
    cacheTtlSeconds: data.CACHE_TTL_SECONDS,
    cacheMaxEntries: data.CACHE_MAX_ENTRIES,
    logLevel: data.LOG_LEVEL,
  };
}

export function loadConfig(): Config {
  try {
    loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Could not read .env.");
  }
  return parseConfig(process.env);
}
