/**
 * The feeds offered in Explore. The list ships with the app, so browsing it
 * works offline and tells nobody what the reader is looking at. Edit
 * `catalog.json` by hand; `npm run catalog:check` finds the feeds that died.
 */
import { quickFold } from "../search/librarySearch";
import topics from "./catalog.json";

export interface CatalogFeed {
  readonly title: string;
  readonly url: string;
}

export interface CatalogTopic {
  readonly name: string;
  /** Language of the name and of the feeds. */
  readonly lang: string;
  readonly feeds: readonly CatalogFeed[];
}

export const CATALOG: readonly CatalogTopic[] = topics;

export interface CatalogMatch {
  readonly feed: CatalogFeed;
  readonly topic: CatalogTopic;
}

/** The feeds with every word of `query` in their title, address or topic. */
export function searchCatalog(
  query: string,
  catalog: readonly CatalogTopic[] = CATALOG,
): CatalogMatch[] {
  const words = quickFold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return catalog.flatMap((topic) =>
    topic.feeds
      .filter((feed) => {
        const text = quickFold(`${feed.title} ${new URL(feed.url).hostname} ${topic.name}`);
        return words.every((word) => text.includes(word));
      })
      .map((feed) => ({ feed, topic })),
  );
}
