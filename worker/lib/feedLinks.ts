/**
 * Finds the feeds a web page advertises in its `<link rel="alternate">` tags,
 * so a reader can subscribe with a site's plain address.
 *
 * The page itself is never relayed: only these URLs leave the Worker, inside
 * the JSON error body. Serving third-party HTML from the app's own origin would
 * let any site run as the app. The client then asks for the feed through the
 * relay like any other, so the target guard applies to it in full.
 */

/** Feed links live in `<head>`; nothing past this is worth reading. */
export const MAX_HTML_PREFIX_BYTES = 512 * 1024;
const MAX_FEED_LINKS = 5;

// `application/json` is left out: pages use it to advertise their APIs.
const FEED_TYPES = new Set([
  "application/rss+xml",
  "application/atom+xml",
  "application/feed+json",
]);

// Bounded, and stopping at the next `<`, so a hostile page cannot make either
// pattern backtrack over the whole document.
const LINK_TAG = /<link\s([^<>]{1,2048})>/gi;
const ATTRIBUTE = /([a-z-]{1,32})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gi;

export function findFeedLinks(html: string, pageUrl: URL): string[] {
  const found = new Set<string>();
  for (const [, tag] of html.matchAll(LINK_TAG)) {
    const attributes = new Map<string, string>();
    for (const [, name, double, single, bare] of tag.matchAll(ATTRIBUTE)) {
      attributes.set(name.toLowerCase(), double ?? single ?? bare);
    }
    const rel = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);
    const type = (attributes.get("type") ?? "").split(";")[0].trim().toLowerCase();
    const href = attributes.get("href");
    if (!rel.includes("alternate") || !FEED_TYPES.has(type) || !href) continue;

    const url = URL.parse(href.trim().replaceAll("&amp;", "&"), pageUrl);
    if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) continue;
    found.add(url.toString());
    if (found.size === MAX_FEED_LINKS) break;
  }
  return [...found];
}

/** The first `limitBytes` of a body as text; the rest is never downloaded. */
export async function readBodyPrefix(response: Response, limitBytes: number): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let remaining = limitBytes;
  while (remaining > 0) {
    const { done, value } = await reader.read();
    if (done) return text;
    text += decoder.decode(value.subarray(0, remaining), { stream: true });
    remaining -= value.byteLength;
  }
  await reader.cancel();
  return text;
}
