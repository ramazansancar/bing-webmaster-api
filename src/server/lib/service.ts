import type { Config } from "../config.js";
import { BingClient } from "../bing-client.js";
import { submitIndexNow, type IndexNowInput } from "../indexnow-client.js";
import { ServiceError } from "./errors.js";
import { inputSchema, usesDefaultSite, type Operation } from "./operations.js";

type CacheEntry = { expiresAt: number; data: unknown };
type Result = { data: unknown; cache: "HIT" | "MISS" | "BYPASS" };

export class WebmasterService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(
    private readonly config: Config,
    private readonly client: Pick<BingClient, "call"> = new BingClient(config.credentials),
    private readonly notify = submitIndexNow,
  ) {}

  cacheStats() {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= Date.now()) this.cache.delete(key);
    }
    return { entries: this.cache.size, ttlSeconds: this.config.cacheTtlSeconds, maxEntries: this.config.cacheMaxEntries };
  }

  clearCache() {
    this.cache.clear();
    this.pending.clear();
  }

  async run(operation: Operation, input: unknown): Promise<Result> {
    if (operation.write && !this.config.allowWrites) {
      throw new ServiceError(403, "writes_disabled", "Set ALLOW_WRITES=true to enable Bing write operations.");
    }
    const parsed = inputSchema(operation, this.config.siteUrl).safeParse(input);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "request"))];
      throw new ServiceError(400, "invalid_input", "Invalid or missing input: " + fields.join(", ") + ".");
    }
    const params = parsed.data;
    if (this.config.siteUrl && usesDefaultSite(operation)) {
      params.siteUrl ??= this.config.siteUrl;
    }
    if (operation.indexNow) {
      return { data: await this.notify(this.config.indexNowKey, params as IndexNowInput), cache: "BYPASS" };
    }
    if (operation.write || operation.fresh || this.config.cacheTtlSeconds === 0) {
      try {
        return { data: await this.client.call(operation, params), cache: "BYPASS" };
      } finally {
        // A write may have reached Bing even when its response was lost.
        if (operation.write) this.clearCache();
      }
    }

    const key = JSON.stringify([operation.name, Object.entries(params).sort(([left], [right]) => left.localeCompare(right))]);
    const cached = this.cache.get(key);
    this.cache.delete(key);
    if (cached && cached.expiresAt > Date.now()) {
      this.cache.set(key, cached);
      return { data: cached.data, cache: "HIT" };
    }
    const pending = this.pending.get(key);
    if (pending) return { data: await pending, cache: "MISS" };
    const request = this.client.call(operation, params);
    this.pending.set(key, request);
    try {
      const data = await request;
      if (this.pending.get(key) === request) {
        this.cache.set(key, { data, expiresAt: Date.now() + this.config.cacheTtlSeconds * 1000 });
        const oldest = this.cache.keys().next().value;
        if (this.cache.size > this.config.cacheMaxEntries && oldest !== undefined) this.cache.delete(oldest);
      }
      return { data, cache: "MISS" };
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key);
    }
  }
}
