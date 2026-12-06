import { z } from "zod";

export const MAX_BATCH_SIZE = 500;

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
  numeric?: readonly string[];
  fixed?: Record<string, unknown>;
};

const siteInput = { siteUrl };
const urlInput = { siteUrl, url: pageUrl };
const feedInput = { siteUrl, feedUrl };

function read(
  name: string, path: string, bingMethod: string, summary: string,
  fields: z.ZodRawShape = siteInput,
  options: Pick<Operation, "numeric" | "fresh"> = {},
): Operation {
  return { name, path, bingMethod, summary, input: z.strictObject(fields), httpMethod: "GET", bingVerb: "GET", ...options };
}

function write(
  name: string, path: string, bingMethod: string, summary: string,
  fields: z.ZodRawShape, destructive = false,
): Operation {
  return {
    name, path, bingMethod, summary, input: z.strictObject(fields),
    httpMethod: destructive ? "DELETE" : "POST",
    bingVerb: "POST",
    write: true,
    destructive: destructive ? true : undefined,
  };
}

export const operations: readonly Operation[] = [
  read("sites", "/sites", "GetUserSites", "List sites available to the Bing account", {}),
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
  read("url_info", "/url", "GetUrlInfo", "Get Bing crawl and index information for a URL or domain",
    { siteUrl, url: explorerUrl }),
  read("url_traffic", "/url/traffic", "GetUrlTrafficInfo", "Get Bing search traffic for a URL",
    { siteUrl, url: explorerUrl }),
  {
    ...read("url_children", "/url/children", "GetChildrenUrlInfo", "List child URLs for a Site Explorer directory",
      { siteUrl, url: explorerUrl, page: z.int().min(0).max(65535).default(0).describe("Zero-based page number") },
      { numeric: ["page"] }),
    bingVerb: "POST",
    fixed: { filterProperties: { CrawlDateFilter: 0, DiscoveredDateFilter: 0, DocFlagsFilters: 0, HttpCodeFilters: 0 } },
  },
  read("backlink_counts", "/links", "GetLinkCounts", "Get backlink counts by target URL",
    { siteUrl, page }, { numeric: ["page"] }),
  read("url_backlinks", "/links/url", "GetUrlLinks", "Get inbound links for a target URL",
    { siteUrl, link: pageUrl, page }, { numeric: ["page"] }),
  read("sitemaps", "/sitemaps", "GetFeeds", "List registered sitemaps and feeds"),
  read("keyword", "/keywords", "GetKeyword", "Get Bing search impressions for a keyword in a market and period",
    { q: keyword, country, language, startDate, endDate }),
  read("related_keywords", "/keywords/related", "GetRelatedKeywords", "Get related keywords and their Bing impressions in a market and period",
    { q: keyword, country, language, startDate, endDate }),
  read("keyword_stats", "/keywords/history", "GetKeywordStats", "Get weekly Bing impressions for a keyword in a market",
    { q: keyword, country, language }),
  read("submission_quota", "/submission/quota", "GetUrlSubmissionQuota", "Get the site's current Bing URL submission quota",
    siteInput, { fresh: true }),
  write("submit_url", "/submission/url", "SubmitUrl", "Submit a URL for Bing to consider for crawling and indexing", urlInput),
  write("submit_urls", "/submission/urls", "SubmitUrlBatch", "Submit a batch of up to 500 URLs to Bing",
    { siteUrl, urlList: z.array(pageUrl).min(1).max(MAX_BATCH_SIZE) }),
  write("submit_sitemap", "/sitemaps", "SubmitFeed", "Submit a sitemap or feed to Bing", feedInput),
  write("remove_sitemap", "/sitemaps", "RemoveFeed", "Remove a registered sitemap or feed from Bing", feedInput, true),
];

export function inputSchema(operation: Operation, defaultSite?: string) {
  if (defaultSite && Object.hasOwn(operation.input.shape, "siteUrl")) {
    return operation.input.extend({ siteUrl: siteUrl.optional() });
  }
  return operation.input;
}

export function queryInput(operation: Operation, params: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = Object.create(null);
  for (const [key, value] of params) {
    if (Object.hasOwn(input, key)) return { duplicateParameter: true };
    input[key] = operation.numeric?.includes(key) && /^\d+$/.test(value) ? Number(value) : value;
  }
  return input;
}
