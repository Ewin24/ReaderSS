import { describe, expect, test } from "vitest";
import { findFeedLinks, readFeedLinks } from "./feedLinks";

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

  test("reads past a > inside a quoted title", () => {
    const html = `<link rel="alternate" type="application/rss+xml" title="Blog > News" href="/rss">`;
    expect(findFeedLinks(html, BASE)).toEqual(["https://blog.example.com/rss"]);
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

  test.each(["<link", "<link ", '<link a="', "<link rel=alternate a", '<link "', '" <link a="b>"'])(
    "stays fast on a hostile page repeating %j",
    (piece) => {
      const html = piece.repeat(Math.floor((512 * 1024) / piece.length));
      const start = performance.now();
      findFeedLinks(html, BASE);
      expect(performance.now() - start).toBeLessThan(1000);
    },
  );
});

describe("readFeedLinks", () => {
  const LINK = '<link rel="alternate" type="application/rss+xml" href="/rss">';
  const RSS = "https://blog.example.com/rss";

  /** Sends the chunks one by one, then does `then`: stall (default) or fail. */
  function page(chunks: string[], then: "stall" | "fail" | "close" = "stall") {
    const queue = [...chunks];
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          const next = queue.shift();
          if (next !== undefined) controller.enqueue(new TextEncoder().encode(next));
          else if (then === "fail") controller.error(new Error("reset"));
          else if (then === "close") controller.close();
          else return new Promise(() => {});
        },
      },
      { highWaterMark: 0 },
    );
    return { response: new Response(stream), pulls: () => pulls };
  }

  test("stops at the limit instead of reading the rest", async () => {
    const { response, pulls } = page(Array.from({ length: 50 }, () => "a".repeat(1000)));
    expect(await readFeedLinks(response, BASE, 2500)).toEqual([]);
    expect(pulls()).toBe(3);
  });

  test("does not wait for the body once the head has given its feeds", async () => {
    const { response } = page(["<head>" + LINK + "</he", "ad><body>"]);
    expect(await readFeedLinks(response, BASE)).toEqual([RSS]);
  });

  test("keeps looking past a head without feeds", async () => {
    const { response } = page(["<head></head><body>", LINK], "close");
    expect(await readFeedLinks(response, BASE)).toEqual([RSS]);
  });

  test("keeps the feeds already read when the page breaks off, and fails without any", async () => {
    expect(await readFeedLinks(page([LINK], "fail").response, BASE)).toEqual([RSS]);
    await expect(readFeedLinks(page(["<head>"], "fail").response, BASE)).rejects.toThrow("reset");
  });
});
