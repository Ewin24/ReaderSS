import { afterEach, describe, expect, it, vi } from "vitest";
import { webArticleSource } from "./webArticleSource";

const URL_ = "https://blog.example.com/posts/1";
const PARAGRAPH =
  "This is a long enough paragraph, with commas, so that the extractor takes it for prose. ";

function pageHtml(body: string, head = ""): string {
  return `<html><head><title>T</title>${head}</head><body><nav><a href="/">Home</a> menu</nav>
    <article>${body}${`<p>${PARAGRAPH.repeat(4)}</p>`.repeat(4)}</article><footer>Legal</footer></body></html>`;
}

function answer(body: BodyInit, headers: Record<string, string> = {}, status = 200) {
  const fetchMock = vi.fn(
    async () =>
      new Response(body, {
        status,
        headers: { "X-Page-Url": URL_, "X-Page-Type": "text/html", ...headers },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function parse(html: string | null): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html ?? "";
  return root;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("webArticleSource", () => {
  it("asks the relay, and keeps the article without the page around it", async () => {
    const fetchMock = answer(pageHtml(""));
    const root = parse(await webArticleSource.fetchArticle(URL_));
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/article?url=${encodeURIComponent(URL_)}`,
      expect.anything(),
    );
    expect(root.textContent).toContain(PARAGRAPH.trim());
    expect(root.textContent).not.toMatch(/menu|Legal/);
    // One block per paragraph, which is what the paginated view splits on.
    expect(root.children).toHaveLength(4);
  });

  it("points links and images at the site, not at the app", async () => {
    answer(
      pageHtml(
        `<p><a href="../about">about</a> ${PARAGRAPH}</p>
         <p><img src="a.jpg"> ${PARAGRAPH}</p>
         <p><img src="data:image/gif;base64,AAAA" srcset="/b.jpg 1x, /c.jpg 2x"> ${PARAGRAPH}</p>
         <p><img srcset="https://cdn.example/w_8,c_fill/d.jpg, /e.jpg 2x"> ${PARAGRAPH}</p>
         <p><img src="data:image/gif;base64,AAAA" data-src="/photo?id=7"> ${PARAGRAPH}</p>
         <p><img src="/blank.gif" data-src="/real.jpg"> ${PARAGRAPH}</p>`,
      ),
    );
    const root = parse(await webArticleSource.fetchArticle(URL_));
    expect(root.querySelector("a")?.getAttribute("href")).toBe("https://blog.example.com/about");
    expect([...root.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([
      "https://blog.example.com/posts/a.jpg",
      "https://blog.example.com/b.jpg",
      "https://cdn.example/w_8,c_fill/d.jpg",
      "https://blog.example.com/photo?id=7",
      "https://blog.example.com/real.jpg",
    ]);
  });

  it("follows the page's own <base>", async () => {
    answer(pageHtml(`<p><a href="x">x</a> ${PARAGRAPH}</p>`, `<base href="/other/">`));
    const root = parse(await webArticleSource.fetchArticle(URL_));
    expect(root.querySelector("a")?.getAttribute("href")).toBe("https://blog.example.com/other/x");
  });

  it.each([
    ["the header", "", { "X-Page-Type": "text/html; charset=ISO-8859-1" }],
    ["the page", `<meta charset="iso-8859-1">`, {}],
  ])("reads accents in the encoding given by %s", async (_name, head, headers) => {
    const html = pageHtml(`<p>Canci\u00f3n. ${PARAGRAPH}</p>`, head);
    answer(
      Uint8Array.from(html, (char) => char.charCodeAt(0)),
      headers,
    );
    expect(await webArticleSource.fetchArticle(URL_)).toContain("Canci\u00f3n");
  });

  it("gives nothing when the page cannot be had", async () => {
    answer("{}", {}, 502);
    expect(await webArticleSource.fetchArticle(URL_)).toBeNull();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await webArticleSource.fetchArticle(URL_)).toBeNull();

    // Something that is not the relay answered.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(pageHtml(""))),
    );
    expect(await webArticleSource.fetchArticle(URL_)).toBeNull();
  });

  it("gives nothing for a page with no article, or one too big to examine", async () => {
    answer("<html><body></body></html>");
    expect(await webArticleSource.fetchArticle(URL_)).toBeNull();
    answer(pageHtml("<i></i>".repeat(20_001)));
    expect(await webArticleSource.fetchArticle(URL_)).toBeNull();
  });
});
