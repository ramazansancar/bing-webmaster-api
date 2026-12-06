import { ServiceError } from "./lib/errors.js";

const ENDPOINT = "https://api.indexnow.org/indexnow";

export type IndexNowInput = { urlList: string[]; keyLocation?: string };

export async function submitIndexNow(key: string | undefined, input: IndexNowInput, fetcher: typeof fetch = fetch) {
  if (!key) throw new ServiceError(503, "indexnow_unconfigured", "Set INDEXNOW_KEY to use IndexNow.");
  const urlList = [...new Set(input.urlList)];
  const urls = urlList.map((url) => new URL(url));
  const host = urls[0]?.host;
  if (!host || urls.some((url) => url.host !== host)) {
    throw new ServiceError(400, "indexnow_host_mismatch", "All URLs in an IndexNow batch must use the same host.");
  }
  const keyLocation = input.keyLocation ? new URL(input.keyLocation) : undefined;
  if (keyLocation) {
    const directory = keyLocation.pathname.slice(0, keyLocation.pathname.lastIndexOf("/") + 1);
    if (keyLocation.host !== host || urls.some((url) => !url.pathname.startsWith(directory))) {
      throw new ServiceError(400, "indexnow_key_location", "The key file must cover every URL in the batch.");
    }
  }

  const signal = AbortSignal.timeout(15_000);
  let response: Response;
  try {
    response = await fetcher(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host, key, urlList, ...(keyLocation && { keyLocation: input.keyLocation }) }),
      redirect: "error",
      signal,
    });
  } catch {
    if (signal.aborted) throw new ServiceError(504, "indexnow_timeout", "IndexNow did not respond before the timeout.");
    throw new ServiceError(502, "indexnow_unreachable", "Could not connect to IndexNow.");
  }
  if (response.body) await response.body.cancel().catch(() => undefined);
  switch (response.status) {
    case 200: return { status: "received", submitted: urlList.length };
    case 202: return { status: "pending_key_validation", submitted: urlList.length };
    case 400: throw new ServiceError(400, "indexnow_bad_request", "IndexNow rejected the request format.");
    case 403: throw new ServiceError(403, "indexnow_key_rejected", "IndexNow could not validate the configured key.");
    case 422: throw new ServiceError(422, "indexnow_rejected", "IndexNow rejected the URL host or key format.");
    case 429: {
      const retryAfter = response.headers.get("Retry-After") ?? "";
      throw new ServiceError(429, "indexnow_throttled", "IndexNow throttled the request.", undefined,
        /^\d+$/.test(retryAfter) ? retryAfter : undefined);
    }
    default: throw new ServiceError(502, "indexnow_upstream", "IndexNow returned an upstream error.");
  }
}
