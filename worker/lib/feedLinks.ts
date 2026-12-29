/**
 * Finds the feeds a web page advertises in its `<link rel="alternate">` tags,
 * so a reader can subscribe with a site's plain address.
 *
 * The page itself is never relayed: only these URLs leave the Worker, inside
 * the JSON error body. Serving third-party HTML from the app's own origin would
 * let any site run as the app. The client then asks for the feed through the
 * relay like any other, so the target guard applies to it in full.
 */

/** Nothing past this is worth reading. */
const MAX_HTML_PREFIX_BYTES = 512 * 1024;
const MAX_FEED_LINKS = 5;
const HEAD_END = "</head";

// `application/json` is left out: pages use it to advertise their APIs.
const FEED_TYPES = new Set([
  "application/rss+xml",
  "application/atom+xml",
  "application/feed+json",
]);

// Bounded, and stopping at the next `<`, so a hostile page cannot make either
// pattern backtrack over the whole document. A quoted value may hold a `>`.
const LINK_TAG = /<link\s((?:[^<>"']|"[^<"]{0,2048}"|'[^<']{0,2048}'){1,2048})>/gi;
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

/**
 * Reads only as much of the page as it takes: up to the end of its `<head>` when
 * the feeds are there, and never past `limitBytes`. A page that breaks off or
 * stalls still gives the feeds read so far; with none, the failure is reported,
 * because "has no feed" would be a guess.
 */
export async function readFeedLinks(
  response: Response,
  pageUrl: URL,
  limitBytes = MAX_HTML_PREFIX_BYTES,
): Promise<string[]> {
  if (response.body === null) return [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let remaining = limitBytes;
  let headEnded = false;
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) return findFeedLinks(text, pageUrl);
      // Only the new part is searched, plus what a tag cut in two needs.
      const searchFrom = Math.max(0, text.length - HEAD_END.length);
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.byteLength;
      if (!headEnded && text.slice(searchFrom).toLowerCase().includes(HEAD_END)) {
        headEnded = true;
        // Some sites put them in the body, so an empty head is not the end.
        if (findFeedLinks(text, pageUrl).length > 0) break;
      }
    }
  } catch (error) {
    const found = findFeedLinks(text, pageUrl);
    if (found.length === 0) throw error;
    return found;
  }
  // Not waited for: a stalled page could hold the answer back.
  reader.cancel().catch(() => {});
  return findFeedLinks(text, pageUrl);
}
