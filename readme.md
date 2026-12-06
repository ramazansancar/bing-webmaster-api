# Bing Webmaster API

Local HTTP API, CLI and stdio MCP server for Bing Webmaster Tools. Read search performance, crawl and index information, backlinks, sitemaps and submission quota. Enable write operations to submit URLs and manage sitemaps.

All three interfaces use the same validation and Microsoft JSON/REST client. See the [Bing Webmaster API docs](https://learn.microsoft.com/en-us/bingwebmaster/) and [method reference](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi?view=bing-webmaster-dotnet).

## Setup

1. Add and verify a site in [Bing Webmaster Tools](https://www.bing.com/webmasters/).
2. Open **Settings → API Access → API Key** and generate an API key.
3. Copy `.env.example` to `.env`, set `BING_API_KEY` and optionally set `SITE_URL` to the property's exact registered URL.
4. Install dependencies with Node.js 22+ and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm check-access
pnpm build
pnpm start
```

`pnpm check-access` lists the sites accessible with the configured credentials. The environment overrides `.env`. For PowerShell, copy the template with `Copy-Item .env.example .env`.

### Authentication

| Setting | Purpose |
| --- | --- |
| `BING_API_KEY` | Bing API key for the account's verified sites |
| `BING_ACCESS_TOKEN` | Existing Bing OAuth bearer token |
| `BING_CLIENT_ID`, `BING_CLIENT_SECRET`, `BING_REFRESH_TOKEN` | Renew a Bing OAuth access token in the running process |
| `API_TOKEN` | Optional HTTP bearer token on loopback, required when publishing beyond loopback |

Choose one Bing authentication mode. For OAuth, register a client and complete the authorization code flow to obtain the initial tokens. Use `webmaster.read` for reads and `webmaster.manage` for writes. In refresh mode the integration keeps tokens in process memory. [Bing OAuth setup and scopes](https://learn.microsoft.com/en-us/bingwebmaster/oauth2)

The HTTP service is available at `127.0.0.1:8789` by default, including under Docker Compose. Bing credentials are enough for this setup. When `API_TOKEN` is set, send `Authorization: Bearer <token>` on every HTTP request except `GET /health`. Set `API_TOKEN` when exposing the service beyond loopback and use HTTPS at your reverse proxy.

## HTTP API and MCP tools

The running service exposes its schema at `GET /openapi.json`. Every site-scoped operation accepts `siteUrl` or uses `SITE_URL` when configured. The server uses the property's spelling as supplied, including a trailing slash.

| HTTP route | MCP tool | Additional input |
| --- | --- | --- |
| `GET /sites` | `bing_sites` | — |
| `GET /timeseries` | `bing_timeseries` | — |
| `GET /queries` | `bing_queries` | — |
| `GET /pages` | `bing_pages` | — |
| `GET /queries/traffic` | `bing_query_traffic` | `query` |
| `GET /queries/pages` | `bing_query_pages` | `query` |
| `GET /pages/queries` | `bing_page_queries` | `page` (URL) |
| `GET /queries/page-detail` | `bing_query_page_detail` | `query`, `page` (URL) |
| `GET /crawl/stats` | `bing_crawl_stats` | — |
| `GET /crawl/issues` | `bing_crawl_issues` | — |
| `GET /url` | `bing_url_info` | `url` |
| `GET /url/traffic` | `bing_url_traffic` | `url` |
| `GET /url/children` | `bing_url_children` | `url`, optional zero-based `page` |
| `GET /links` | `bing_backlink_counts` | Optional zero-based `page` |
| `GET /links/url` | `bing_url_backlinks` | `link` (URL), optional zero-based `page` |
| `GET /sitemaps` | `bing_sitemaps` | — |
| `GET /submission/quota` | `bing_submission_quota` | — |
| `POST /submission/url` | `bing_submit_url` | `url` |
| `POST /submission/urls` | `bing_submit_urls` | `urlList` (array) |
| `POST /sitemaps` | `bing_submit_sitemap` | `feedUrl` |
| `DELETE /sitemaps` | `bing_remove_sitemap` | `feedUrl` |

Send read inputs as query parameters and write inputs as a JSON body. The following requests use the default loopback configuration.

```sh
curl -sS 'http://127.0.0.1:8789/sites'

curl -sS -G \
  --data-urlencode 'siteUrl=https://example.com/' \
  --data-urlencode 'query=example term' \
  'http://127.0.0.1:8789/queries/pages'
```

Success returns `{"data": ...}` with Bing field names and date values intact. For example, Bing can send dates in `/Date(milliseconds±offset)/` format. Bing determines the reporting windows for these analytics methods. Failed requests return an `error` object with a stable `code`, a message and, when available, Bing's numeric `upstreamCode`.

### URL and sitemap writes

Set `ALLOW_WRITES=true` to enable writes and include the tools in MCP discovery. Bing allows up to 500 URLs per batch, subject to the site's available quota. Read the current quota with `GET /submission/quota` before sending a batch. Bing evaluates submitted URLs for crawling and indexing on its own schedule. [URL submission documentation](https://www.bing.com/webmasters/help/url-submission-62f2860b)

```sh
curl -sS -H 'Content-Type: application/json' \
  -d '{"siteUrl":"https://example.com/","urlList":["https://example.com/article"]}' \
  'http://127.0.0.1:8789/submission/urls'
```

### Caching and retries

The default read cache lasts 900 seconds and holds up to 200 entries per process. Configure `CACHE_TTL_SECONDS` and `CACHE_MAX_ENTRIES`, or set TTL to zero to disable it. HTTP responses report `X-Cache: HIT`, `MISS` or `BYPASS`. Use `GET /cache` to see cache statistics or `DELETE /cache` to clear it. Quota reads always call Bing. Transient read failures can be retried up to twice, and write calls are sent once.

## CLI

The CLI connects directly to Bing and prints JSON to stdout. Use `pnpm --silent cli` for piping.

```sh
pnpm cli --help
pnpm cli timeseries --siteUrl https://example.com/
pnpm cli url_info --url https://example.com/article
pnpm cli submit_urls --json '{"siteUrl":"https://example.com/","urlList":["https://example.com/article"]}'
```

## MCP

Run `pnpm build` and configure your MCP client to launch the compiled stdio server. The repository includes `.mcp.json` for clients that read project-level MCP configuration.

```json
{
  "mcpServers": {
    "bing-webmaster": {
      "command": "node",
      "args": ["/absolute/path/to/bing-webmaster-api/dist/server/mcp/stdio.js"],
      "cwd": "/absolute/path/to/bing-webmaster-api"
    }
  }
}
```

The server loads `.env` from its working directory. If your client does not support `cwd`, set the environment in the client or use Node's `--env-file=/absolute/path/to/bing-webmaster-api/.env` argument before the script. The HTTP process can run independently. MCP diagnostics go to stderr.

## Docker

Set `BING_API_KEY` in `.env` for local use.

```sh
docker compose up -d --build
docker compose logs -f bing-webmaster-api
```

Compose publishes on `127.0.0.1:8789`. To publish on a different host interface, set `HTTP_BIND_IP` and a separate `API_TOKEN` in the environment or `.env`. If your reverse proxy runs on the Docker network, it can reach the service by name with `API_TOKEN` set.

The container runs as a non-root user and checks `/health` for local liveness. To use its MCP server, point your client at `docker compose exec -T bing-webmaster-api node dist/server/mcp/stdio.js` from the project directory.

## Development

```sh
pnpm dev
pnpm mcp:dev
pnpm test
pnpm typecheck
pnpm build
```

The tests use simulated Bing responses and exercise the shared client, service, HTTP and MCP interfaces. `LOG_LEVEL` accepts `silent`, `error` or `info`. Diagnostic logs omit credentials, URLs and search queries.

## License

[MIT](license.md)
