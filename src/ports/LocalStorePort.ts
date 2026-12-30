import type { Entry } from "../domain/models/Entry";
import type { Feed } from "../domain/models/Feed";

/**
 * Port over the local IndexedDB cache. `adapters/store/idbLocalStore.ts`
 * is the only production implementation; `domain` and `services` depend on this
 * interface only, never on `idb` directly.
 */
export interface MergeLibraryCounts {
  readonly feedsAdded: number;
  readonly entriesAdded: number;
  /** Stored entries whose read or starred state the backup had newer, or whose
   * full article it had and the library did not. */
  readonly entriesUpdated: number;
  /** Entries left out because their feed is neither stored nor in the backup. */
  readonly entriesSkipped: number;
}

export interface LocalStorePort {
  getFeed(id: string): Promise<Feed | undefined>;
  listFeeds(): Promise<Feed[]>;
  listFeedsByFolder(folder: string | null): Promise<Feed[]>;
  putFeed(feed: Feed): Promise<void>;
  /** Deletes the feed and cascades to every entry that belongs to it. */
  deleteFeed(id: string): Promise<void>;

  getEntry(id: string): Promise<Entry | undefined>;
  getEntryByFeedAndGuid(feedId: string, guid: string): Promise<Entry | undefined>;
  putEntry(entry: Entry): Promise<void>;
  /**
   * Adds the full article to an entry, in one transaction. Resolves `false`,
   * writing nothing, when the entry is gone or no longer has `contentHash`: a
   * refresh replaced it while the article was being fetched.
   */
  saveArticle(id: string, contentHash: string, articleHtml: string): Promise<boolean>;
  /** Deletes an entry unless it is starred NOW: the reader may have starred it
   * after it was chosen for pruning. */
  pruneEntry(id: string): Promise<void>;
  /**
   * Applies `patch` to the feed AS IT IS NOW in the store and writes
   * `entries` with it, in one transaction. Resolves `false`, writing nothing,
   * when the feed no longer exists.
   *
   * `refreshFeeds` depends on both halves. A refresh holds its copy of the
   * feed across a slow network request; writing that whole copy back would
   * undo a note or collection the reader changed meanwhile, and would bring
   * back a feed they removed. For the same reason, an entry that already exists
   * keeps its stored read/starred state whatever `entries` says.
   */
  updateFeed(id: string, patch: Partial<Feed>, entries?: readonly Entry[]): Promise<boolean>;
  /**
   * Atomically creates a feed and its entries ONLY if no feed with this id
   * already exists, resolving `"duplicate"` instead of silently overwriting
   * when it does. `subscribeToFeed`
   * uses this for its create path: a `getFeed` existence check followed by a separate write is two
   * non-atomic steps, so two same-origin tabs submitting the same feed URL
   * in the same moment could both pass the check and the second would
   * silently win, overwriting the first's data while reporting `subscribed`
   * instead of `duplicate`.
   */
  addFeedWithEntries(feed: Feed, entries: readonly Entry[]): Promise<"created" | "duplicate">;

  /**
   * Merges a backup into the library, all or nothing, in one transaction. Adds
   * what is missing and reconciles what exists (`domain/backup`); deletes
   * nothing. Entries whose feed is neither stored nor in `feeds` are left out.
   */
  mergeLibrary(feeds: readonly Feed[], entries: readonly Entry[]): Promise<MergeLibraryCounts>;

  /** All entries for one feed, unordered (`by-feed`). */
  listEntriesByFeed(feedId: string): Promise<Entry[]>;
  /** One feed's entries, newest first (`by-feed-published`). */
  listEntriesByFeedPublished(feedId: string): Promise<Entry[]>;
  /** All entries across every feed, newest first (`by-published`). */
  listEntriesByPublished(): Promise<Entry[]>;
  /** Unread entries across every feed, newest first (`by-read-published`). */
  listUnreadEntries(): Promise<Entry[]>;
  /** Unread entry count per feed id, in one read of `by-read-published`.
   * Feeds with no unread entries are absent from the map. */
  countUnreadByFeed(): Promise<Map<string, number>>;
  /** Starred entries across every feed, most recently starred first (`by-starred-changed`). */
  listStarredEntries(): Promise<Entry[]>;

  getConfigValue<T>(key: string): Promise<T | undefined>;
  putConfigValue<T>(key: string, value: T): Promise<void>;
}
