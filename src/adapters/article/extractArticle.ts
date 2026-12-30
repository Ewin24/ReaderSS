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
const LAZY_ATTRIBUTES = ["data-src", "data-original", "data-lazy-src"];
const ADDRESS_ATTRIBUTES = ["href", "src", "poster", ...LAZY_ATTRIBUTES];

/** Not `URL.parse`: Safari only has it since version 18. */
function resolveAddress(address: string, baseUrl: string): string | undefined {
  try {
    return new URL(address.trim(), baseUrl).href;
  } catch {
    return undefined;
  }
}

/** An inert document resolves addresses against the app, not the page. */
function makeAddressesAbsolute(page: Document, pageUrl: string): void {
  const base = page.querySelector("base[href]")?.getAttribute("href") ?? "";
  const baseUrl = resolveAddress(base, pageUrl) ?? pageUrl;
  const resolve = (address: string) => resolveAddress(address, baseUrl);
  for (const name of ADDRESS_ATTRIBUTES) {
    for (const element of page.querySelectorAll(`[${name}]`)) {
      const address = resolve(element.getAttribute(name) ?? "");
      if (address !== undefined) element.setAttribute(name, address);
    }
  }
  // Only `src` is left after the sanitizer. A lazy image has a placeholder
  // there, of any kind, until the page's script runs: its real address wins.
  for (const image of page.querySelectorAll("img")) {
    // Addresses in a srcset may hold commas; only a space ends one.
    const first = image.getAttribute("srcset")?.trim().split(/\s/)[0].replace(/,+$/, "");
    const address = [...[...LAZY_ATTRIBUTES, "src"].map((name) => image.getAttribute(name)), first]
      .map((value) => (value ? resolve(value) : undefined))
      .find((value) => value !== undefined && /^https?:/.test(value));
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
