import { mergeEntry, mergeFeed } from "../../domain/backup/backup";
import type { Feed } from "../../domain/models/Feed";
import type { Entry } from "../../domain/models/Entry";
import type { LocalStorePort } from "../../ports/LocalStorePort";
import type { ReaderSSDatabase } from "./schema";

/** Highest possible UTF-16 code unit, used as the open upper bound of a string-prefixed key range. */
const MAX_UNICODE_CHAR = String.fromCharCode(0xffff);

/** Thrown by `putEntry` when the entry would produce an invalid compound-index key. */
export class InvalidEntryStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidEntryStateError";
  }
}

/**
 * `by-starred-changed` is a compound index on `[starred, starredChangedAt]`.
 * Per the IndexedDB spec, a compound key is invalid — and the record is
 * SILENTLY OMITTED from that index, no exception — if any member is `null`.
 * `starred: 1` with `starredChangedAt: null` would vanish from
 * `listStarredEntries()` while `getEntry()` still reports it as starred.
 *
 * `by-read-published` is keyed on `[read, publishedAt]`, not
 * `[read, readChangedAt]`, and `publishedAt` is a required non-null field
 * on every `Entry` — so that index cannot suffer the same hazard and
 * `read`/`readChangedAt` needs no equivalent guard here.
 */
function assertValidEntryState(entry: Entry): void {
  if (entry.starred === 1 && entry.starredChangedAt === null) {
    throw new InvalidEntryStateError(
      `entry ${entry.id}: starred=1 requires a non-null starredChangedAt — by-starred-changed is a compound index over [starred, starredChangedAt], and a null member makes the whole key invalid, silently hiding the record from that index`,
    );
  }
}

/**
 * Fills in fields added to `Feed` after records were already on disk.
 *
 * `Feed.note` arrived without a `DB_VERSION` bump, on purpose: IndexedDB
 * stores whatever object it is given, so an added plain field (no new index)
 * needs no migration -- older records simply lack it. Normalizing HERE, at the
 * single point where a raw record enters the app, is what keeps `Feed`'s type
 * honest instead of quietly `undefined` everywhere upstream.
 *
 * A migration would have meant rewriting every feed row to add one null.
 */
function fromRecord(feed: Feed | undefined): Feed | undefined {
  if (feed === undefined) return undefined;
  return { ...feed, note: feed.note ?? null };
}

function fromRecords(feeds: readonly Feed[]): Feed[] {
  return feeds.map((feed) => ({ ...feed, note: feed.note ?? null }));
}

/**
 * `idb`-backed implementation of {@link LocalStorePort}. Takes an
 * already-open database so `schema.ts` remains the only module
 * responsible for opening, creating, and migrating it.
 */
export function createIdbLocalStore(db: ReaderSSDatabase): LocalStorePort {
  return {
    async getFeed(id) {
      return fromRecord(await db.get("feeds", id));
    },
    async listFeeds() {
      return fromRecords(await db.getAll("feeds"));
    },
    async listFeedsByFolder(folder) {
      return fromRecords(await db.getAllFromIndex("feeds", "by-folder", folder));
    },
    async putFeed(feed) {
      await db.put("feeds", feed);
    },
    async deleteFeed(id) {
      const tx = db.transaction(["feeds", "entries"], "readwrite");
      const entriesStore = tx.objectStore("entries");
      const entryIds = await entriesStore.index("by-feed").getAllKeys(id);
      await Promise.all(entryIds.map((entryId) => entriesStore.delete(entryId)));
      await tx.objectStore("feeds").delete(id);
      await tx.done;
    },

    async getEntry(id) {
      return db.get("entries", id);
    },
    async getEntryByFeedAndGuid(feedId, guid) {
      return db.getFromIndex("entries", "by-feed-guid", [feedId, guid]);
    },
    async putEntry(entry) {
      assertValidEntryState(entry);
      await db.put("entries", entry);
    },
    async saveArticle(id, contentHash, articleHtml) {
      const tx = db.transaction("entries", "readwrite");
      const save = async () => {
        const entry = await tx.store.get(id);
        if (entry?.contentHash !== contentHash) return false;
        await tx.store.put({ ...entry, articleHtml });
        return true;
      };
      // Together, so a failed request does not leave `tx.done` unobserved.
      const [saved] = await Promise.all([save(), tx.done]);
      return saved;
    },
    async updateFeed(id, patch, entries = []) {
      // One shared, explicitly-aborted transaction -- mirrors the pattern
      // `deleteFeed` above already established for a multi-store write.
      // The feed and entries are re-read INSIDE it, before any write, so the
      // patch lands on the current rows. Writes are then queued
      // synchronously (no `await` between them) so the transaction stays
      // active for the whole batch; on any failure -- including a state
      // guard rejecting one entry partway through -- the transaction is
      // explicitly aborted so nothing written so far (the feed row or any
      // already-queued entry) survives. Without the explicit `tx.abort()`,
      // throwing alone would NOT roll back requests already queued into an
      // active transaction.
      const tx = db.transaction(["feeds", "entries"], "readwrite");
      const feedsStore = tx.objectStore("feeds");
      const entriesStore = tx.objectStore("entries");
      // Every individual `.put()` request's own promise is tracked here too
      // (not just `tx.done`): `idb` resolves/rejects each request
      // independently, so an explicit `tx.abort()` below rejects ALL of
      // them, not only the transaction-level promise. Not collecting and
      // absorbing every one of them here leaves an unhandled rejection per
      // already-queued request whenever a later entry in the batch fails.
      const pending: Promise<unknown>[] = [];
      try {
        const current = await feedsStore.get(id);
        if (current === undefined) {
          await tx.done;
          return false;
        }
        const storedEntries = await Promise.all(entries.map((entry) => entriesStore.get(entry.id)));
        pending.push(feedsStore.put({ ...current, ...patch, id }));
        for (const [index, incoming] of entries.entries()) {
          const stored = storedEntries[index];
          const entry =
            stored === undefined
              ? incoming
              : {
                  ...incoming,
                  read: stored.read,
                  readChangedAt: stored.readChangedAt,
                  starred: stored.starred,
                  starredChangedAt: stored.starredChangedAt,
                };
          assertValidEntryState(entry);
          pending.push(entriesStore.put(entry));
        }
        await Promise.all(pending);
        await tx.done;
        return true;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // Already aborted by the failed request itself; nothing further to do.
        }
        await Promise.allSettled([...pending, tx.done]);
        throw error;
      }
    },
    async addFeedWithEntries(feed, entries) {
      // Mirrors `updateFeed`'s own transaction pattern (requests
      // queued synchronously, explicit try/catch/abort), but the FIRST
      // queued request is `feedsStore.add()` rather than `.put()` --
      // IndexedDB's own atomic, keyed uniqueness check. `add()` rejects
      // with `ConstraintError` if a record with this key already exists,
      // and per the IndexedDB spec an
      // unhandled request error auto-aborts the transaction, so nothing
      // queued here (the `add` itself, or any entry `put`) survives either
      // way -- the same rollback guarantee `updateFeed` documents.
      const tx = db.transaction(["feeds", "entries"], "readwrite");
      const feedsStore = tx.objectStore("feeds");
      const entriesStore = tx.objectStore("entries");
      const pending: Promise<unknown>[] = [];
      try {
        pending.push(feedsStore.add(feed));
        for (const entry of entries) {
          assertValidEntryState(entry);
          pending.push(entriesStore.put(entry));
        }
        await Promise.all(pending);
        await tx.done;
        return "created";
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // Already aborting/aborted -- the common `ConstraintError` case,
          // where the native default action already began the abort before
          // this catch block runs. Nothing further to do.
        }
        await Promise.allSettled([...pending, tx.done]);
        if (error instanceof DOMException && error.name === "ConstraintError") {
          return "duplicate";
        }
        throw error;
      }
    },
    async mergeLibrary(feeds, entries) {
      // Same shape as `updateFeed`: read everything inside the transaction,
      // then queue the writes, and abort by hand if any of it fails.
      const tx = db.transaction(["feeds", "entries"], "readwrite");
      const feedsStore = tx.objectStore("feeds");
      const entriesStore = tx.objectStore("entries");
      const pending: Promise<unknown>[] = [];
      try {
        const storedFeeds = new Map((await feedsStore.getAll()).map((feed) => [feed.id, feed]));
        const known = new Set([...storedFeeds.keys(), ...feeds.map((feed) => feed.id)]);
        const incoming = entries.filter((entry) => known.has(entry.feedId));
        const stored = await Promise.all(incoming.map((entry) => entriesStore.get(entry.id)));

        const counts = {
          feedsAdded: 0,
          entriesAdded: 0,
          entriesUpdated: 0,
          entriesSkipped: entries.length - incoming.length,
        };
        for (const feed of feeds) {
          const current = storedFeeds.get(feed.id);
          const next = current === undefined ? feed : mergeFeed(current, feed);
          if (next === current) continue;
          if (current === undefined) counts.feedsAdded += 1;
          pending.push(feedsStore.put(next));
        }
        for (const [index, entry] of incoming.entries()) {
          const current = stored[index];
          const next = current === undefined ? entry : mergeEntry(current, entry);
          if (next === current) continue;
          assertValidEntryState(next);
          if (current === undefined) counts.entriesAdded += 1;
          else counts.entriesUpdated += 1;
          pending.push(entriesStore.put(next));
        }
        await Promise.all([...pending, tx.done]);
        return counts;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          // Already aborted by the failed request itself; nothing further to do.
        }
        await Promise.allSettled([...pending, tx.done]);
        throw error;
      }
    },
    async pruneEntry(id) {
      const tx = db.transaction("entries", "readwrite");
      const remove = async () => {
        const entry = await tx.store.get(id);
        if (entry?.starred === 0) await tx.store.delete(id);
      };
      // Together, so a failed request does not leave `tx.done` unobserved.
      await Promise.all([remove(), tx.done]);
    },

    async listEntriesByFeed(feedId) {
      return db.getAllFromIndex("entries", "by-feed", feedId);
    },
    async listEntriesByFeedPublished(feedId) {
      const range = IDBKeyRange.bound([feedId, ""], [feedId, MAX_UNICODE_CHAR]);
      const entries = await db.getAllFromIndex("entries", "by-feed-published", range);
      return entries.reverse();
    },
    async listEntriesByPublished() {
      const entries = await db.getAllFromIndex("entries", "by-published");
      return entries.reverse();
    },
    async listUnreadEntries() {
      const range = IDBKeyRange.bound([0, ""], [0, MAX_UNICODE_CHAR]);
      const entries = await db.getAllFromIndex("entries", "by-read-published", range);
      return entries.reverse();
    },
    async countUnreadByFeed() {
      // The index is keyed on [read, publishedAt], not on the feed, so one
      // range read of the unread slice is grouped here -- still a single
      // query instead of loading every entry of every feed.
      const range = IDBKeyRange.bound([0, ""], [0, MAX_UNICODE_CHAR]);
      const counts = new Map<string, number>();
      for (const entry of await db.getAllFromIndex("entries", "by-read-published", range)) {
        counts.set(entry.feedId, (counts.get(entry.feedId) ?? 0) + 1);
      }
      return counts;
    },
    async listStarredEntries() {
      const range = IDBKeyRange.bound([1, ""], [1, MAX_UNICODE_CHAR]);
      const entries = await db.getAllFromIndex("entries", "by-starred-changed", range);
      return entries.reverse();
    },

    async getConfigValue<T>(key: string) {
      const record = await db.get("config", key);
      return record?.value as T | undefined;
    },
    async putConfigValue(key, value) {
      await db.put("config", { key, value });
    },
  };
}
