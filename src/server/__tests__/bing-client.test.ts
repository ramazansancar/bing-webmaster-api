import assert from "node:assert/strict";
import { test } from "node:test";
import { BingClient } from "../bing-client.js";
import { submitIndexNow } from "../indexnow-client.js";
import { publicError } from "../lib/errors.js";
import { operations } from "../lib/operations.js";

function operation(name: string) {
  const found = operations.find((candidate) => candidate.name === name);
  assert.ok(found);
  return found;
}

test("API key uses the fixed JSON endpoint and sends GET values unquoted", async () => {
  const input = { siteUrl: "https://example.com/", query: 'ä "&"', page: "https://example.com/a?x=1&y=2" };
  const payload = [{ Clicks: 4, Date: "/Date(1316156400000-0700)/" }];
  const client = new BingClient({ mode: "key", apiKey: "fake+&key" }, async (endpoint, options) => {
    const url = new URL(String(endpoint));
    assert.equal(url.origin, "https://ssl.bing.com");
    assert.equal(url.pathname, "/webmaster/api.svc/json/GetQueryPageDetailStats");
    assert.equal(url.searchParams.get("apikey"), "fake+&key");
    assert.equal(url.searchParams.get("siteUrl"), input.siteUrl);
    assert.equal(url.searchParams.get("query"), input.query);
    assert.equal(url.searchParams.get("page"), input.page);
    assert.equal(options?.method, "GET");
    assert.equal(options?.redirect, "error");
    return Response.json({ d: payload });
  });
  assert.deepEqual(await client.call(operation("query_page_detail"), input), payload);
});

test("batch submission and removal use Bing POST JSON, including empty success", async () => {
  const input = { siteUrl: "https://example.com/", urlList: ["https://example.com/article"] };
  const calls: [string, unknown][] = [];
  const client = new BingClient({ mode: "key", apiKey: "fake" }, async (endpoint, options) => {
    assert.equal(options?.method, "POST");
    assert.equal(new Headers(options?.headers).get("Content-Type"), "application/json");
    calls.push([new URL(String(endpoint)).pathname, JSON.parse(String(options?.body)) as unknown]);
    return new Response(null, { status: 204 });
  });
  const feed = { siteUrl: input.siteUrl, feedUrl: "https://example.com/sitemap.xml" };
  assert.equal(await client.call(operation("submit_urls"), input), null);
  assert.equal(await client.call(operation("remove_sitemap"), feed), null);
  assert.deepEqual(calls, [
    ["/webmaster/api.svc/json/SubmitUrlBatch", input],
    ["/webmaster/api.svc/json/RemoveFeed", feed],
  ]);
});

test("read retries WCF throttling but writes never retry", async () => {
  let requests = 0;
  const delays: number[] = [];
  const client = new BingClient({ mode: "key", apiKey: "example-secret" }, async () => {
    requests++;
    return Response.json({ ErrorCode: 4, Message: "example-secret" }, { status: 400, headers: { "Retry-After": "1" } });
  }, async (ms) => { delays.push(ms); });
  for (const name of ["queries", "submit_url"]) {
    await assert.rejects(client.call(operation(name), {}), (error: unknown) => {
      const failure = publicError(error);
      assert.equal(failure.status, 429);
      assert.equal(failure.body.error.upstreamCode, 4);
      assert.doesNotMatch(JSON.stringify(failure), /example-secret/);
      return true;
    });
  }
  assert.equal(requests, 4);
  assert.deepEqual(delays, [1000, 1000]);
});

test("concurrent OAuth requests share a refresh and send only the access token to the API", async () => {
  let exchanges = 0;
  const client = new BingClient({
    mode: "oauth", clientId: "client", clientSecret: "fake-secret", refreshToken: "fake-refresh",
  }, async (endpoint, options) => {
    const url = new URL(String(endpoint));
    const headers = new Headers(options?.headers);
    assert.equal(url.hostname, "www.bing.com");
    if (url.pathname === "/webmasters/oauth/token") {
      exchanges++;
      assert.equal(options?.method, "POST");
      assert.ok(options.body instanceof URLSearchParams);
      assert.equal(options.body.get("grant_type"), "refresh_token");
      assert.equal(options.body.get("refresh_token"), "fake-refresh");
      assert.equal(options.body.get("client_secret"), "fake-secret");
      return Response.json({ access_token: "new-token", expires_in: 3600 });
    }
    assert.equal(url.searchParams.has("apikey"), false);
    assert.equal(headers.get("Authorization"), "Bearer new-token");
    return Response.json({ d: [] });
  });
  await Promise.all([client.call(operation("sites"), {}), client.call(operation("queries"), { siteUrl: "https://example.com/" })]);
  assert.equal(exchanges, 1);
});

test("directory browse sends nested filters with Bing POST without treating it as a write", async () => {
  const client = new BingClient({ mode: "key", apiKey: "fake" }, async (endpoint, options) => {
    assert.equal(new URL(String(endpoint)).pathname, "/webmaster/api.svc/json/GetChildrenUrlInfo");
    assert.equal(options?.method, "POST");
    assert.deepEqual(JSON.parse(String(options?.body)), {
      siteUrl: "https://example.com/", url: "example.com", page: 1,
      filterProperties: { CrawlDateFilter: 1, DiscoveredDateFilter: 0, DocFlagsFilters: 0, HttpCodeFilters: 4 },
    });
    return Response.json({ d: [] });
  });
  const browse = operation("url_children");
  assert.equal(browse.write, undefined);
  await client.call(browse, {
    siteUrl: "https://example.com/", url: "example.com", page: 1,
    CrawlDateFilter: 1, DiscoveredDateFilter: 0, DocFlagsFilters: 0, HttpCodeFilters: 4,
  });
});

test("IndexNow submits one host and preserves the distinction between received and pending", async () => {
  const key = "fake-key-for-tests";
  const url = "https://example.com/docs/start";
  const keyLocation = "https://example.com/docs/key.txt";
  const fetcher: typeof fetch = async (endpoint, options) => {
    assert.equal(String(endpoint), "https://api.indexnow.org/indexnow");
    assert.equal(options?.redirect, "error");
    assert.deepEqual(JSON.parse(String(options?.body)), { host: "example.com", key, keyLocation, urlList: [url] });
    return new Response(null, { status: 202 });
  };
  assert.deepEqual(await submitIndexNow(key, { urlList: [url, url], keyLocation }, fetcher),
    { status: "pending_key_validation", submitted: 1 });

  const unexpected = async () => assert.fail("Invalid batches must stay local");
  await assert.rejects(submitIndexNow(key, { urlList: [url, "https://other.example/"] }, unexpected), /same host/);
  await assert.rejects(submitIndexNow(key, { urlList: ["https://example.com/outside"], keyLocation }, unexpected), /cover every URL/);
  const refused = await submitIndexNow(key, { urlList: [url] }, async () =>
    new Response(key, { status: 403 })).catch((error: unknown) => publicError(error));
  assert.match(JSON.stringify(refused), /indexnow_key_rejected/);
  assert.doesNotMatch(JSON.stringify(refused), /fake-key-for-tests/);
});
