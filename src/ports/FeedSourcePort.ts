/**
 * Port over fetching one feed's raw body through the Worker relay
 * ("The Relay Contract"). The only production implementation
 * is `adapters/feed/relayFeedSource.ts`. This port hands back the raw
 * body text and conditional-GET validators only — parsing the body into
 * domain `Entry` objects is `feedParser`'s job, not this port's.
 */

import { RELAY_ERROR_CODES } from "../../shared/feedErrorCodes";

/** The relay-emitted codes (`RELAY_ERROR_CODES`, `shared/feedErrorCodes.ts` —
 * the single source of truth also imported by `worker/routes/feed.ts`, so
 * the two runtimes cannot drift out of sync), plus three client-only codes
 * for cases the relay itself cannot report because the relay never ran:
 * `NETWORK_ERROR` when the relay endpoint was unreachable ("Relay
 * unreachable during refresh"), `CLIENT_TIMEOUT` when the relay
 * was reachable but did not respond within this adapter's own bounded wait
 * (`relayFeedSource.ts`'s `CLIENT_TIMEOUT_MS`), and `RELAY_UNAVAILABLE` when
 * something answered on `/api/feed` but it was not the relay at all — e.g. a
 * dev server with no Worker wired in, answering with its own SPA fallback
 * HTML instead of a 404. Found by real use: a missing dev-server route was
 * previously reported as `not-a-feed` (blaming the user's feed) because the
 * fetch technically succeeded with a 200; this code lets `relayFeedSource.ts`
 * catch that case before the body is ever treated as feed content. */
export const FEED_FETCH_ERROR_CODES = [
  ...RELAY_ERROR_CODES,
  "NETWORK_ERROR",
  "CLIENT_TIMEOUT",
  "RELAY_UNAVAILABLE",
] as const;

export type FeedFetchErrorCode = (typeof FEED_FETCH_ERROR_CODES)[number];

/** The request never got as far as the relay, so it says nothing about the feed.
 * `CLIENT_TIMEOUT` is one: the relay's own, shorter deadline answers first. */
export const RELAY_NOT_REACHED_CODES: ReadonlySet<string | undefined> = new Set([
  "NETWORK_ERROR",
  "RELAY_UNAVAILABLE",
  "CLIENT_TIMEOUT",
] satisfies FeedFetchErrorCode[]);

export interface FeedFetchValidators {
  readonly etag: string | null;
  readonly lastModified: string | null;
}

export type FeedFetchResult =
  | {
      readonly status: "updated";
      readonly body: string;
      readonly contentType: string;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | { readonly status: "not-modified" }
  | {
      readonly status: "error";
      readonly code: FeedFetchErrorCode;
      readonly message: string;
      /** Feeds the page advertises, when the URL was a web page and not a feed. */
      readonly feedUrls?: readonly string[];
    };

export interface FeedSourcePort {
  fetchFeed(url: string, validators: FeedFetchValidators): Promise<FeedFetchResult>;
}
