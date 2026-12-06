import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { parseConfig } from "../config.js";
import { createApp } from "../http/app.js";
import { operations } from "../lib/operations.js";
import { WebmasterService } from "../lib/service.js";
import { createMcpServer } from "../mcp/server.js";

const site = "https://property.example/";
const config = parseConfig({ BING_API_KEY: "fake-test-key", SITE_URL: site, LOG_LEVEL: "silent" });
const base = "http://127.0.0.1:8789";

test("HTTP protects network binds and rejects unsafe browser origins without a local bearer token", async () => {
  assert.throws(() => createApp({ ...config, host: "0.0.0.0" }), /API_TOKEN/);
  const protectedApp = createApp({ ...config, host: "0.0.0.0", apiToken: "local-test-token" });
  assert.equal((await protectedApp.request("/health")).status, 200);
  const rejected = await protectedApp.request("/");
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.get("WWW-Authenticate"), "Bearer");
  assert.equal((await protectedApp.request("/", { headers: { Authorization: "Bearer local-test-token" } })).status, 200);
  const local = createApp(config);
  assert.equal((await local.request("http://example.com/")).status, 403);
  assert.equal((await local.request(base, { headers: { Origin: "https://example.org" } })).status, 403);
  assert.equal((await local.request(base)).status, 200);
  const composeConfig = parseConfig({
    BING_API_KEY: "fake-test-key",
    HOST: "0.0.0.0",
    COMPOSE_HTTP_BIND_IP: "127.0.0.1",
    LOG_LEVEL: "silent",
  });
  const compose = createApp(composeConfig);
  assert.equal((await compose.request(base)).status, 200);
  assert.equal((await compose.request("http://example.com/")).status, 403);
  assert.equal((await compose.request(base, { headers: { Origin: "https://example.org" } })).status, 403);
  const published = { ...composeConfig, publishedHost: "0.0.0.0" };
  assert.throws(() => createApp(published), /API_TOKEN/);
  const production = createApp({ ...published, apiToken: "local-test-token" });
  assert.equal((await production.request("http://example.com/")).status, 401);
  assert.equal((await production.request("http://example.com/", {
    headers: { Authorization: "Bearer local-test-token" },
  })).status, 200);
});

test("HTTP validates inputs, caches reads, and bypasses cache for quota reads", async () => {
  let calls = 0;
  const service = new WebmasterService(config, {
    async call(op, input) { calls++; return { method: op.bingMethod, ...input }; },
  });
  const app = createApp(config, service);
  const path = base + "/links?page=2";
  const first = await app.request(path);
  assert.equal(first.headers.get("X-Cache"), "MISS");
  assert.deepEqual(await first.json(), { data: { method: "GetLinkCounts", siteUrl: site, page: 2 } });
  assert.equal((await app.request(path)).headers.get("X-Cache"), "HIT");
  assert.equal((await app.request(path + "&page=3")).status, 400);
  assert.equal((await app.request(base + "/links?page=bad")).status, 400);
  assert.equal((await app.request(base + "/url?url=https%3A%2F%2F")).status, 400);
  assert.equal((await app.request(base + "/url?url=domain%3Aexample.com")).status, 200);
  assert.equal((await app.request(base + "/submission/quota")).headers.get("X-Cache"), "BYPASS");
  assert.equal((await app.request(base + "/submission/quota")).headers.get("X-Cache"), "BYPASS");
  assert.equal(calls, 4);
  assert.equal((await app.request(base + "/cache", { method: "DELETE" })).status, 200);
  assert.equal((await app.request(path)).headers.get("X-Cache"), "MISS");
});

test("HTTP and OpenAPI gate writes, validate JSON input and invalidate cached reads", async () => {
  const enabled = { ...config, allowWrites: true };
  const calls: string[] = [];
  const service = new WebmasterService(enabled, { async call(op) { calls.push(op.bingMethod); return null; } });
  const app = createApp(enabled, service);
  const submission = base + "/submission/urls";
  const json = (body: string) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body });
  const body = JSON.stringify({ urlList: [site + "article"] });
  const disabled = createApp(config);
  assert.equal((await disabled.request(submission, json(body))).status, 403);
  assert.equal((await app.request(submission, { method: "POST", body })).status, 415);
  assert.equal((await app.request(submission, json("{"))).status, 400);
  assert.equal((await app.request(submission, json(JSON.stringify({ urlList: Array(501).fill(site) })))).status, 400);

  const sitemaps = base + "/sitemaps";
  assert.equal((await app.request(sitemaps)).headers.get("X-Cache"), "MISS");
  const largeBody = " ".repeat(3 * 1024 * 1024) + body;
  const write = await app.request(submission, json(largeBody));
  assert.equal(write.status, 200);
  assert.deepEqual(await write.json(), { data: null });
  assert.equal((await app.request(sitemaps)).headers.get("X-Cache"), "MISS");
  assert.deepEqual(calls, ["GetFeeds", "SubmitUrlBatch", "GetFeeds"]);

  const inactiveSpec = await (await disabled.request(base + "/openapi.json")).text();
  assert.doesNotMatch(inactiveSpec, /"\/submission\/urls"/);
  const activeSpec = await (await app.request(base + "/openapi.json")).text();
  assert.match(activeSpec, /"\/submission\/urls"/);
  assert.ok(!activeSpec.includes(site), "OpenAPI must omit the configured site");
});

test("writes prevent reads in flight from repopulating the cache with stale state", async () => {
  let finishRead: ((data: number) => void) | undefined;
  const sitemaps = operations.find((op) => op.name === "sitemaps");
  const submit = operations.find((op) => op.name === "submit_sitemap");
  assert.ok(sitemaps && submit);
  const service = new WebmasterService({ ...config, allowWrites: true }, {
    async call(op) {
      if (op.write) return null;
      return new Promise<number>((resolve) => { finishRead = resolve; });
    },
  });
  const first = service.run(sitemaps, {});
  const duplicate = service.run(sitemaps, {});
  await service.run(submit, { feedUrl: site + "sitemap.xml" });
  assert.ok(finishRead);
  finishRead(1);
  assert.deepEqual(await first, { data: 1, cache: "MISS" });
  assert.deepEqual(await duplicate, { data: 1, cache: "MISS" });
  assert.equal(service.cacheStats().entries, 0);
});

test("MCP discovery and tool calls use the shared schema and respect write access", async () => {
  for (const allowWrites of [false, true]) {
    const settings = { ...config, allowWrites };
    const service = new WebmasterService(settings, { async call(_op, input) { return input; } });
    const server = createMcpServer(settings, service);
    const client = new Client({ name: "test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      assert.equal(tools.length, allowWrites ? 57 : 33);
      assert.ok(!tools.some((tool) => tool.name === "bing_indexnow_submit"));
      assert.ok(!JSON.stringify(tools).includes(site), "MCP discovery must omit the configured site");
      assert.equal(tools.find((tool) => tool.name === "bing_remove_sitemap")?.annotations?.destructiveHint, allowWrites ? true : undefined);
      const result = await client.callTool({ name: "bing_url_children", arguments: { url: "domain:example.com" } });
      assert.deepEqual(result.structuredContent, {
        data: {
          siteUrl: site, url: "domain:example.com", page: 0,
          CrawlDateFilter: 0, DiscoveredDateFilter: 0, DocFlagsFilters: 0, HttpCodeFilters: 0,
        },
      });
      const invalid = await client.callTool({ name: "bing_query_pages", arguments: {} });
      assert.equal(invalid.isError, true);
    } finally {
      await client.close();
      await server.close();
    }
  }
});

test("management endpoints require writes, and site removal requires an explicit property", async () => {
  const writes = { ...config, allowWrites: true };
  const service = new WebmasterService(writes, { async call(op, input) { return { method: op.bingMethod, ...input }; } });
  const app = createApp(writes, service);
  const request = (method: string, input: unknown) => ({
    method, body: JSON.stringify(input), headers: { "Content-Type": "application/json" },
  });
  assert.equal((await createApp(config).request(base + "/crawl/fetches", request("POST", { url: site }))).status, 403);
  assert.equal((await app.request(base + "/sites", request("DELETE", {}))).status, 400);
  const removed = await app.request(base + "/sites", request("DELETE", { siteUrl: site }));
  assert.deepEqual(await removed.json(), { data: { method: "RemoveSite", siteUrl: site } });

  const roles = await app.request(base + "/sites/roles?includeAllSubdomains=true");
  assert.deepEqual(await roles.json(), { data: { method: "GetSiteRoles", siteUrl: site, includeAllSubdomains: true } });
  const filter = await app.request(base + "/url/children?url=domain%3Aexample.com&HttpCodeFilters=4");
  assert.equal(filter.status, 200);
  assert.equal((await filter.json() as { data: { HttpCodeFilters: number } }).data.HttpCodeFilters, 4);

  const content = await app.request(base + "/submission/content", request("POST", { url: site, httpMessage: "aGk=" }));
  assert.deepEqual(await content.json(), { data: {
    method: "SubmitContent", siteUrl: site, url: site, httpMessage: "aGk=", structuredData: "", dynamicServing: 0,
  } });
  assert.equal((await app.request(base + "/submission/content", request("POST", {
    url: site, httpMessage: "not base64",
  }))).status, 400);
});

test("IndexNow discovery requires its key and the write switch", async () => {
  const writes = { ...config, allowWrites: true, indexNowKey: "fake-key-for-tests" };
  const request = {
    method: "POST", body: JSON.stringify({ urlList: [site] }), headers: { "Content-Type": "application/json" },
  };
  const app = createApp(writes, new WebmasterService(writes, {
    async call() { assert.fail("IndexNow must use its separate upstream client"); },
  }, async (key, input) => {
    assert.equal(key, writes.indexNowKey);
    assert.deepEqual(input, { urlList: [site] });
    return { status: "received", submitted: 1 };
  }));
  const spec = await (await app.request(base + "/openapi.json")).json() as { paths: Record<string, unknown> };
  assert.ok(spec.paths["/indexnow/submit"]);
  assert.equal((await app.request(base + "/indexnow/submit", request)).headers.get("X-Cache"), "BYPASS");
  assert.equal((await createApp({ ...config, allowWrites: true }).request(base + "/indexnow/submit", request)).status, 503);
  assert.equal((await createApp({ ...writes, allowWrites: false }).request(base + "/indexnow/submit", request)).status, 403);

  const server = createMcpServer(writes);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    assert.equal((await client.listTools()).tools.length, 58);
  } finally {
    await client.close();
    await server.close();
  }
});

test("MCP site and role listings omit Bing ownership and delegation codes", async () => {
  const payload = [{ Url: site, IsVerified: true, AuthenticationCode: "hidden",
    DnsVerificationCode: "hidden-dns", DelegatedCode: "hidden-role" }];
  const service = new WebmasterService(config, { async call() { return payload; } });
  const server = createMcpServer(config, service);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    for (const name of ["bing_sites", "bing_site_roles"]) {
      const result = await client.callTool({ name, arguments: {} });
      assert.deepEqual(result.structuredContent, { data: [{ Url: site, IsVerified: true }] });
      assert.doesNotMatch(JSON.stringify(result.content), /hidden/);
    }
  } finally {
    await client.close();
    await server.close();
  }
});

test("keyword research validates the market and period and never sends a site", async () => {
  const service = new WebmasterService(config, {
    async call(op, input) { return { method: op.bingMethod, ...input }; },
  });
  const app = createApp(config, service);
  const query = "q=wahrheit+oder+pflicht&country=de&language=de-DE";
  const period = "&startDate=2026-11-01&endDate=2026-11-30";
  assert.deepEqual(await (await app.request(base + "/keywords/related?" + query + period)).json(), {
    data: {
      method: "GetRelatedKeywords", q: "wahrheit oder pflicht", country: "de", language: "de-DE",
      startDate: "2026-11-01", endDate: "2026-11-30",
    },
  });
  assert.deepEqual(await (await app.request(base + "/keywords/history?" + query)).json(), {
    data: { method: "GetKeywordStats", q: "wahrheit oder pflicht", country: "de", language: "de-DE" },
  });
  assert.equal((await app.request(base + "/keywords?" + query)).status, 400);
  assert.equal((await app.request(base + "/keywords?q=x&country=DE&language=de-DE" + period)).status, 400);
  assert.equal((await app.request(base + "/keywords?q=x&country=de&language=de" + period)).status, 400);
  assert.equal((await app.request(base + "/keywords?q=x&country=de&language=de-DE&startDate=1.11.2026&endDate=2026-11-30")).status, 400);
  assert.equal((await app.request(base + "/keywords?" + query + period + "&siteUrl=" + encodeURIComponent(site))).status, 400);
});
