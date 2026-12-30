/**
 * `GET /api/article?url=...`: hands the app the web page behind an article, for
 * it to extract the text (`src/adapters/article/`). See `lib/relay.ts` for the
 * guards it shares with feeds.
 *
 * The page is somebody else's HTML, and served as such from this origin it would
 * run as the app. So it leaves as opaque bytes: never a type a browser renders,
 * `nosniff` on top, and marked as a download. What it was goes in headers.
 */
import { MAX_PAGE_BYTES, readLimitedBody } from "../lib/limitedBody";
import { applyCors, errorResponse, extractMediaType, relay } from "../lib/relay";

const PAGE_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/** Nothing of the client's request is forwarded. */
function pageRequestHeaders(): Headers {
  return new Headers({
    Accept: "text/html, application/xhtml+xml;q=0.9",
    "User-Agent": "ReaderSS/1.0 (+relay)",
  });
}

async function respondWithPage(
  upstream: Response,
  url: URL,
  deploymentOrigin: string,
): Promise<Response> {
  const contentType = upstream.headers.get("Content-Type");
  const mediaType = extractMediaType(contentType);
  if (contentType === null || mediaType === null || !PAGE_TYPES.has(mediaType)) {
    return errorResponse(
      deploymentOrigin,
      415,
      "UNSUPPORTED_CONTENT_TYPE",
      `content type "${contentType ?? "(none)"}" is not a web page`,
      url.hostname,
    );
  }

  const body = await readLimitedBody(upstream, MAX_PAGE_BYTES);
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Disposition": "attachment",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "X-Page-Type": contentType,
    "X-Page-Url": url.toString(),
  });
  applyCors(headers, deploymentOrigin);
  return new Response(body, { status: 200, headers });
}

export function handleArticleRequest(request: Request): Promise<Response> {
  return relay(request, {
    requestHeaders: pageRequestHeaders,
    conditional: false,
    respond: respondWithPage,
  });
}
