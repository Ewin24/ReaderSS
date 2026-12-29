import { describe, expect, test } from "vitest";
import { findFeedLinks, readBodyPrefix } from "./feedLinks";

const BASE = new URL("https://blog.example.com/posts/");

describe("findFeedLinks", () => {
  test("finds advertised feeds in page order, resolved against the page", () => {
    const html = `<head>
      <link rel="stylesheet" href="/a.css">
      <LINK href='/rss.xml?a=1&amp;b=2' type="application/rss+xml" rel="alternate" title="x">
      <link rel=alternate type=application/atom+xml href=atom.xml>
      <link rel="alternate" type="application/feed+json" href="https://cdn.example.net/f.json" />
    </head>`;
    expect(findFeedLinks(html, BASE)).toEqual([
      "https://blog.example.com/rss.xml?a=1&b=2",
      "https://blog.example.com/posts/atom.xml",
      "https://cdn.example.net/f.json",
    ]);
  });

  test("ignores links that are not feeds or not http(s)", () => {
    const html = `
      <link rel="alternate" type="application/json" href="/wp-json/1">
      <link rel="alternate" hreflang="es" href="/es">
      <link rel="alternate" type="application/rss+xml">
      <link rel="alternate" type="application/rss+xml" href="javascript:alert(1)">
      <link rel="alternate" type="application/rss+xml" href="http://[bad">`;
    expect(findFeedLinks(html, BASE)).toEqual([]);
  });

  test("reports at most five, without repeats", () => {
    const link = (n: number) =>
      `<link rel="alternate" type="application/rss+xml" href="/${n % 8}.xml">`;
    expect(
      findFeedLinks(Array.from({ length: 40 }, (_, n) => link(n)).join(""), BASE),
    ).toHaveLength(5);
  });

  test.each(["<link", "<link ", '<link a="', "<link rel=alternate a"])(
    "stays fast on a hostile page repeating %j",
    (piece) => {
      const html = piece.repeat(Math.floor((512 * 1024) / piece.length));
      const start = performance.now();
      findFeedLinks(html, BASE);
      expect(performance.now() - start).toBeLessThan(1000);
    },
  );
});

describe("readBodyPrefix", () => {
  test("stops at the limit instead of reading the rest", async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1000).fill(97));
      },
    });
    const text = await readBodyPrefix(new Response(stream), 2500);
    expect(text).toHaveLength(2500);
    expect(pulls).toBeLessThan(6);
  });
});
