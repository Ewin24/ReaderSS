import type { ArticleSourcePort } from "../../ports/ArticleSourcePort";

const RELAY_ENDPOINT = "/api/article";
/** Above the relay's own 10 s deadline, which should answer first. */
const CLIENT_TIMEOUT_MS = 12_000;

/** The `charset` of the HTTP header, else of the page's own `<meta>`, else UTF-8. */
function decodePage(bytes: ArrayBuffer, contentType: string): string {
  const start = new TextDecoder("latin1").decode(bytes.slice(0, 2048));
  const charset = [contentType, start]
    .map((text) => /charset\s*=\s*["']?([\w-]+)/i.exec(text)?.[1])
    .find((found) => found !== undefined);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    // A name the browser does not know.
    return new TextDecoder().decode(bytes);
  }
}

/** Fetches the page through the relay (`worker/routes/article.ts`) and extracts
 * the article here, in the browser. */
export const webArticleSource: ArticleSourcePort = {
  async fetchArticle(url) {
    try {
      const response = await fetch(`${RELAY_ENDPOINT}?url=${encodeURIComponent(url)}`, {
        signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
      });
      const pageUrl = response.headers.get("X-Page-Url");
      // Without it, whatever answered was not the relay.
      if (!response.ok || pageUrl === null) return null;
      const html = decodePage(
        await response.arrayBuffer(),
        response.headers.get("X-Page-Type") ?? "",
      );
      // Loaded on first use: most of a visit does not need it.
      const { extractArticle } = await import("./extractArticle");
      return extractArticle(html, pageUrl);
    } catch (error: unknown) {
      // Offline, timed out, or a page the extractor cannot handle: to the reader
      // it is all the same, and the feed's summary is still there. The log tells
      // a fault of ours from a site that did not answer.
      console.warn("Could not get the article", error);
      return null;
    }
  },
};
