/// <reference types="node" />
import { readFileSync } from "node:fs";
// @ts-expect-error -- jsdom ships no types; it is already the test environment.
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIdbLocalStore } from "../adapters/store/idbLocalStore";
import { DB_NAME, openReaderSSDatabase } from "../adapters/store/schema";
import { CATALOG } from "../domain/catalog/catalog";
import { createFeed } from "../domain/models/Feed";
import { DATABASE_NAME, enterIfKnown, startDemo } from "./landing";

const page = (): Document =>
  new JSDOM(readFileSync("index.html", "utf8"), { url: "https://readerss.example/" }).window
    .document;

afterEach(() => {
  vi.unstubAllGlobals();
  location.hash = "";
});

describe("landing page", () => {
  it("links to topics that exist, and keeps scripts and styles in files (CSP)", () => {
    const root = page();
    const topics = [...root.querySelectorAll<HTMLAnchorElement>(".topics a")].map((link) =>
      new URLSearchParams(link.hash.slice(1)).get("explore"),
    );
    expect(topics.length).toBeGreaterThan(5);
    expect(CATALOG.map(({ name }) => name)).toEqual(expect.arrayContaining(topics));
    // A link without it would be sent back here while there are no feeds.
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href^="/app"]')) {
      expect(link.hash).toMatch(/^#explore/);
    }
    expect(root.querySelectorAll("style, [style], script:not([src])")).toHaveLength(0);
  });

  it("has a sample reader that answers to J, K, S and M, and to its buttons", () => {
    const root = page();
    startDemo(root);
    const rows = [...root.querySelectorAll<HTMLElement>(".demo__row")];
    const title = () => root.querySelector("[data-title]")!.textContent;
    const press = (key: string, init = {}) =>
      root.dispatchEvent(
        new (root.defaultView as unknown as typeof globalThis).KeyboardEvent("keydown", {
          key,
          ...init,
        }),
      );
    const first = title();

    // Only while the sample is in use: elsewhere, letters belong to the page.
    press("j");
    expect(title()).toBe(first);
    rows[0].focus();

    press("k");
    expect(title()).toBe(first);
    press("j");
    expect(title()).not.toBe(first);
    expect(rows[1].getAttribute("aria-current")).toBe("true");
    expect(rows[0].hasAttribute("aria-current")).toBe(false);
    press("s");
    expect(rows[1].classList.contains("is-starred")).toBe(true);
    press("m", { ctrlKey: true });
    expect(rows[1].classList.contains("is-read")).toBe(true);
    root.querySelector<HTMLElement>('[data-key="m"]')!.click();
    expect(rows[1].classList.contains("is-read")).toBe(false);
  });
});

describe("who skips the landing page", () => {
  function runEnter({ mark = false, hash = "", still = false, settles = false } = {}) {
    const replace = vi.fn();
    const root = page();
    new Function(
      "location",
      "localStorage",
      "matchMedia",
      "document",
      "setTimeout",
      readFileSync("public/enter.js", "utf8"),
    )(
      { hash, replace },
      { getItem: () => (mark ? "1" : null) },
      (query: string) => ({ matches: query.includes("reduced-motion") && still }),
      root,
      (settle: () => void) => {
        if (!settles) return;
        startDemo(root);
        // Off and on again before the opening is over.
        root.querySelector<HTMLElement>("[data-noise]")!.click();
        root.querySelector<HTMLElement>("[data-noise]")!.click();
        settle();
      },
    );
    return { replace, classes: root.documentElement.className };
  }

  it("shows it to a newcomer, without the opening motion if they asked for less", () => {
    expect(runEnter()).toMatchObject({ classes: "js noisy" });
    expect(runEnter().replace).not.toHaveBeenCalled();
    expect(runEnter({ still: true }).classes).toBe("js");
    // The opening does not undo what the visitor chose meanwhile.
    expect(runEnter({ settles: true }).classes).toContain("noisy");
  });

  it("sends in whoever follows some site, unless they came to read it", () => {
    expect(runEnter({ mark: true }).replace).toHaveBeenCalledWith("/app/");
    expect(runEnter({ mark: true, hash: "#about" }).replace).not.toHaveBeenCalled();
  });

  it("recognises a library without the mark, but not an empty one", async () => {
    expect(DATABASE_NAME).toBe(DB_NAME);
    const go = vi.fn();
    await enterIfKnown(go);
    expect(await indexedDB.databases()).toEqual([]);

    const db = await openReaderSSDatabase();
    await enterIfKnown(go);
    expect(go).not.toHaveBeenCalled();

    const url = "https://site.example/feed";
    await createIdbLocalStore(db).putFeed(
      createFeed({ id: url, url, normalizedUrl: url, title: "Site", addedAt: "2026-01-01" }),
    );
    db.close();
    await enterIfKnown(go);
    expect(go).toHaveBeenCalledExactlyOnceWith("/app/");

    location.hash = "#about";
    await enterIfKnown(go);
    expect(go).toHaveBeenCalledTimes(1);
  });
});
