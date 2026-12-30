/**
 * Finds the article in a web page with Mozilla's Readability (Firefox's reader
 * view).
 *
 * One of the two production files allowed to parse raw HTML (see
 * `adapters/security/rawHtmlSinkGuard.test.ts`). It never touches the app's
 * document: `DOMParser` makes an inert one, which runs no scripts and loads
 * nothing. What comes out is still untrusted, and is sanitized by `SafeHtml`
 * like everything a feed sends.
 */
import { Readability } from "@mozilla/readability";

/** Past this a page would freeze the app while it is examined. */
const MAX_ELEMENTS = 20_000;

/** Where pages keep the address of an image that loads on scroll. */
const ADDRESS_ATTRIBUTES = ["href", "src", "data-src", "data-original", "data-lazy-src", "poster"];

/** An inert document resolves addresses against the app, not the page. */
function makeAddressesAbsolute(page: Document, pageUrl: string): void {
  const base = page.querySelector("base[href]")?.getAttribute("href") ?? "";
  const baseUrl = URL.parse(base, pageUrl)?.href ?? pageUrl;
  const resolve = (address: string) => URL.parse(address.trim(), baseUrl)?.href;
  for (const name of ADDRESS_ATTRIBUTES) {
    for (const element of page.querySelectorAll(`[${name}]`)) {
      const address = resolve(element.getAttribute(name) ?? "");
      if (address !== undefined) element.setAttribute(name, address);
    }
  }
  // The sanitizer drops `srcset`, so an image with nothing else would vanish.
  for (const image of page.querySelectorAll("img[srcset]")) {
    if (/^https?:/.test(image.getAttribute("src") ?? "")) continue;
    const address = resolve(image.getAttribute("srcset")?.trim().split(/[\s,]/)[0] ?? "");
    if (address !== undefined) image.setAttribute("src", address);
  }
}

/** Past the wrappers, to where the article's own blocks are: the paginated view
 * splits on them. */
function unwrap(root: Element): Element {
  const [only, ...others] = root.children;
  const isWrapper =
    only !== undefined &&
    others.length === 0 &&
    ["DIV", "SECTION", "ARTICLE", "MAIN"].includes(only.tagName) &&
    root.textContent?.trim() === only.textContent?.trim();
  return isWrapper ? unwrap(only) : root;
}

export function extractArticle(html: string, pageUrl: string): string | null {
  const page = new DOMParser().parseFromString(html, "text/html");
  if (page.getElementsByTagName("*").length > MAX_ELEMENTS) return null;
  makeAddressesAbsolute(page, pageUrl);
  const article = new Readability<Element>(page, { serializer: (node) => node as Element }).parse();
  return article?.content ? unwrap(article.content).innerHTML : null;
}
