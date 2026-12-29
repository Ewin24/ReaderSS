/**
 * The feeds offered in Explore. The list ships with the app, so browsing it
 * works offline and tells nobody what the reader is looking at. Edit
 * `catalog.json` by hand; `npm run catalog:check` finds the feeds that died.
 */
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
