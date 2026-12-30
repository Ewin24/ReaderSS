import { describe, expect, it } from "vitest";
import { normalizeFeedUrl } from "../url/normalizeFeedUrl";
import { CATALOG, searchCatalog } from "./catalog";

describe("CATALOG", () => {
  const feeds = CATALOG.flatMap((topic) => topic.feeds);

  it("offers each feed once, over https, in a topic with a name of its own", () => {
    expect(feeds.filter((feed) => !feed.url.startsWith("https://"))).toEqual([]);
    expect(new Set(feeds.map((feed) => normalizeFeedUrl(feed.url))).size).toBe(feeds.length);
    expect(new Set(CATALOG.map((topic) => topic.name)).size).toBe(CATALOG.length);
    expect(CATALOG.every((topic) => topic.feeds.length > 0)).toBe(true);
  });
});

describe("searchCatalog", () => {
  const topics = [
    {
      name: "Cocina",
      lang: "es",
      feeds: [{ title: "Pequerecetas", url: "https://www.pequerecetas.com/feed/" }],
    },
    {
      name: "Psicología",
      lang: "es",
      feeds: [
        { title: "La Mente", url: "https://mente.example/feed/" },
        { title: "Rincón", url: "https://rincon.example/feed/" },
      ],
    },
  ];
  const titles = (query: string) => searchCatalog(query, topics).map(({ feed }) => feed.title);

  it("matches every word against the title, the site and the topic, without accents", () => {
    expect(titles("RINCON")).toEqual(["Rincón"]);
    expect(titles("pequerecetas.com")).toEqual(["Pequerecetas"]);
    expect(titles("psicologia mente")).toEqual(["La Mente"]);
    expect(titles("cocina mente")).toEqual([]);
  });

  it("finds nothing for a blank query", () => {
    expect(titles("  ")).toEqual([]);
  });
});
