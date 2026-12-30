/**
 * Loads what the shell shows from `services.localStore`: the feed list, and
 * the entries of whatever is selected (a feed, or a library-wide view).
 *
 * Entries are stored together with the selection they were loaded FOR, so
 * "loading" is simply "what is loaded is not what is selected". That gives two
 * things for free: another feed's entries can never be shown under the wrong
 * heading, and a reload of the SAME selection (after a refresh) keeps the list
 * on screen, with its scroll position, until the new data arrives.
 */
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { describeError } from "../domain/errors/describeError";
import { STARRED_VIEW, UNREAD_VIEW } from "../domain/feeds/libraryViews";
import type { Entry } from "../domain/models/Entry";
import type { LocalStorePort } from "../ports/LocalStorePort";
import type { AppEntry, AppFeed } from "./types";

export interface LoadState {
  readonly status: "loading" | "loaded" | "error";
  readonly message?: string;
}

interface LoadedEntries {
  readonly selection: string | null;
  readonly items: AppEntry[];
  readonly error: string | null;
}

export interface LibraryDataOptions {
  readonly localStore: LocalStorePort;
  /** `false` in the test-only override mode: nothing is read. */
  readonly enabled: boolean;
  readonly selection: string | null;
  readonly openEntryId: string | null;
  readonly feedListVersion: number;
  readonly entriesVersion: number;
}

const LOADING: LoadState = { status: "loading" };
const LOADED: LoadState = { status: "loaded" };
const NO_ENTRIES: AppEntry[] = [];

export function toAppEntry(entry: Entry): AppEntry {
  return {
    id: entry.id,
    feedId: entry.feedId,
    title: entry.title,
    publishedAt: entry.publishedAt,
    read: entry.read,
    starred: entry.starred,
    link: entry.link,
    summary: entry.summaryHtml,
    content: entry.contentHtml,
    article: entry.articleHtml,
  };
}

function loadEntries(localStore: LocalStorePort, selection: string): Promise<Entry[]> {
  if (selection === UNREAD_VIEW) return localStore.listUnreadEntries();
  if (selection === STARRED_VIEW) return localStore.listStarredEntries();
  return localStore.listEntriesByFeedPublished(selection);
}

/**
 * Puts the open article back if a reload dropped it. Reading an article in the
 * unread view makes it read, so the next reload no longer lists it -- and it
 * must not vanish from under the reader because of that.
 */
export function keepOpenEntry(
  previous: readonly AppEntry[],
  next: AppEntry[],
  openEntryId: string | null,
): AppEntry[] {
  const index = previous.findIndex((entry) => entry.id === openEntryId);
  if (index < 0 || next.some((entry) => entry.id === openEntryId)) return next;
  return [...next.slice(0, index), previous[index], ...next.slice(index)];
}

export function useLibraryData({
  localStore,
  enabled,
  selection,
  openEntryId,
  feedListVersion,
  entriesVersion,
}: LibraryDataOptions) {
  const [feeds, setFeeds] = useState<AppFeed[]>([]);
  const [feedsState, setFeedsState] = useState<LoadState>(enabled ? LOADING : LOADED);
  const [loaded, setLoaded] = useState<LoadedEntries>({
    selection: null,
    items: NO_ENTRIES,
    error: null,
  });

  // Read when a load lands, not a reason to load again.
  const openEntryIdRef = useRef(openEntryId);
  openEntryIdRef.current = openEntryId;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    localStore
      .listFeeds()
      .then((loadedFeeds) => {
        if (cancelled) return;
        setFeeds(loadedFeeds.map(({ id, title, folder, note }) => ({ id, title, folder, note })));
        setFeedsState(LOADED);
      })
      .catch((error: unknown) => {
        if (!cancelled) setFeedsState({ status: "error", message: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [localStore, enabled, feedListVersion]);

  useEffect(() => {
    if (!enabled || selection === null) return;
    let cancelled = false;
    loadEntries(localStore, selection)
      .then((entries) => {
        if (cancelled) return;
        const items = entries.map(toAppEntry);
        setLoaded((current) => ({
          selection,
          items:
            current.selection === selection
              ? keepOpenEntry(current.items, items, openEntryIdRef.current)
              : items,
          error: null,
        }));
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoaded({ selection, items: NO_ENTRIES, error: describeError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [localStore, enabled, selection, entriesVersion]);

  const patchFeed = useCallback((feedId: string, patch: Partial<AppFeed>) => {
    setFeeds((current) =>
      current.map((feed) => (feed.id === feedId ? { ...feed, ...patch } : feed)),
    );
  }, []);

  const replaceEntry = useCallback((entry: Entry) => {
    setLoaded((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === entry.id ? toAppEntry(entry) : item)),
    }));
  }, []);

  const isCurrent = selection !== null && loaded.selection === selection;
  const entriesState: LoadState =
    selection === null || (isCurrent && loaded.error === null)
      ? LOADED
      : isCurrent
        ? { status: "error", message: loaded.error ?? undefined }
        : LOADING;

  return {
    feeds,
    feedsState,
    entries: isCurrent ? loaded.items : NO_ENTRIES,
    entriesState,
    patchFeed,
    replaceEntry,
  };
}
