import { describe, expect, it } from "vitest";
import { normalizeFeedUrl } from "../url/normalizeFeedUrl";
import { CATALOG } from "./catalog";

describe("CATALOG", () => {
  const feeds = CATALOG.flatMap((topic) => topic.feeds);

  it("offers each feed once, over https, in a topic with a name of its own", () => {
    expect(feeds.filter((feed) => !feed.url.startsWith("https://"))).toEqual([]);
    expect(new Set(feeds.map((feed) => normalizeFeedUrl(feed.url))).size).toBe(feeds.length);
    expect(new Set(CATALOG.map((topic) => topic.name)).size).toBe(CATALOG.length);
    expect(CATALOG.every((topic) => topic.feeds.length > 0)).toBe(true);
  });
});
