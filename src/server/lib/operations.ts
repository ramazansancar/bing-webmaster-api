import { z } from "zod";

export const MAX_BATCH_SIZE = 500;
export const MAX_CONTENT_BYTES = 10 * 1024 * 1024;
export const MAX_INDEXNOW_BATCH_SIZE = 10_000;

export const webUrl = z.url({ protocol: /^https?$/ }).max(4096).refine((value) => {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
  const url = URL.parse(value);
  return url !== null && !url.username && !url.password && !value.includes("#");
}, "Use an absolute HTTP(S) URL without user credentials or fragments");

const siteUrl = webUrl.describe("Registered Bing site URL. Defaults to SITE_URL when configured.");
const pageUrl = webUrl.describe("Absolute page URL");
const feedUrl = webUrl.describe("Absolute sitemap or feed URL");
const query = z.string().min(1).max(1024).describe("Search query as it appears in Bing");
const page = z.int().min(0).max(32767).default(0).describe("Zero-based page number");
const directoryPage = z.int().min(0).max(65535).default(0).describe("Zero-based directory page number");
const keyword = z.string().min(1).max(1024).describe("Keyword to research, as people type it into Bing");
const country = z.string().regex(/^[a-z]{2}$/).describe("Market country code in lower case, such as us, de or tr");
const language = z.string().regex(/^[a-z]{2}-[A-Z]{2}$/).describe("Market language, such as en-US, de-DE or tr-TR");
const day = z.iso.date();
const startDate = day.describe("First day of the period, YYYY-MM-DD");
const endDate = day.describe("Last day of the period, YYYY-MM-DD");
const explorerUrl = z.string().min(1).max(4096).refine((value) => {
  if (/^https?:\/\//i.test(value)) return webUrl.safeParse(value).success;
  const target = value.replace(/^domain:/, "");
  return target.includes(".") && !/[:@]/.test(target.split("/")[0] ?? "") &&
    webUrl.safeParse("https://" + target).success;
}, "Use an HTTP(S) URL, a hostname with optional path, or domain:example.com")
  .describe("URL or Bing Site Explorer identifier, such as domain:example.com");

const bingCode = z.int().min(0).max(2147483647).describe("Numeric value from the Bing API reference");
const wireDate = z.string().regex(/^\/Date\(-?\d+(?:[+-]\d{4})?\)\/$/).optional()
  .describe("Bing serialized date, such as /Date(1735689600000)/");
const email = z.email().max(254);
const queryParameter = z.string().trim().min(1).max(1024).describe("Query parameter as registered in Bing");
const blockedUrl = z.strictObject({
  __type: z.literal("BlockedUrl:#Microsoft.Bing.Webmaster.Api").optional(),
  Date: wireDate,
  DaysToExpire: z.int().min(0).max(2147483647).optional(),
  EntityType: bingCode,
  RequestType: bingCode,
  Url: pageUrl,
});
const crawlSettings = z.strictObject({
  __type: z.literal("CrawlSettings:#Microsoft.Bing.Webmaster.Api").optional(),
  AjaxEnabled: z.boolean().optional(),
  CrawlRate: z.array(z.int().min(0).max(255)).length(24).describe("Hourly Bing crawl rates"),
  CrawlBoostAvailable: z.boolean().optional(),
  CrawlBoostEnabled: z.boolean().optional(),
});
const countrySettings = z.strictObject({
  __type: z.literal("CountryRegionSettings:#Microsoft.Bing.Webmaster.Api").optional(),
  Date: wireDate,
  TwoLetterIsoCountryCode: z.string().regex(/^[a-z]{2}$/i),
  Type: bingCode,
  Url: webUrl,
});
const siteRole = z.strictObject({
  __type: z.literal("SiteRoles:#Microsoft.Bing.Webmaster.Api").optional(),
  Date: wireDate,
  DelegatedCode: z.string().min(1).optional(),
  DelegatedCodeOwnerEmail: email.optional(),
  DelegatorEmail: email.optional(),
  Email: email,
  Expired: z.boolean().optional(),
  Role: bingCode,
  Site: webUrl,
  VerificationSite: webUrl.optional(),
});
const directoryFilters = {
  CrawlDateFilter: bingCode.default(0),
  DiscoveredDateFilter: bingCode.default(0),
  DocFlagsFilters: bingCode.default(0),
  HttpCodeFilters: bingCode.default(0),
};
const urlList = z.array(pageUrl).min(1).max(MAX_INDEXNOW_BATCH_SIZE);

export type Operation = {
  name: string;
  path: string;
  summary: string;
  bingMethod: string;
  input: z.ZodObject;
  httpMethod: "GET" | "POST" | "DELETE";
  bingVerb: "GET" | "POST";
  write?: true;
  fresh?: true;
  destructive?: true;
  explicitSite?: true;
  indexNow?: true;
  numeric?: readonly string[];
  booleans?: readonly string[];
  toBody?: (input: Record<string, unknown>) => Record<string, unknown>;
};

const siteInput = { siteUrl };
const urlInput = { siteUrl, url: pageUrl };
const feedInput = { siteUrl, feedUrl };
const queryParameterInput = { siteUrl, queryParameter };
const deepLinkInput = {
  siteUrl, market: language, searchUrl: pageUrl, deepLinkUrl: pageUrl,
};

function read(
  name: string, path: string, bingMethod: string, summary: string,
  fields: z.ZodRawShape = siteInput,
  options: Pick<Operation, "numeric" | "booleans" | "fresh"> = {},
): Operation {
  return { name, path, bingMethod, summary, input: z.strictObject(fields), httpMethod: "GET", bingVerb: "GET", ...options };
}

function write(
  name: string, path: string, bingMethod: string, summary: string,
  fields: z.ZodRawShape,
  options: Pick<Operation, "destructive" | "explicitSite" | "numeric" | "booleans"> &
    { httpMethod?: "POST" | "DELETE" } = {},
): Operation {
  return {
    name, path, bingMethod, summary, input: z.strictObject(fields),
    httpMethod: "POST",
    bingVerb: "POST",
    write: true,
    ...options,
  };
}

const contentFields = {
  ...urlInput,
  httpMessage: z.base64().min(1).max(4 * Math.ceil(MAX_CONTENT_BYTES / 3)),
  structuredData: z.base64().max(4 * Math.ceil(MAX_CONTENT_BYTES / 3)).default(""),
  dynamicServing: z.int().min(0).max(5).default(0),
};

export const operations: readonly Operation[] = [
  read("sites", "/sites", "GetUserSites", "List sites available to the Bing account", {}),
  read("site_roles", "/sites/roles", "GetSiteRoles", "List delegated access to the site",
    { siteUrl, includeAllSubdomains: z.boolean().default(false) }, { booleans: ["includeAllSubdomains"] }),
  write("add_site", "/sites", "AddSite", "Register an explicit site in the Bing account",
    siteInput, { explicitSite: true }),
  write("remove_site", "/sites", "RemoveSite", "Remove an explicit site from the Bing account",
    siteInput, { explicitSite: true, destructive: true, httpMethod: "DELETE" }),
  write("verify_site", "/sites/verify", "VerifySite", "Ask Bing to verify an explicit site",
    siteInput, { explicitSite: true }),
  write("add_site_role", "/sites/roles", "AddSiteRoles", "Grant another user access to the site",
    { siteUrl, delegatedUrl: webUrl, userEmail: email, authenticationCode: z.string().min(1),
      isAdministrator: z.boolean(), isReadOnly: z.boolean() },
    { explicitSite: true, booleans: ["isAdministrator", "isReadOnly"] }),
  write("remove_site_role", "/sites/roles", "RemoveSiteRole", "Revoke another user's site access",
    { siteUrl, siteRole }, { explicitSite: true, destructive: true, httpMethod: "DELETE" }),
  read("timeseries", "/timeseries", "GetRankAndTrafficStats", "Get Bing search traffic and ranking over time"),
  read("queries", "/queries", "GetQueryStats", "Get statistics for the top search queries"),
  read("pages", "/pages", "GetPageStats", "Get statistics for the top pages"),
  read("query_traffic", "/queries/traffic", "GetQueryTrafficStats", "Get traffic over time for a search query",
    { siteUrl, query }),
  read("query_pages", "/queries/pages", "GetQueryPageStats", "Get page statistics for a search query",
    { siteUrl, query }),
  read("page_queries", "/pages/queries", "GetPageQueryStats", "Get search query statistics for a page",
    { siteUrl, page: pageUrl }),
  read("query_page_detail", "/queries/page-detail", "GetQueryPageDetailStats", "Get detailed statistics for a query and page",
    { siteUrl, query, page: pageUrl }),
  read("crawl_stats", "/crawl/stats", "GetCrawlStats", "Get Bingbot crawl statistics"),
  read("crawl_issues", "/crawl/issues", "GetCrawlIssues", "Get URLs with reported crawl issues"),
  read("crawl_settings", "/crawl/settings", "GetCrawlSettings", "Read Bingbot crawl settings"),
  write("save_crawl_settings", "/crawl/settings", "SaveCrawlSettings", "Update the site's Bingbot crawl settings",
    { siteUrl, crawlSettings }),
  read("fetched_urls", "/crawl/fetches", "GetFetchedUrls", "List recent Bingbot fetch requests",
    siteInput, { fresh: true }),
  read("fetched_url_details", "/crawl/fetches/url", "GetFetchedUrlDetails", "Get the status and details of a Bingbot fetch",
    urlInput, { fresh: true }),
  write("fetch_url", "/crawl/fetches", "FetchUrl", "Request a Bingbot fetch for a page", urlInput),
  read("url_info", "/url", "GetUrlInfo", "Get Bing crawl and index information for a URL or domain",
    { siteUrl, url: explorerUrl }),
  read("url_traffic", "/url/traffic", "GetUrlTrafficInfo", "Get Bing search traffic for a URL",
    { siteUrl, url: explorerUrl }),
  {
    ...read("url_children", "/url/children", "GetChildrenUrlInfo", "List child URLs for a Site Explorer directory",
      { siteUrl, url: explorerUrl, page: directoryPage, ...directoryFilters },
      { numeric: ["page", ...Object.keys(directoryFilters)] }),
    bingVerb: "POST",
    toBody: ({ siteUrl, url, page, ...filterProperties }) => ({ siteUrl, url, page, filterProperties }),
  },
  read("url_children_traffic", "/url/children/traffic", "GetChildrenUrlTrafficInfo", "Get Bing search traffic for child URLs",
    { siteUrl, url: explorerUrl, page: directoryPage }, { numeric: ["page"] }),
  read("backlink_counts", "/links", "GetLinkCounts", "Get backlink counts by target URL",
    { siteUrl, page }, { numeric: ["page"] }),
  read("url_backlinks", "/links/url", "GetUrlLinks", "Get inbound links for a target URL",
    { siteUrl, link: pageUrl, page }, { numeric: ["page"] }),
  read("connected_pages", "/links/connected", "GetConnectedPages", "List connected pages in Bing"),
  write("add_connected_page", "/links/connected", "AddConnectedPage", "Register a connected page",
    { siteUrl, masterUrl: pageUrl }),
  read("sitemaps", "/sitemaps", "GetFeeds", "List registered sitemaps and feeds"),
  read("sitemap_details", "/sitemaps/details", "GetFeedDetails", "Get child feeds and details for a sitemap index", feedInput),
  read("keyword", "/keywords", "GetKeyword", "Get Bing search impressions for a keyword in a market and period",
    { q: keyword, country, language, startDate, endDate }),
  read("related_keywords", "/keywords/related", "GetRelatedKeywords", "Get related keywords and their Bing impressions in a market and period",
    { q: keyword, country, language, startDate, endDate }),
  read("keyword_stats", "/keywords/history", "GetKeywordStats", "Get weekly Bing impressions for a keyword in a market",
    { q: keyword, country, language }),
  read("submission_quota", "/submission/quota", "GetUrlSubmissionQuota", "Get the site's current Bing URL submission quota",
    siteInput, { fresh: true }),
  read("content_quota", "/submission/content/quota", "GetContentSubmissionQuota", "Get the site's current Bing content submission quota",
    siteInput, { fresh: true }),
  {
    ...write("submit_content", "/submission/content", "SubmitContent",
      "Send page content as a base64-encoded HTTP response to Bing", contentFields, { numeric: ["dynamicServing"] }),
    input: z.strictObject(contentFields).refine(({ httpMessage, structuredData }) =>
      Buffer.byteLength(httpMessage, "base64") + Buffer.byteLength(structuredData, "base64") <= MAX_CONTENT_BYTES,
    { path: ["httpMessage"], message: "Combined decoded content must fit within 10 MiB" }),
  },
  write("submit_url", "/submission/url", "SubmitUrl", "Submit a URL for Bing to consider for crawling and indexing", urlInput),
  write("submit_urls", "/submission/urls", "SubmitUrlBatch", "Submit a batch of up to 500 URLs to Bing",
    { siteUrl, urlList: z.array(pageUrl).min(1).max(MAX_BATCH_SIZE) }),
  write("submit_sitemap", "/sitemaps", "SubmitFeed", "Submit a sitemap or feed to Bing", feedInput),
  write("remove_sitemap", "/sitemaps", "RemoveFeed", "Remove a registered sitemap or feed from Bing",
    feedInput, { destructive: true, httpMethod: "DELETE" }),
  read("blocked_urls", "/blocks/urls", "GetBlockedUrls", "List URLs and directories blocked in Bing"),
  write("block_url", "/blocks/urls", "AddBlockedUrl", "Block a page or directory in Bing",
    { siteUrl, blockedUrl }, { destructive: true }),
  write("unblock_url", "/blocks/urls", "RemoveBlockedUrl", "Remove a URL or directory block",
    { siteUrl, blockedUrl }, { httpMethod: "DELETE" }),
  read("page_preview_blocks", "/blocks/previews", "GetActivePagePreviewBlocks", "List active page preview blocks"),
  write("block_page_preview", "/blocks/previews", "AddPagePreviewBlock", "Block the search preview for a page",
    { ...urlInput, reason: bingCode }, { destructive: true, numeric: ["reason"] }),
  write("unblock_page_preview", "/blocks/previews", "RemovePagePreviewBlock", "Remove a page preview block",
    urlInput, { httpMethod: "DELETE" }),
  read("deep_link_blocks", "/blocks/deep-links", "GetDeepLinkBlocks", "List Bing deep link blocks"),
  write("block_deep_link", "/blocks/deep-links", "AddDeepLinkBlock", "Block a deep link for a market",
    deepLinkInput, { destructive: true }),
  write("unblock_deep_link", "/blocks/deep-links", "RemoveDeepLinkBlock", "Remove a deep link block",
    deepLinkInput, { httpMethod: "DELETE" }),
  read("query_parameters", "/settings/query-parameters", "GetQueryParameters", "List URL normalization parameters"),
  write("add_query_parameter", "/settings/query-parameters", "AddQueryParameter", "Register a URL normalization parameter",
    queryParameterInput),
  write("remove_query_parameter", "/settings/query-parameters", "RemoveQueryParameter", "Remove a URL normalization parameter",
    queryParameterInput, { destructive: true, httpMethod: "DELETE" }),
  write("toggle_query_parameter", "/settings/query-parameters/status", "EnableDisableQueryParameter", "Enable or disable URL normalization for a parameter",
    { ...queryParameterInput, isEnabled: z.boolean() }, { booleans: ["isEnabled"] }),
  read("country_settings", "/settings/regions", "GetCountryRegionSettings", "List regional targets for the site"),
  write("add_country_setting", "/settings/regions", "AddCountryRegionSettings", "Add a geographic target to the site",
    { siteUrl, settings: countrySettings }),
  write("remove_country_setting", "/settings/regions", "RemoveCountryRegionSettings", "Remove a geographic target from the site",
    { siteUrl, settings: countrySettings }, { destructive: true, httpMethod: "DELETE" }),
  {
    ...write("indexnow_submit", "/indexnow/submit", "IndexNow", "Notify IndexNow about changed URLs",
      { urlList, keyLocation: webUrl.optional() }),
    indexNow: true,
  },
];

export function usesDefaultSite(operation: Operation): boolean {
  return !operation.explicitSite && Object.hasOwn(operation.input.shape, "siteUrl");
}

export function inputSchema(operation: Operation, defaultSite?: string) {
  if (defaultSite && usesDefaultSite(operation)) {
    return operation.input.safeExtend({ siteUrl: siteUrl.optional() });
  }
  return operation.input;
}

export function queryInput(operation: Operation, params: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = Object.create(null);
  for (const [key, value] of params) {
    if (Object.hasOwn(input, key)) return { duplicateParameter: true };
    if (operation.numeric?.includes(key) && /^\d+$/.test(value)) input[key] = Number(value);
    else if (operation.booleans?.includes(key) && /^(true|false)$/.test(value)) input[key] = value === "true";
    else input[key] = value;
  }
  return input;
}
