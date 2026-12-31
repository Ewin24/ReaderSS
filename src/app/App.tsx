/**
 * App shell layout and composition. `feeds`/`entries` stay as an OPTIONAL
 * test-only override (`AppProps`) -- when supplied, `App` renders exactly
 * that data synchronously, which is what every layout/focus/selection/
 * empty-state test still exercises. Production (`main.tsx`) never passes
 * them: with no override, `App` loads feeds and the selected feed's
 * entries from `services.localStore` on mount and on selection change.
 *
 * Regardless of data source, `EntryListContainer`/`ReadingPaneContainer`
 * render the list and reading pane, so every read/unread and star/unstar
 * toggle always routes through the real `toggleRead`/`toggleStar` services
 * -- even in override/test mode, which is why every `App` test now needs a
 * `ServicesProvider` ancestor.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { FeedSidebar, type FeedSidebarItem } from "../ui/components/FeedSidebar";
import { EntryListContainer } from "../ui/containers/EntryListContainer";
import { ReadingPaneContainer } from "../ui/containers/ReadingPaneContainer";
import { FeedSidebarContainer } from "../ui/containers/FeedSidebarContainer";
import { AddFeedContainer } from "../ui/containers/AddFeedContainer";
import { BackupContainer } from "../ui/containers/BackupContainer";
import { OpmlContainer } from "../ui/containers/OpmlContainer";
import { ExploreContainer } from "../ui/containers/ExploreContainer";
import { FeedNoteContainer } from "../ui/containers/FeedNoteContainer";
import { RefreshContainer } from "../ui/containers/RefreshContainer";
import { SearchContainer } from "../ui/containers/SearchContainer";
import { useEntryToggles } from "../ui/containers/useEntryToggles";
import { requestPersistentStorage } from "../ui/requestPersistentStorage";
import { SettingsPanel } from "../ui/components/SettingsPanel";
import type { ReadingPaneEntry } from "../ui/components/ReadingPane";
import { useSanitizer } from "../ui/components/SafeHtml";
import { describeError } from "../domain/errors/describeError";
import { STARRED_VIEW, UNREAD_VIEW, VIEW_LABELS } from "../domain/feeds/libraryViews";
import { shortHash } from "../domain/identity/hash";
import type { SearchResult } from "../domain/search/librarySearch";
import { contentPageCount, splitTopLevelHtmlBlocks } from "../domain/visual/contentPagination";
import { PAGINATED_PAGE_SIZE, pageCount, paginate } from "../domain/visual/pagination";
import { markEntriesRead } from "../services/markEntriesRead";
import { useServices } from "./providers/ServicesContext";
import { useVisualSettings } from "./providers/SettingsProvider";
import type { AppEntry, AppFeed } from "./types";
import { useDismissable } from "./useDismissable";
import { useLibraryData } from "./useLibraryData";
import { DESKTOP_QUERY, useMediaQuery } from "./useMediaQuery";
import { markLibrary } from "./libraryMark";
import { usePageMemory } from "./usePageMemory";
import { useRefreshSignals } from "./useRefreshSignals";
import { useFullArticle } from "./useFullArticle";
import { useShortcuts } from "./useShortcuts";
import { useViewportPageSize } from "./useViewportPageSize";
import "../styles/grid.css";
import "../styles/visual.css";
import "../styles/ui.css";

export interface AppProps {
  /** Test-only override: when supplied, `App` renders exactly this data
   * instead of loading from `services.localStore`. Production callers
   * (`main.tsx`) never pass these. */
  feeds?: AppFeed[];
  entries?: AppEntry[];
  /** Refresh old feeds on open and on return. On in production; off by default
   * so a test only sees the requests it makes. */
  autoRefresh?: boolean;
  /** Opens Explore on this topic (a link from the landing page). */
  exploreTopic?: string;
}

type MobileView = "list" | "reading";

const EMPTY_MESSAGES: Readonly<Record<string, string>> = {
  [UNREAD_VIEW]: "You're all caught up.",
  [STARRED_VIEW]: "No starred articles yet.",
};

function emptyMessageFor(selection: string | null): string {
  if (selection === null) return "Add a feed to see its entries, or pick one in Explore.";
  return EMPTY_MESSAGES[selection] ?? "This feed has no entries yet.";
}

export function App({
  feeds: feedsOverride,
  entries: entriesOverride,
  autoRefresh = false,
  exploreTopic,
}: AppProps = {}) {
  const services = useServices();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const usingOverride = feedsOverride !== undefined;
  const { settings, updateSettings, saveError } = useVisualSettings();
  const paginated = settings.navMode === "paginated";
  // The same single sanitize choke point SafeHtml uses (DOMPurify), needed
  // here only to derive the content page count from the clean body.
  const sanitize = useSanitizer();
  // Viewport-adaptive content page size: number of blocks that fit in the
  // reading-pane height. Only active when navMode="paginated". Falls back to
  // the domain constant (6) in test environments without ResizeObserver.
  const contentBlocksPerPage = useViewportPageSize();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsPanelRef = useRef<HTMLDivElement>(null);
  const settingsToggleRef = useRef<HTMLButtonElement>(null);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  useDismissable(settingsOpen, closeSettings, settingsPanelRef, settingsToggleRef);

  const [exploreOpen, setExploreOpen] = useState(exploreTopic !== undefined);
  const explorePanelRef = useRef<HTMLDivElement>(null);
  const exploreToggleRef = useRef<HTMLButtonElement>(null);
  /** Stays mounted once opened, so closing it loses no topic, progress or error. */
  const exploreUsedRef = useRef(false);
  if (exploreOpen) exploreUsedRef.current = true;
  const closeExplore = useCallback(() => setExploreOpen(false), []);
  useDismissable(exploreOpen, closeExplore, explorePanelRef, exploreToggleRef);

  const [toggleErrorMessage, setToggleErrorMessage] = useState<string | null>(null);
  const {
    feedListVersion,
    entriesVersion,
    feedSidebarSignal,
    bumpFeedList,
    bumpEntryState,
    bumpEntries,
  } = useRefreshSignals();

  /** A feed id, or one of the library-wide views. */
  const [selectedFeedId, setSelectedFeedId] = useState<string | null>(
    feedsOverride?.[0]?.id ?? null,
  );
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  /** Narrow screens only: the feeds fold away once one is picked. */
  const [feedsOpen, setFeedsOpen] = useState(true);
  const feedsToggleRef = useRef<HTMLButtonElement>(null);
  const [mobileView, setMobileView] = useState<MobileView>("list");
  const readingHeadingRef = useRef<HTMLHeadingElement>(null);
  const entryListRef = useRef<HTMLUListElement>(null);
  const previousMobileViewRef = useRef<MobileView>(mobileView);

  const library = useLibraryData({
    localStore: services.localStore,
    enabled: !usingOverride,
    selection: selectedFeedId,
    openEntryId: selectedEntryId,
    feedListVersion,
    entriesVersion,
  });
  const { feedsState, entriesState, patchFeed, replaceEntry } = library;
  const feeds = feedsOverride ?? library.feeds;
  const subscribedIds = useMemo(() => new Set(feeds.map((feed) => feed.id)), [feeds]);

  // Default feed selection once the store's feed list has loaded (mirrors
  // the override path's lazy-initializer default of "first feed").
  useEffect(() => {
    if (usingOverride || feedsState.status !== "loaded") return;
    // With one feed, "everything" is that feed.
    const home = library.feeds.length > 1 ? UNREAD_VIEW : (library.feeds[0]?.id ?? null);
    setSelectedFeedId((current) => current ?? home);
  }, [usingOverride, feedsState.status, library.feeds]);

  const hasFeeds = library.feeds.length > 0;
  useEffect(() => {
    if (!usingOverride && feedsState.status === "loaded") markLibrary(hasFeeds);
  }, [usingOverride, feedsState.status, hasFeeds]);

  // An empty library opens on Explore, once: closing it, or removing the last
  // feed later, does not bring it back.
  const welcomedRef = useRef(false);
  useEffect(() => {
    if (usingOverride || feedsState.status !== "loaded" || welcomedRef.current) return;
    welcomedRef.current = true;
    if (library.feeds.length === 0) setExploreOpen(true);
  }, [usingOverride, feedsState.status, library.feeds]);

  const feedEntries = useMemo(
    () =>
      usingOverride
        ? (entriesOverride ?? []).filter((entry) => entry.feedId === selectedFeedId)
        : library.entries,
    [usingOverride, entriesOverride, library.entries, selectedFeedId],
  );

  /** The article whose reader prefers the feed's own text. */
  const [feedVersionOf, setFeedVersionOf] = useState<string | null>(null);
  const showsFullArticle = settings.fullArticles === "on" && feedVersionOf !== selectedEntryId;
  const storedEntry = useMemo(
    () => feedEntries.find((entry) => entry.id === selectedEntryId) ?? null,
    [feedEntries, selectedEntryId],
  );
  /** From here on, a full article is simply the entry's content. */
  const selectedEntry = useMemo(
    () =>
      storedEntry?.article && showsFullArticle
        ? { ...storedEntry, content: storedEntry.article }
        : storedEntry,
    [storedEntry, showsFullArticle],
  );

  const feedTitles = useMemo(() => new Map(feeds.map((feed) => [feed.id, feed.title])), [feeds]);
  const selectedFeed = feeds.find((feed) => feed.id === selectedFeedId) ?? null;

  const entryListItems = useMemo(
    () =>
      feedEntries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        feedTitle: feedTitles.get(entry.feedId) ?? "Unknown feed",
        publishedAt: entry.publishedAt,
        read: entry.read,
        starred: entry.starred,
      })),
    [feedEntries, feedTitles],
  );

  const listPageCount = pageCount(entryListItems);
  const [listPage, goToListPage] = usePageMemory(selectedFeedId, listPageCount);
  const visibleEntryItems = paginated ? paginate(entryListItems, listPage) : entryListItems;

  /**
   * The article a search result asked for, waiting for its feed's entries to
   * arrive.
   *
   * Opening a result is a two-step move: selecting the feed starts a load, and
   * only once that load lands does the entry exist in a list that can be paged
   * to. Without this, picking the fortieth match of a feed would select the
   * right article and leave the list sitting on page one, with the reader
   * looking at a reading pane whose entry is nowhere in the list beside it.
   */
  // State, not a ref: it has to change in the same render as the selected feed.
  // An effect left over from the render before the click would otherwise see the
  // new request with the old feed, and throw it away.
  const [pendingSearchEntry, setPendingSearchEntry] = useState<{
    feedId: string;
    entryId: string;
  } | null>(null);

  useEffect(() => {
    if (pendingSearchEntry === null) return;
    if (pendingSearchEntry.feedId !== selectedFeedId) {
      // Something else navigated in the meantime; that wins.
      setPendingSearchEntry(null);
      return;
    }
    const index = entryListItems.findIndex((item) => item.id === pendingSearchEntry.entryId);
    // NOT found is not a failure yet: this feed's entries may still be loading.
    // Held rather than dropped, so the jump happens on the render where they
    // actually arrive.
    if (index < 0) return;
    setPendingSearchEntry(null);
    goToListPage(Math.floor(index / PAGINATED_PAGE_SIZE) + 1);
  }, [pendingSearchEntry, entryListItems, selectedFeedId, goToListPage]);

  // Content pagination (navMode=paginated): the reading pane's body is split
  // into pages. `contentBody` is what `ReadingPane` renders (`content` else
  // `summary`). The page count is derived from the CLEAN body (single sanitize
  // choke point, same cacheKey ReadingPane uses so the LRU memo dedupes) -- we
  // never split raw feed HTML here.
  const contentBody = selectedEntry ? (selectedEntry.content ?? selectedEntry.summary) : null;
  /** Entry id AND body hash: a corrected post is a different document, so its
   * old page number does not apply to it. */
  const contentKey = useMemo(
    () => (contentBody === null ? null : `${selectedEntryId}:${shortHash(contentBody)}`),
    [contentBody, selectedEntryId],
  );
  const contentPages = useMemo(() => {
    if (!paginated || contentBody === null || contentKey === null) return 1;
    const blocks = splitTopLevelHtmlBlocks(sanitize(contentBody, contentKey));
    return contentPageCount(blocks, contentBlocksPerPage);
  }, [paginated, contentBody, contentKey, sanitize, contentBlocksPerPage]);
  const [contentPage, goToContentPage] = usePageMemory(contentKey, contentPages);
  const contentPaginationActive = paginated && contentPages > 1;

  // Only used in override/test mode: the store-driven sidebar renders
  // through `FeedSidebarContainer` below instead, which loads its own feed
  // list and unread counts directly from `services.localStore`.
  const overrideFeedSidebarItems: FeedSidebarItem[] = useMemo(
    () =>
      (feedsOverride ?? []).map((feed) => ({
        id: feed.id,
        title: feed.title,
        folder: feed.folder,
        unreadCount: (entriesOverride ?? []).filter(
          (entry) => entry.feedId === feed.id && entry.read === 0,
        ).length,
      })),
    [feedsOverride, entriesOverride],
  );

  const readingPaneEntry: ReadingPaneEntry | null = selectedEntry
    ? { ...selectedEntry, feedTitle: feedTitles.get(selectedEntry.feedId) ?? "Unknown feed" }
    : null;

  function handleSelectFeed(feedId: string) {
    setSelectedFeedId(feedId);
    setSelectedEntryId(null);
    setMobileView("list");
    setFeedsOpen(false);
    // The button just pressed is about to disappear.
    feedsToggleRef.current?.focus();
  }

  function handleSelectEntry(entryId: string) {
    setSelectedEntryId(entryId);
    setMobileView("reading");
  }

  function handleBack() {
    setMobileView("list");
  }

  /**
   * Opens whatever a search result points at. This is the "take me to where
   * you found it" half of the search: a result is only useful if it lands you
   * on the thing itself.
   *
   * A FEED result behaves exactly like clicking that feed in the sidebar. An
   * ARTICLE result selects its feed AND the article -- possibly a feed other
   * than the one being read, which is the whole point of searching the library
   * rather than the open list -- and opens the reading pane on a narrow
   * viewport. The list page catches up through `pendingSearchEntry` above,
   * once that feed's entries have loaded.
   */
  const handleSearchResult = useCallback((result: SearchResult) => {
    if (result.kind === "feed") {
      setPendingSearchEntry(null);
      setSelectedFeedId(result.feedId);
      setSelectedEntryId(null);
      setMobileView("list");
      return;
    }
    setPendingSearchEntry({ feedId: result.feedId, entryId: result.entryId });
    setSelectedFeedId(result.feedId);
    setSelectedEntryId(result.entryId);
    setMobileView("reading");
  }, []);

  // Refreshes one entry from the store after its toggle write settles, so
  // the store-driven list/pane reflect the new read/starred state. A no-op
  // in override mode: the entries there are a static test prop, so there is
  // nothing to update in place.
  const handleEntryChanged = useCallback(
    (entryId: string) => {
      // A toggle that went through means the last failure no longer describes
      // the current state, so its banner goes away (also in override mode).
      setToggleErrorMessage(null);
      if (usingOverride) return;
      services.localStore
        .getEntry(entryId)
        .then((entry) => {
          if (entry === undefined) return;
          replaceEntry(entry);
          bumpEntryState();
        })
        .catch((error: unknown) => setToggleErrorMessage(describeError(error)));
    },
    [usingOverride, services, replaceEntry, bumpEntryState],
  );

  const handleToggleError = useCallback((_entryId: string, message: string) => {
    setToggleErrorMessage(message);
  }, []);

  const unreadIds = useMemo(
    () => entryListItems.filter((entry) => entry.read === 0).map((entry) => entry.id),
    [entryListItems],
  );
  const handleMarkAllRead = useCallback(() => {
    markEntriesRead(services, unreadIds)
      .then(({ errorMessage }) => setToggleErrorMessage(errorMessage))
      .catch((error: unknown) => setToggleErrorMessage(describeError(error)))
      .finally(() => {
        bumpEntries();
        bumpEntryState();
      });
  }, [services, unreadIds, bumpEntries, bumpEntryState]);

  /** The feed list is the single owner of a note's value; the container reports
   * the saved text back here instead of keeping its own copy. */
  const handleNoteSaved = useCallback(
    (feedId: string, note: string | null) => patchFeed(feedId, { note }),
    [patchFeed],
  );

  /** Same single-owner rule as `handleNoteSaved`. */
  const handleFeedMoved = useCallback(
    (feedId: string, folder: string | null) => patchFeed(feedId, { folder }),
    [patchFeed],
  );

  /**
   * An OPML import, a restored backup and Explore add feeds one after another.
   * Unlike a single subscribe this does NOT
   * select anything: picking one of forty imported feeds for the user would be
   * an arbitrary jump away from wherever they were.
   */
  const handleFeedsImported = useCallback(() => {
    requestPersistentStorage();
    bumpFeedList();
    bumpEntries();
  }, [bumpFeedList, bumpEntries]);

  // A newly subscribed feed must appear in the feed list without a page
  // reload, and is also selected immediately, so its entries are visible
  // without an extra click.
  const handleFeedSubscribed = useCallback(
    (feedId: string) => {
      requestPersistentStorage();
      bumpFeedList();
      setSelectedFeedId(feedId);
      setSelectedEntryId(null);
    },
    [bumpFeedList],
  );

  // Removing the selected feed clears the selection. In a library-wide view
  // the selection stays, but the list has to drop that feed's entries.
  const openEntryFeedId = selectedEntry?.feedId ?? null;
  const handleFeedRemoved = useCallback(
    (feedId: string) => {
      if (openEntryFeedId === feedId) setSelectedEntryId(null);
      setSelectedFeedId((current) => (current === feedId ? null : current));
      bumpFeedList();
      bumpEntries();
    },
    [openEntryFeedId, bumpFeedList, bumpEntries],
  );

  // A refresh does not add/remove feeds, only fetches new
  // content for existing ones, so only the entries/entry-state signals are
  // bumped -- never `bumpFeedList`, which would needlessly reload
  // the feed list (feed titles/folders do not change on refresh).
  const handleRefreshCompleted = useCallback(() => {
    bumpEntries();
    bumpEntryState();
  }, [bumpEntries, bumpEntryState]);

  // On a narrow viewport, only one of EntryList/ReadingPane is mounted at a
  // time, per the responsive-layout requirement, and unmounting the
  // focused element resets browser focus to <body> with no recovery - a
  // keyboard/screen-reader user would have to tab from the top of the page
  // on every navigation. On desktop both panes stay mounted, so there is
  // nothing to restore focus to.
  useEffect(() => {
    const previous = previousMobileViewRef.current;
    previousMobileViewRef.current = mobileView;

    if (isDesktop || previous === mobileView) {
      return;
    }

    if (mobileView === "reading") {
      readingHeadingRef.current?.focus();
    } else {
      const selectedItem =
        entryListRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]');
      (selectedItem ?? entryListRef.current)?.focus();
    }
  }, [mobileView, isDesktop]);

  const { setRead, setStarred } = useEntryToggles({
    onEntryChanged: handleEntryChanged,
    onToggleError: handleToggleError,
  });

  const showList = isDesktop || mobileView === "list";
  const showReadingPane = isDesktop || mobileView === "reading";
  /** The article actually on screen: the only one a shortcut may change. */
  const openEntry = showReadingPane ? selectedEntry : null;

  const articleFetch = useFullArticle(
    showReadingPane ? storedEntry : null,
    !usingOverride && showsFullArticle,
    handleEntryChanged,
  );
  const fullArticle =
    storedEntry?.article && settings.fullArticles === "on"
      ? showsFullArticle
        ? "shown"
        : "hidden"
      : articleFetch;

  /** Set by a shortcut, so the list follows the selection once it has rendered. */
  const followSelectionRef = useRef(false);

  function openNeighbour(step: 1 | -1) {
    const current = feedEntries.findIndex((entry) => entry.id === selectedEntryId);
    // With nothing open, the first one on screen.
    const start = paginated ? (listPage - 1) * PAGINATED_PAGE_SIZE : 0;
    const index = current < 0 ? start : current + step;
    const next = feedEntries[index];
    if (next === undefined) return;
    followSelectionRef.current = true;
    if (paginated) goToListPage(Math.floor(index / PAGINATED_PAGE_SIZE) + 1);
    handleSelectEntry(next.id);
  }

  useEffect(() => {
    if (!followSelectionRef.current) return;
    followSelectionRef.current = false;
    const list = entryListRef.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]');
    item?.scrollIntoView?.({ block: "nearest" });
    // Focus left on the previous article would reopen it on Enter.
    if (list?.contains(document.activeElement)) item?.focus();
  }, [selectedEntryId, listPage]);

  useShortcuts(settings.shortcuts === "on" && !settingsOpen && !exploreOpen, {
    j: () => openNeighbour(1),
    k: () => openNeighbour(-1),
    s: () => {
      if (openEntry) setStarred(openEntry.id, openEntry.starred === 1 ? 0 : 1);
    },
    m: () => {
      if (openEntry) setRead(openEntry.id, openEntry.read === 1 ? 0 : 1);
    },
  });

  /** Loading and failure states for the list column, or `null` when there is
   * a list to show. */
  function listStatus() {
    if (usingOverride) return null;
    if (feedsState.status === "loading") return "Loading your feeds…";
    if (entriesState.status === "loading") return "Loading entries…";
    return null;
  }

  function listError() {
    if (usingOverride) return null;
    if (feedsState.status === "error") {
      return `Could not load your feeds from local storage. ${feedsState.message}`;
    }
    if (entriesState.status === "error") {
      return `Could not load these entries from local storage. ${entriesState.message}`;
    }
    return null;
  }

  function renderEntryList() {
    const error = listError();
    if (error !== null) {
      return (
        <div class="entry-list-pane">
          <p class="entry-list entry-list--error" role="alert">
            {error}
          </p>
        </div>
      );
    }
    const status = listStatus();
    if (status !== null) {
      return (
        <div class="entry-list-pane">
          <p class="entry-list entry-list--loading" aria-live="polite">
            {status}
          </p>
        </div>
      );
    }
    return (
      <EntryListContainer
        entries={visibleEntryItems}
        selectedEntryId={selectedEntryId}
        onSelectEntry={handleSelectEntry}
        showFeed={selectedFeed === null}
        listRef={entryListRef}
        title={selectedFeed?.title ?? VIEW_LABELS[selectedFeedId ?? ""]}
        emptyMessage={emptyMessageFor(selectedFeedId)}
        onMarkAllRead={unreadIds.length > 0 ? handleMarkAllRead : undefined}
        onEntryChanged={handleEntryChanged}
        onToggleError={handleToggleError}
        page={paginated ? listPage : undefined}
        pageCount={paginated ? listPageCount : undefined}
        onPrevPage={paginated ? () => goToListPage(listPage - 1) : undefined}
        onNextPage={paginated ? () => goToListPage(listPage + 1) : undefined}
      />
    );
  }

  return (
    // `data-view` lets grid.css give the whole screen to the open article on a
    // narrow viewport; it has no effect at the desktop breakpoint.
    <div
      class="app-shell"
      data-view={mobileView}
      data-feeds={isDesktop || feedsOpen ? undefined : "closed"}
    >
      {toggleErrorMessage && (
        <p class="app-shell__toggle-error" role="alert">
          {toggleErrorMessage}
          <button
            type="button"
            class="btn app-shell__toggle-error-dismiss"
            aria-label="Dismiss error"
            onClick={() => setToggleErrorMessage(null)}
          >
            ×
          </button>
        </p>
      )}
      <div class="app-shell__actions">
        <AddFeedContainer onSubscribed={handleFeedSubscribed} />
        {!isDesktop && (
          <button
            ref={feedsToggleRef}
            type="button"
            class="btn"
            aria-expanded={feedsOpen}
            onClick={() => setFeedsOpen((open) => !open)}
          >
            Feeds
          </button>
        )}
        <RefreshContainer autoRefresh={autoRefresh} onRefreshed={handleRefreshCompleted} />
        <button
          ref={exploreToggleRef}
          type="button"
          class="btn app-shell__explore-toggle"
          aria-expanded={exploreOpen}
          aria-controls="app-explore-panel"
          onClick={() => {
            closeSettings();
            setExploreOpen((open) => !open);
          }}
        >
          {exploreOpen ? "Close Explore" : "Explore"}
        </button>
        <button
          ref={settingsToggleRef}
          type="button"
          class="btn app-shell__settings-toggle"
          aria-expanded={settingsOpen}
          aria-controls="app-settings-panel"
          onClick={() => {
            closeExplore();
            setSettingsOpen((open) => !open);
          }}
        >
          {settingsOpen ? "Close settings" : "Settings"}
        </button>
      </div>
      {/* Its own full-width row (see grid.css's placement contract). Rendered
       * in override/test mode too: like the read/star toggles, it routes
       * through the real services rather than the override's fixed props, and
       * it reads nothing at all until someone types. */}
      <div class="app-shell__search">
        <SearchContainer onSelectResult={handleSearchResult} refreshSignal={feedSidebarSignal} />
      </div>
      <div
        id="app-settings-panel"
        ref={settingsPanelRef}
        class="app-shell__settings"
        hidden={!settingsOpen}
      >
        {saveError !== null && (
          <p class="app-shell__settings-error" role="alert">
            Your settings could not be saved, so they will be lost on reload. {saveError}
          </p>
        )}
        <SettingsPanel settings={settings} onUpdateSettings={updateSettings} />
        {/* Lives inside the settings row rather than the actions bar: an
         * import is an occasional, deliberate act, not a per-session control,
         * and putting it here keeps it out of the way without hiding it. It
         * is a child of this row's div, NOT of `.app-shell` -- adding a
         * direct `.app-shell` child would need its own grid area (see
         * grid.css's placement contract and `grid.test.ts`'s guard). */}
        <BackupContainer onRestored={handleFeedsImported} />
        <OpmlContainer onImported={handleFeedsImported} />
        <p class="app-shell__about">
          <a href="/#about">About ReaderSS</a>
        </p>
      </div>
      {/* Floats in the settings' place: only one of the two is open. */}
      <div
        id="app-explore-panel"
        ref={explorePanelRef}
        class="app-shell__settings"
        hidden={!exploreOpen}
      >
        {exploreUsedRef.current && (
          <ExploreContainer
            subscribedIds={subscribedIds}
            initialTopic={exploreTopic}
            onSubscribed={handleFeedsImported}
          />
        )}
      </div>
      {/* Its own full-width row (see grid.css's placement contract): the note
       * is about the whole feed, so it belongs above the panes rather than
       * inside the list or the reading pane. Renders nothing at all when no
       * feed is selected, and the row is `auto`, so it costs no space. */}
      <div class="app-shell__feed-note">
        {/* Keyed by feed: a half-typed draft or an error never carries over to
         * another feed, even one with the same title. */}
        <FeedNoteContainer
          key={selectedFeedId}
          feedId={selectedFeed?.id ?? null}
          feedTitle={selectedFeed?.title ?? null}
          note={selectedFeed?.note ?? null}
          onNoteSaved={handleNoteSaved}
        />
      </div>
      {usingOverride ? (
        <FeedSidebar
          feeds={overrideFeedSidebarItems}
          selectedFeedId={selectedFeedId}
          onSelectFeed={handleSelectFeed}
        />
      ) : (
        <FeedSidebarContainer
          selectedFeedId={selectedFeedId}
          onSelectFeed={handleSelectFeed}
          refreshSignal={feedSidebarSignal}
          onFeedRemoved={handleFeedRemoved}
          onFeedMoved={handleFeedMoved}
        />
      )}
      {showList && renderEntryList()}
      {showReadingPane && (
        <ReadingPaneContainer
          entry={readingPaneEntry}
          fullArticle={fullArticle}
          onToggleFullArticle={() => setFeedVersionOf(showsFullArticle ? selectedEntryId : null)}
          onBack={!isDesktop ? handleBack : undefined}
          headingRef={readingHeadingRef}
          onEntryChanged={handleEntryChanged}
          onToggleError={handleToggleError}
          page={contentPaginationActive ? contentPage : undefined}
          pageCount={contentPaginationActive ? contentPages : undefined}
          // Same size used to derive `contentPages` above: counting
          // and slicing must agree, or the pane renders the wrong slice and
          // the trailing pages come out empty.
          blocksPerPage={contentPaginationActive ? contentBlocksPerPage : undefined}
          onPrevPage={contentPaginationActive ? () => goToContentPage(contentPage - 1) : undefined}
          onNextPage={contentPaginationActive ? () => goToContentPage(contentPage + 1) : undefined}
        />
      )}
    </div>
  );
}
