> [!IMPORTANT]
> Use [webmaster-gateway](https://github.com/ramazansancar/webmaster-gateway) for new setups. It covers Google Search Console, Bing Webmaster Tools, Yandex, IndexNow, Naver, Seznam, Baidu and technical SEO checks through one HTTP API, CLI and MCP server.
> webmaster-gateway gets maintenance priority. This repository may receive fixes and updates later.

# Bing Webmaster API

Local HTTP API, CLI and stdio MCP server for Bing Webmaster Tools. Read search performance, keyword research, crawl and index data, backlinks and sitemaps. Manage site access, crawl settings and URL blocks, and send URL changes through Bing Webmaster or IndexNow.

All three interfaces use the same validation and Microsoft JSON/REST client. See the [Bing Webmaster API docs](https://learn.microsoft.com/en-us/bingwebmaster/) and [method reference](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi?view=bing-webmaster-dotnet).

## Setup

### Get a Bing Webmaster API key

1. Sign in to [Bing Webmaster Tools](https://www.bing.com/webmasters/), then add and verify your site.
2. Open **Settings → API Access → API Key**. Accept the terms if prompted, then click **Generate API Key**.
3. Copy the key into the local `.env` file as shown below.

Bing issues one key per account for its verified sites. The redirect URI form belongs to **OAuth Client** setup. Use **API Key** for this setup. [Microsoft API access guide](https://learn.microsoft.com/en-us/bingwebmaster/getting-access)

### Configure the project

From the repository directory, run `cp .env.example .env` on macOS or Linux, or `Copy-Item .env.example .env` in PowerShell. Fill in your own values.

```dotenv
BING_API_KEY=replace-with-your-bing-api-key
SITE_URL=https://example.com/
```

`SITE_URL` is optional. Use the exact registered URL shown in Bing or returned by `pnpm check-access`. Keep credentials in the git-ignored `.env` file or your deployment's environment. Environment variables take precedence over `.env` when running the Node server directly.

### Run with Node.js

Install Node.js 22+ and pnpm, then run the following from the repository directory.

```sh
pnpm install --frozen-lockfile
pnpm check-access
pnpm build
pnpm start
```

`pnpm check-access` lists the sites accessible with the configured credentials. After `pnpm start`, open `http://127.0.0.1:8789/sites` to verify HTTP access. For a containerized setup, follow [Docker](#docker).

### Authentication

| Setting | Purpose |
| --- | --- |
| `BING_API_KEY` | Bing API key for the account's verified sites |
| `BING_ACCESS_TOKEN` | Existing Bing OAuth bearer token |
| `BING_CLIENT_ID`, `BING_CLIENT_SECRET`, `BING_REFRESH_TOKEN` | Renew a Bing OAuth access token in the running process |
| `API_TOKEN` | Optional HTTP bearer token on loopback, required when publishing beyond loopback |

Choose one Bing authentication mode. To use OAuth, register a client with the exact redirect URI of your own callback and complete the authorization code flow to obtain the initial tokens. The OAuth mode in this project starts with those tokens. Use `webmaster.read` for reads and `webmaster.manage` for writes. In refresh mode the integration keeps tokens in process memory. [Bing OAuth setup and scopes](https://learn.microsoft.com/en-us/bingwebmaster/oauth2)

The HTTP service is available at `127.0.0.1:8789` by default, including under Docker Compose. Bing credentials are enough for this setup. When `API_TOKEN` is set, send `Authorization: Bearer <token>` on every HTTP request except `GET /health`. Set `API_TOKEN` when exposing the service beyond loopback and use HTTPS at your reverse proxy.

## HTTP API and MCP tools

The running service exposes its schema at `GET /openapi.json`, a liveness check at `GET /health`, and the batch size limit at `GET /limits`. Every site-scoped operation accepts `siteUrl` or uses `SITE_URL` when configured. The server uses the property's spelling as supplied, including a trailing slash.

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
| `GET /url/children` | `bing_url_children` | `url`, optional zero-based `page` and Bing filter codes |
| `GET /links` | `bing_backlink_counts` | Optional zero-based `page` |
| `GET /links/url` | `bing_url_backlinks` | `link` (URL), optional zero-based `page` |
| `GET /sitemaps` | `bing_sitemaps` | — |
| `GET /submission/quota` | `bing_submission_quota` | — |
| `GET /keywords` | `bing_keyword` | `q`, `country`, `language`, `startDate`, `endDate`; no `siteUrl` |
| `GET /keywords/related` | `bing_related_keywords` | `q`, `country`, `language`, `startDate`, `endDate`; no `siteUrl` |
| `GET /keywords/history` | `bing_keyword_stats` | `q`, `country`, `language`; no `siteUrl` |
| `POST /submission/url` | `bing_submit_url` | `url` |
| `POST /submission/urls` | `bing_submit_urls` | `urlList` (array) |
| `POST /sitemaps` | `bing_submit_sitemap` | `feedUrl` |
| `DELETE /sitemaps` | `bing_remove_sitemap` | `feedUrl` |

The three keyword operations are Bing's keyword research: search impressions on Bing for any phrase, not only for queries that already reach your site. `country` is a lower-case market code (`us`, `de`, `tr`), `language` a market language (`en-US`, `de-DE`, `tr-TR`), and dates are `YYYY-MM-DD`. `Impressions` counts the exact phrase and `BroadImpressions` includes close variants. [GetRelatedKeywords reference](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.getrelatedkeywords?view=bing-webmaster-dotnet)

### Site management, crawl and indexing

| HTTP route | MCP tool | Additional input |
| --- | --- | --- |
| `POST /sites` | `bing_add_site` | Explicit `siteUrl` |
| `DELETE /sites` | `bing_remove_site` | Explicit `siteUrl` |
| `POST /sites/verify` | `bing_verify_site` | Explicit `siteUrl` |
| `GET /sites/roles` | `bing_site_roles` | Optional `includeAllSubdomains` |
| `POST /sites/roles` | `bing_add_site_role` | Explicit `siteUrl`, `delegatedUrl`, `userEmail`, `authenticationCode`, `isAdministrator`, `isReadOnly` |
| `DELETE /sites/roles` | `bing_remove_site_role` | Explicit `siteUrl`, `siteRole` |
| `GET /crawl/settings` | `bing_crawl_settings` | — |
| `POST /crawl/settings` | `bing_save_crawl_settings` | `crawlSettings` |
| `GET /crawl/fetches` | `bing_fetched_urls` | — |
| `GET /crawl/fetches/url` | `bing_fetched_url_details` | `url` |
| `POST /crawl/fetches` | `bing_fetch_url` | `url` |
| `GET /url/children/traffic` | `bing_url_children_traffic` | `url`, optional zero-based `page` |
| `GET /sitemaps/details` | `bing_sitemap_details` | `feedUrl` |
| `GET /links/connected` | `bing_connected_pages` | — |
| `POST /links/connected` | `bing_add_connected_page` | `masterUrl` |
| `GET /submission/content/quota` | `bing_content_quota` | — |
| `POST /submission/content` | `bing_submit_content` | `url`, `httpMessage`, optional `structuredData` and `dynamicServing` |

Site Explorer accepts the optional numeric `CrawlDateFilter`, `DiscoveredDateFilter`, `DocFlagsFilters`, and `HttpCodeFilters` arguments. Fetch requests ask Bingbot to visit a URL. Read the resulting fetch status with `GET /crawl/fetches/url`. [Site Explorer filters](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.filterproperties?view=bing-webmaster-dotnet)

### URL blocks and site settings

| HTTP route | MCP tool | Additional input |
| --- | --- | --- |
| `GET /blocks/urls` | `bing_blocked_urls` | — |
| `POST /blocks/urls` | `bing_block_url` | `blockedUrl` |
| `DELETE /blocks/urls` | `bing_unblock_url` | `blockedUrl` |
| `GET /blocks/previews` | `bing_page_preview_blocks` | — |
| `POST /blocks/previews` | `bing_block_page_preview` | `url`, numeric `reason` |
| `DELETE /blocks/previews` | `bing_unblock_page_preview` | `url` |
| `GET /blocks/deep-links` | `bing_deep_link_blocks` | — |
| `POST /blocks/deep-links` | `bing_block_deep_link` | `market`, `searchUrl`, `deepLinkUrl` |
| `DELETE /blocks/deep-links` | `bing_unblock_deep_link` | `market`, `searchUrl`, `deepLinkUrl` |
| `GET /settings/query-parameters` | `bing_query_parameters` | — |
| `POST /settings/query-parameters` | `bing_add_query_parameter` | `queryParameter` |
| `DELETE /settings/query-parameters` | `bing_remove_query_parameter` | `queryParameter` |
| `POST /settings/query-parameters/status` | `bing_toggle_query_parameter` | `queryParameter`, `isEnabled` |
| `GET /settings/regions` | `bing_country_settings` | — |
| `POST /settings/regions` | `bing_add_country_setting` | `settings` |
| `DELETE /settings/regions` | `bing_remove_country_setting` | `settings` |

Use the running OpenAPI document for nested JSON fields. They use Bing's property names and numeric enum values. For site verification or access delegation, use the HTTP or CLI site and role results. The MCP listings omit ownership and delegation codes. [Microsoft method and type reference](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi?view=bing-webmaster-dotnet)

The Microsoft reference also lists two site-move methods that returned HTTP 404 when checked on the live JSON endpoint. Use the site-move controls in Bing Webmaster Tools if available for your account.

Send read inputs as query parameters and write inputs as a JSON body. The following requests use the default loopback configuration.

```sh
curl -sS 'http://127.0.0.1:8789/sites'

curl -sS -G \
  --data-urlencode 'siteUrl=https://example.com/' \
  --data-urlencode 'query=example term' \
  'http://127.0.0.1:8789/queries/pages'
```

Success returns `{"data": ...}` with Bing field names and date values intact. For example, Bing can send dates in `/Date(milliseconds±offset)/` format. Bing determines the reporting windows for these analytics methods. Failed requests return an `error` object with a stable `code`, a message and, when available, Bing's numeric `upstreamCode`.

### Write access and submissions

Set `ALLOW_WRITES=true` to enable write routes and list write tools in MCP. Bing allows up to 500 URLs per batch, subject to the site's available quota. Read the current quota with `GET /submission/quota` before sending a batch. Bing evaluates submitted URLs for crawling and indexing on its own schedule. [URL submission documentation](https://www.bing.com/webmasters/help/url-submission-62f2860b)

```sh
curl -sS -H 'Content-Type: application/json' \
  -d '{"siteUrl":"https://example.com/","urlList":["https://example.com/article"]}' \
  'http://127.0.0.1:8789/submission/urls'
```

For content submission, send a complete HTTP response as base64 in `httpMessage`. Optional `structuredData` takes base64 markup, and `dynamicServing` is an integer from 0 to 5. Check the separate content quota first. [Content Submission API](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.submitcontent?view=bing-webmaster-dotnet)

### IndexNow

Generate a key with the first command below, then publish a UTF-8 file named `<key>.txt` containing just that key at your site root. Set `INDEXNOW_KEY` in `.env`, and enable `ALLOW_WRITES`. Submit up to 10,000 changed URLs from one host using `POST /indexnow/submit`, `bing_indexnow_submit`, or the CLI command `indexnow_submit`. With a key file outside the site root, include its full URL in `keyLocation`. The service distinguishes receipt from pending key verification. [IndexNow protocol](https://www.indexnow.org/documentation)

```sh
node -e "console.log(require('node:crypto').randomBytes(16).toString('hex'))"
pnpm cli indexnow_submit --json '{"urlList":["https://example.com/article"]}'
```

### Caching and retries

The default read cache lasts 900 seconds and holds up to 200 entries per process. Configure `CACHE_TTL_SECONDS` and `CACHE_MAX_ENTRIES`, or set TTL to zero to disable it. HTTP responses report `X-Cache: HIT`, `MISS` or `BYPASS`. Use `GET /cache` to see cache statistics or `DELETE /cache` to clear it. Quota reads always call Bing. Transient read failures can be retried up to twice, and write calls are sent once.

## CLI

The CLI connects directly to the upstream API and prints JSON to stdout. Use `pnpm --silent cli` for piping. For large or nested inputs, use `--json-file request.json` or `--json-file -` to read from stdin.

```sh
pnpm cli --help
pnpm cli timeseries --siteUrl https://example.com/
pnpm cli url_info --url https://example.com/article
pnpm cli submit_urls --json '{"siteUrl":"https://example.com/","urlList":["https://example.com/article"]}'
```

## MCP setup

The MCP client starts its own stdio process and connects directly to Bing using your configured Bing credentials. The HTTP service can run independently.

1. Complete [setup](#setup) through `pnpm build`.
2. Open the repository in a client that supports project-level `.mcp.json`, or add a stdio server named `bing-webmaster` to your client's configuration. For clients that use an `mcpServers` JSON object, use the example below and replace both paths with your checkout's absolute path. Windows paths can use forward slashes, for example `C:/Projects/bing-webmaster-api`.
3. Reload the MCP configuration and run `bing_sites` with empty arguments to verify the connection.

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

The server loads `.env` from its working directory. If your client does not support `cwd`, add `--env-file=/absolute/path/to/bing-webmaster-api/.env` as the first Node argument and keep the script path absolute. MCP diagnostics go to stderr. Reload or restart the MCP server after changing credentials or `ALLOW_WRITES`.

## Docker

Follow [Configure the project](#configure-the-project) to create `.env`, then run these commands from the repository directory.

```sh
docker compose up -d --build
docker compose ps
```

### Local or network access

The default Compose setup publishes only on `127.0.0.1:8789`. Open `http://127.0.0.1:8789/sites` to verify the Bing connection. For network access, set `HTTP_BIND_IP` to the desired host interface address, such as `0.0.0.0` for all IPv4 interfaces, and configure a separate `API_TOKEN`. A reverse proxy on the Docker network can also reach `bing-webmaster-api:8789` with `API_TOKEN` set. Run `docker compose up -d` after changing these settings.

The container runs as a non-root user and checks `/health` for local liveness.

### Run MCP inside Docker

With the Compose service running, configure your MCP client to launch Docker with stdio. Replace the example directory with the absolute path to this project.

```json
{
  "mcpServers": {
    "bing-webmaster": {
      "command": "docker",
      "args": [
        "compose", "--project-directory", "/absolute/path/to/bing-webmaster-api",
        "exec", "-T", "bing-webmaster-api", "node", "dist/server/mcp/stdio.js"
      ]
    }
  }
}
```

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Bing rejects the configured credentials | Confirm that `BING_API_KEY` contains the active Webmaster API key. Run `pnpm check-access` or open `/sites` with Docker running. |
| A site is missing or returns `bing_forbidden` | Verify site access in Bing Webmaster Tools and use the exact URL returned by the site list. |
| HTTP returns `401` | Send the configured `API_TOKEN` as `Authorization: Bearer <token>`. |
| The MCP client cannot start the server | Verify that it can find `node` or `docker`, and that both the script path and environment file resolve. For Docker, check `docker compose ps`. |
| URL or sitemap tools are missing | Set `ALLOW_WRITES=true` and restart the process that serves the tools. |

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
