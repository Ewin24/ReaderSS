/**
 * Loads the real subscribed feed list and each feed's unread count, and
 * renders them through the presentational `FeedSidebar` (props in,
 * callbacks out).
 *
 * Loads its own feed list independently of `App.tsx`'s own
 * `services.localStore.listFeeds()` call (used for entry-list/selection
 * purposes) rather than receiving `feeds` as a prop -- a deliberate split,
 * not an oversight: this container also needs every feed's unread count,
 * which it reads in one pass with `countUnreadByFeed` regardless of who owns
 * the base feed list. A shared feed-list cache is a reasonable
 * follow-up, not built here to keep this container's scope focused.
 *
 * Distinguishes three states honestly (per the standing "no false empty
 * state" requirement): loading, loaded (possibly genuinely empty), and
 * load-error -- an empty list that actually means the store could not be
 * read is not information the user can act on.
 */
import { useCallback, useEffect, useState } from "preact/hooks";
import { useServices } from "../../app/providers/ServicesContext";
import { describeError } from "../../domain/errors/describeError";
import { setFeedFolder } from "../../services/setFeedFolder";
import { FeedSidebar, type FeedSidebarItem } from "../components/FeedSidebar";

export interface FeedSidebarContainerProps {
  selectedFeedId: string | null;
  onSelectFeed: (feedId: string) => void;
  /**
   * `[feedListVersion, entryStateVersion]` (see `useRefreshSignals.ts`):
   * bumped by a parent to force a re-fetch of feeds and unread counts,
   * either when the feed list itself changes (a feed added/removed) or when
   * an entry's read/unread or star/unstar state changes -- previously a
   * single summed number, an opaque combined value with an implicit "both
   * are monotonic" invariant, before becoming this explicit tuple.
   * Destructured into two separate effect dependencies below, not depended
   * on by tuple identity, so a re-render that creates an
   * equal-valued-but-new array does not trigger a needless re-fetch.
   */
  refreshSignal?: readonly [feedListVersion: number, entryStateVersion: number];
  /** Called when the feed/unread-count load fails, so a parent can surface
   * it alongside other app-level errors if it wants to. This container
   * already renders its own distinct error message either way. */
  onLoadError?: (message: string) => void;
  /**
   * Called after a feed is successfully removed, so a parent can react --
   * e.g. `App.tsx` clears the current selection if the removed feed was the
   * one selected. `deleteFeed` (`idbLocalStore`, cascading entry deletion)
   * was previously unreachable from the UI; `FeedSidebar`'s own
   * confirmation step guarantees this
   * container only ever calls `deleteFeed` after the user explicitly
   * confirmed: removal is confirmed before it happens.
   */
  onFeedRemoved?: (feedId: string) => void;
  /**
   * Called after a feed's collection is successfully changed, so a parent can
   * keep its own copy of the feed list in step (`App.tsx` holds one for the
   * entry list and the note row).
   */
  onFeedMoved?: (feedId: string, folder: string | null) => void;
}

type LoadState = "loading" | "loaded" | "error";

export function FeedSidebarContainer({
  selectedFeedId,
  onSelectFeed,
  refreshSignal,
  onLoadError,
  onFeedRemoved,
  onFeedMoved,
}: FeedSidebarContainerProps) {
  const services = useServices();
  const [items, setItems] = useState<FeedSidebarItem[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Distinct from `errorMessage` (a LOAD failure, which replaces the whole
  // list with an error state) -- a failed removal should not blow away an
  // otherwise successfully loaded list, just surface its own message
  // alongside it.
  const [removeErrorMessage, setRemoveErrorMessage] = useState<string | null>(null);
  /** Same rationale as `removeErrorMessage`: a failed move must not blow away
   * an otherwise good list. */
  const [moveErrorMessage, setMoveErrorMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Only the FIRST load shows the placeholder. A refresh keeps the list on
    // screen while it re-reads.
    //
    // This is not cosmetic. The loading branch below returns a different
    // element tree, so flipping back to "loading" UNMOUNTED `FeedSidebar` and
    // threw away its own state -- which collections were collapsed, which row
    // was mid-move. And it fired constantly: opening any article marks it
    // read, which bumps the entry-state signal, which reloads this container.
    // Collapse a collection, click an article, and everything sprang open
    // again. After a failed load the placeholder does come back, because there
    // is no list on screen to preserve.
    setLoadState((current) => (current === "loaded" ? "loaded" : "loading"));
    try {
      const [feeds, unreadByFeed] = await Promise.all([
        services.localStore.listFeeds(),
        services.localStore.countUnreadByFeed(),
      ]);
      setItems(
        feeds.map((feed) => ({
          id: feed.id,
          title: feed.title,
          folder: feed.folder,
          unreadCount: unreadByFeed.get(feed.id) ?? 0,
        })),
      );
      setLoadState("loaded");
    } catch (error) {
      setErrorMessage(describeError(error));
      setLoadState("error");
      onLoadError?.(describeError(error));
    }
  }, [services, onLoadError]);

  const [feedListVersion, entryStateVersion] = refreshSignal ?? [0, 0];

  useEffect(() => {
    void load();
    // Depends on the two DESTRUCTURED numbers, not on `refreshSignal`'s own
    // array identity -- a parent handing down a fresh-but-equal-valued
    // tuple on every render (as `App.tsx`'s `feedSidebarSignal` does) must
    // not cause a re-fetch on every unrelated re-render.
  }, [load, feedListVersion, entryStateVersion]);

  const handleMoveFeed = useCallback(
    (feedId: string, folder: string | null) => {
      setMoveErrorMessage(null);
      setFeedFolder(services, feedId, folder)
        .then((result) => {
          if (result.status === "saved") {
            // Updated in place instead of re-fetching the whole list: the
            // only thing that changed is one feed's collection, and a reload
            // would also re-count every feed's unread entries for nothing.
            setItems((current) =>
              current.map((item) =>
                item.id === feedId ? { ...item, folder: result.folder } : item,
              ),
            );
            onFeedMoved?.(feedId, result.folder);
            return;
          }
          setMoveErrorMessage(
            result.status === "not-found"
              ? "That feed no longer exists."
              : result.message,
          );
        })
        .catch((error: unknown) => setMoveErrorMessage(describeError(error)));
    },
    [services, onFeedMoved],
  );

  const handleRemoveFeed = useCallback(
    (feedId: string) => {
      setRemoveErrorMessage(null);
      services.localStore
        .deleteFeed(feedId)
        .then(() => {
          setItems((current) => current.filter((item) => item.id !== feedId));
          onFeedRemoved?.(feedId);
        })
        .catch((error: unknown) => {
          setRemoveErrorMessage(describeError(error));
        });
    },
    [services, onFeedRemoved],
  );

  if (loadState === "loading") {
    return (
      <nav class="feed-sidebar" aria-label="Feeds">
        <p class="feed-sidebar__loading" aria-live="polite">
          Loading feeds…
        </p>
      </nav>
    );
  }

  if (loadState === "error") {
    return (
      <nav class="feed-sidebar" aria-label="Feeds">
        <p class="feed-sidebar__error" role="alert">
          Could not load your feeds from local storage. {errorMessage}
        </p>
      </nav>
    );
  }

  return (
    // One placed container: a bare Fragment would make the error messages direct
    // children of the shell's grid, with no area of their own.
    <div class="feed-sidebar-pane">
      {moveErrorMessage && (
        <p class="feed-sidebar__move-error" role="alert">
          Could not change this feed's collection. {moveErrorMessage}
        </p>
      )}
      {removeErrorMessage && (
        <p class="feed-sidebar__remove-error" role="alert">
          Could not remove this feed. {removeErrorMessage}
        </p>
      )}
      <FeedSidebar
        feeds={items}
        selectedFeedId={selectedFeedId}
        onSelectFeed={onSelectFeed}
        onRemoveFeed={handleRemoveFeed}
        onMoveFeed={handleMoveFeed}
        showViews
      />
    </div>
  );
}
