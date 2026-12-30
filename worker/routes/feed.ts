/** `GET /api/feed?url=...`: relays one feed. See `lib/relay.ts`. */
import { buildOriginRequestHeaders, copyConditionalValidators } from "../lib/conditional";
import { readFeedLinks } from "../lib/feedLinks";
import { MAX_BODY_BYTES, readLimitedBody } from "../lib/limitedBody";
import { applyCors, errorResponse, extractMediaType, relay } from "../lib/relay";

// Allowed content types — media type only, parameters (e.g. charset) ignored.
const ALLOWED_CONTENT_TYPES = new Set([
  "application/rss+xml",
  "application/atom+xml",
  "application/xml",
  "text/xml",
  "application/rdf+xml",
  "application/json",
  "application/feed+json",
  "text/json",
  "text/plain",
]);

async function respondWithFeed(
  upstream: Response,
  url: URL,
  deploymentOrigin: string,
): Promise<Response> {
  const mediaType = extractMediaType(upstream.headers.get("Content-Type"));
  if (mediaType === null || !ALLOWED_CONTENT_TYPES.has(mediaType)) {
    // A web page is still refused, but the refusal says which feeds it has.
    const feedUrls =
      mediaType === "text/html" || mediaType === "application/xhtml+xml"
        ? await readFeedLinks(upstream, url)
        : [];
    return errorResponse(
      deploymentOrigin,
      415,
      "UNSUPPORTED_CONTENT_TYPE",
      `content type "${upstream.headers.get("Content-Type") ?? "(none)"}" is not a supported feed format`,
      url.hostname,
      null,
      feedUrls,
    );
  }

  const body = await readLimitedBody(upstream, MAX_BODY_BYTES);

  const headers = new Headers({
    "Content-Type": upstream.headers.get("Content-Type") ?? mediaType,
    "X-Relay-Origin-Status": String(upstream.status),
    "Cache-Control": "no-cache",
  });
  copyConditionalValidators(upstream, headers);
  applyCors(headers, deploymentOrigin);

  return new Response(body, { status: 200, headers });
}

export function handleFeedRequest(request: Request): Promise<Response> {
  return relay(request, {
    requestHeaders: buildOriginRequestHeaders,
    conditional: true,
    respond: respondWithFeed,
  });
}
