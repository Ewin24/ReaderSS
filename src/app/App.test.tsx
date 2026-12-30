import { articleSourceStub } from "../test/doubles/articleSourceStub";
import { feedsmithOpmlCodec } from "../adapters/opml/feedsmithOpmlCodec";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within, act } from "@testing-library/preact";
import { feedParser as realFeedParser } from "../adapters/feed/feedParser";
import { createIdbLocalStore } from "../adapters/store/idbLocalStore";
import { openReaderSSDatabase } from "../adapters/store/schema";
import { App } from "./App";
import type { AppEntry, AppFeed } from "./types";
import type { ClockPort } from "../ports/ClockPort";
import type { FeedParserPort } from "../ports/FeedParserPort";
import type { FeedFetchResult, FeedSourcePort } from "../ports/FeedSourcePort";
import type { LocalStorePort } from "../ports/LocalStorePort";
import { createEntry, type Entry } from "../domain/models/Entry";
import { createFeed, type Feed } from "../domain/models/Feed";
import { ServicesProvider } from "./providers/ServicesContext";
import { SettingsProvider } from "./providers/SettingsProvider";
import { SanitizerContext, type SanitizeFn } from "../ui/components/SafeHtml";

// `App` assumes a `SanitizerContext.Provider` ancestor -- `main.tsx` supplies
// the real one; these tests are not re-testing sanitization
// correctness (`SafeHtml.test.tsx` already does, with the real
// `DomPurifySanitizer` and its malicious payload list), so an identity
// function is enough to prove `App`'s own wiring reaches `ReadingPane`.
const identitySanitize: SanitizeFn = (html) => html;

const feeds: AppFeed[] = [
  { id: "feed-1", title: "Hacker News", folder: null },
  { id: "feed-2", title: "Ars Technica", folder: "Tech" },
];

const entries: AppEntry[] = [
  {
    id: "entry-1",
    feedId: "feed-1",
    title: "IndexedDB in practice",
    publishedAt: "2026-08-18T09:00:00.000Z",
    read: 0,
    starred: 1,
    link: "https://example.com/1",
    summary: null,
    content: "Full article body.",
  },
  {
    id: "entry-2",
    feedId: "feed-2",
    title: "Service worker gotchas",
    publishedAt: "2026-08-17T09:00:00.000Z",
    read: 0,
    starred: 0,
    link: "https://example.com/2",
    summary: null,
    content: "Another article body.",
  },
];

const clock: ClockPort = { now: () => "2026-08-19T10:00:00.000Z" };
const feedSource: FeedSourcePort = { fetchFeed: vi.fn() };
const feedParser: FeedParserPort = { parse: vi.fn() };

/**
 * `App` now always renders through `EntryListContainer`/`ReadingPaneContainer`,
 * which bind to real `toggleRead`/`toggleStar` via
 * `ServicesContext` regardless of whether `feeds`/`entries` were supplied as
 * a test override. Every test below therefore needs a `ServicesProvider`
 * ancestor -- this fake store is built from the SAME `feeds`/`entries`
 * fixtures the override props use, so a toggle click (routed through the
 * real service, not a mock of the service) behaves sanely against it.
 */
function toDomainFeed(feed: AppFeed): Feed {
  return createFeed({
    id: feed.id,
    url: `https://example.com/${feed.id}.xml`,
    normalizedUrl: `https://example.com/${feed.id}.xml`,
    title: feed.title,
    folder: feed.folder,
    addedAt: "2026-08-01T00:00:00.000Z",
  });
}

function toDomainEntry(entry: AppEntry): Entry {
  return {
    ...createEntry({
      id: entry.id,
      feedId: entry.feedId,
      contentHash: `hash-${entry.id}`,
      title: entry.title,
      link: entry.link,
      publishedAt: entry.publishedAt,
      fetchedAt: entry.publishedAt,
      summaryHtml: entry.summary,
      contentHtml: entry.content,
    }),
    read: entry.read,
    starred: entry.starred,
  };
}

/** What `countUnreadByFeed` returns for a fake's current entries. */
function unreadCounts(domainEntries: readonly Entry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of domainEntries) {
    if (entry.read === 0) counts.set(entry.feedId, (counts.get(entry.feedId) ?? 0) + 1);
  }
  return counts;
}

function makeLocalStore(domainFeeds: Feed[], domainEntries: Entry[]): LocalStorePort {
  return {
    getFeed: vi.fn(async (id: string) => domainFeeds.find((feed) => feed.id === id)),
    listFeeds: vi.fn(async () => domainFeeds),
    listFeedsByFolder: vi.fn(),
    putFeed: vi.fn(),
    mergeLibrary: vi.fn(),
    updateFeed: vi.fn().mockResolvedValue(true),
    addFeedWithEntries: vi.fn().mockResolvedValue("created"),
    deleteFeed: vi.fn(),
    getEntry: vi.fn(async (id: string) => domainEntries.find((entry) => entry.id === id)),
    getEntryByFeedAndGuid: vi.fn(),
    putEntry: vi.fn().mockResolvedValue(undefined),
    pruneEntry: vi.fn(),
    listEntriesByFeed: vi.fn(async (feedId: string) =>
      domainEntries.filter((entry) => entry.feedId === feedId),
    ),
    listEntriesByFeedPublished: vi.fn(async (feedId: string) =>
      domainEntries
        .filter((entry) => entry.feedId === feedId)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    ),
    listEntriesByPublished: vi.fn(),
    listUnreadEntries: vi.fn(async () =>
      domainEntries
        .filter((entry) => entry.read === 0)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    ),
    countUnreadByFeed: vi.fn(async () => unreadCounts(domainEntries)),
    listStarredEntries: vi.fn(),
    getConfigValue: vi.fn(),
    putConfigValue: vi.fn(),
  } as unknown as LocalStorePort;
}

function renderApp(
  props: { feeds?: AppFeed[]; entries?: AppEntry[] } = {},
  localStore: LocalStorePort = makeLocalStore(feeds.map(toDomainFeed), entries.map(toDomainEntry)),
) {
  return render(
    <ServicesProvider
      services={{
        localStore,
        clock,
        feedSource,
        feedParser,
        opmlCodec: feedsmithOpmlCodec,
        articleSource: articleSourceStub,
      }}
    >
      <SettingsProvider>
        <SanitizerContext.Provider value={identitySanitize}>
          <App {...props} />
        </SanitizerContext.Provider>
      </SettingsProvider>
    </ServicesProvider>,
  );
}

/** The library opens on everything unread; this goes to its first feed. */
async function openFirstFeed() {
  fireEvent.click(await screen.findByRole("button", { name: /^hacker news,/i }));
}

function stubMatchMedia(matches: boolean) {
  // vi.stubGlobal (not a direct `window.matchMedia = ...` assignment) so the
  // afterEach's vi.unstubAllGlobals() actually reverts to setup.ts's default
  // stub between tests, instead of being a no-op that silently leaves the
  // previous test's mock in place.
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("App", () => {
  it("renders the feed sidebar, entry list, and reading pane landmarks", () => {
    stubMatchMedia(true);
    renderApp({ feeds, entries });

    expect(screen.getByRole("navigation", { name: "Feeds" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Entries" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Reading pane" })).toBeInTheDocument();
  });

  describe("responsive layout", () => {
    it("shows both the entry list and the reading pane at once on a wide viewport", () => {
      stubMatchMedia(true);
      renderApp({ feeds, entries });

      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));

      expect(screen.getByRole("list", { name: "Entries" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Reading pane" })).toBeInTheDocument();
    });

    it("shows only one of the entry list or the reading pane at a time on a narrow viewport", () => {
      stubMatchMedia(false);
      renderApp({ feeds, entries });

      expect(screen.getByRole("list", { name: "Entries" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Reading pane" })).not.toBeInTheDocument();
    });

    it("navigates to the reading pane on selection and back to the list via an explicit control", () => {
      stubMatchMedia(false);
      renderApp({ feeds, entries });

      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));

      expect(screen.queryByRole("list", { name: "Entries" })).not.toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Reading pane" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /back/i }));

      expect(screen.getByRole("list", { name: "Entries" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Reading pane" })).not.toBeInTheDocument();
    });

    it("moves focus to the reading pane heading after navigating to it on a narrow viewport", () => {
      stubMatchMedia(false);
      renderApp({ feeds, entries });

      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));

      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: /indexeddb in practice/i }),
      );
    });

    it("returns focus to the previously selected entry after navigating back to the list on a narrow viewport", () => {
      stubMatchMedia(false);
      renderApp({ feeds, entries });

      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));
      fireEvent.click(screen.getByRole("button", { name: /back/i }));

      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: /^indexeddb in practice/i }),
      );
    });
  });

  describe("selection", () => {
    it("selecting an entry marks it current in the list and renders it in the reading pane", () => {
      stubMatchMedia(true);
      renderApp({ feeds, entries });

      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));

      expect(screen.getByRole("button", { name: /^indexeddb in practice/i })).toHaveAttribute(
        "aria-current",
        "true",
      );
      expect(screen.getByRole("heading", { name: /indexeddb in practice/i })).toBeInTheDocument();
    });

    it("switching feeds clears the previous entry selection", () => {
      stubMatchMedia(true);
      renderApp({ feeds, entries });

      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));
      fireEvent.click(screen.getByRole("button", { name: /ars technica/i }));

      expect(screen.getByText(/select an entry/i)).toBeInTheDocument();
    });
  });

  describe("empty states (override props)", () => {
    it("shows an explicit empty state when there are no feeds", () => {
      stubMatchMedia(true);
      renderApp({ feeds: [], entries: [] }, makeLocalStore([], []));

      expect(screen.getByText(/no feeds yet/i)).toBeInTheDocument();
      expect(screen.getByText(/select an entry/i)).toBeInTheDocument();
    });

    it("shows an explicit empty state when the selected feed has no entries", () => {
      stubMatchMedia(true);
      renderApp({ feeds, entries: [] }, makeLocalStore(feeds.map(toDomainFeed), []));

      expect(screen.getByText(/this feed has no entries yet/i)).toBeInTheDocument();
    });
  });

  describe("loading real data via services, no override props", () => {
    it("loads feeds and entries from services.localStore, mounts EntryListContainer/ReadingPaneContainer, and routes a toggle click to putEntry", async () => {
      stubMatchMedia(true);
      const feed = toDomainFeed({ id: "feed-1", title: "Hacker News", folder: null });
      const entry = toDomainEntry({
        id: "entry-1",
        feedId: "feed-1",
        title: "IndexedDB in practice",
        publishedAt: "2026-08-18T09:00:00.000Z",
        read: 0,
        starred: 0,
        link: "https://example.com/1",
        summary: null,
        content: "Full article body.",
      });
      const localStore = makeLocalStore([feed], [entry]);

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      const toggleButton = await screen.findByRole("button", {
        name: /mark "indexeddb in practice" as read/i,
      });
      fireEvent.click(toggleButton);

      await waitFor(() => {
        expect(localStore.putEntry).toHaveBeenCalledWith(
          expect.objectContaining({
            id: "entry-1",
            read: 1,
            readChangedAt: "2026-08-19T10:00:00.000Z",
          }),
        );
      });
    });

    it("renders sanitized HTML content in the reading pane, not escaped text (proves SafeHtml/SanitizerContext are wired end to end)", async () => {
      stubMatchMedia(true);
      const feed = toDomainFeed({ id: "feed-1", title: "Hacker News", folder: null });
      const entry = toDomainEntry({
        id: "entry-1",
        feedId: "feed-1",
        title: "IndexedDB in practice",
        publishedAt: "2026-08-18T09:00:00.000Z",
        read: 0,
        starred: 0,
        link: "https://example.com/1",
        summary: null,
        content: "<strong>bold</strong> claim",
      });
      const localStore = makeLocalStore([feed], [entry]);

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      await screen.findByRole("button", { name: /^indexeddb in practice/i });
      fireEvent.click(screen.getByRole("button", { name: /^indexeddb in practice/i }));

      const strong = await screen.findByText("bold");
      expect(strong.tagName).toBe("STRONG");
    });

    it("shows a distinct loading state before the store resolves, not an empty state", async () => {
      stubMatchMedia(true);
      let resolveFeeds: (feeds: Feed[]) => void = () => {};
      const localStore = makeLocalStore([], []);
      localStore.listFeeds = vi.fn(
        () =>
          new Promise<Feed[]>((resolve) => {
            resolveFeeds = resolve;
          }),
      );

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      expect(screen.getByText(/loading your feeds/i)).toBeInTheDocument();
      expect(screen.queryByText(/add a feed to see its entries/i)).not.toBeInTheDocument();

      resolveFeeds([]);
      await waitFor(() =>
        expect(screen.getByText(/add a feed to see its entries/i)).toBeInTheDocument(),
      );
    });

    it("shows a distinct, honest error state -- not a false empty state -- when the store read fails", async () => {
      stubMatchMedia(true);
      const localStore = makeLocalStore([], []);
      localStore.listFeeds = vi.fn().mockRejectedValue(new Error("IDB closed"));

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      // Both the entry list and the sidebar report the failed read; which one
      // lands first is a timing detail, so neither is singled out.
      await waitFor(() => {
        const alerts = screen.getAllByRole("alert");
        for (const alert of alerts) {
          expect(alert).toHaveTextContent(/could not load your feeds/i);
        }
      });
      expect(screen.queryByText(/add a feed to see its entries/i)).not.toBeInTheDocument();
    });

    it("updates the sidebar's unread badge after marking an entry read", async () => {
      stubMatchMedia(true);
      const feed = toDomainFeed({ id: "feed-1", title: "Hacker News", folder: null });
      let currentEntry = toDomainEntry({
        id: "entry-1",
        feedId: "feed-1",
        title: "IndexedDB in practice",
        publishedAt: "2026-08-18T09:00:00.000Z",
        read: 0,
        starred: 0,
        link: "https://example.com/1",
        summary: null,
        content: "Full article body.",
      });

      // A stateful fake, not the shared `makeLocalStore` helper: proving the
      // badge follows the store requires `putEntry` to actually mutate the
      // entry that `listEntriesByFeed`/`getEntry` subsequently return, the
      // same way the real `idbLocalStore` would.
      const localStore: LocalStorePort = {
        ...makeLocalStore([feed], []),
        getFeed: vi.fn(async () => feed),
        listFeeds: vi.fn(async () => [feed]),
        getEntry: vi.fn(async () => currentEntry),
        listEntriesByFeed: vi.fn(async (feedId: string) =>
          feedId === currentEntry.feedId ? [currentEntry] : [],
        ),
        listEntriesByFeedPublished: vi.fn(async (feedId: string) =>
          feedId === currentEntry.feedId ? [currentEntry] : [],
        ),
        countUnreadByFeed: vi.fn(async () => unreadCounts([currentEntry])),
        putEntry: vi.fn(async (updated) => {
          currentEntry = updated;
        }),
      };

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      expect(
        await screen.findByRole("button", { name: /hacker news, 1 unread/i }),
      ).toBeInTheDocument();

      const toggleButton = await screen.findByRole("button", {
        name: /mark "indexeddb in practice" as read/i,
      });
      fireEvent.click(toggleButton);

      await waitFor(() => expect(localStore.putEntry).toHaveBeenCalled());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /hacker news, 0 unread/i })).toBeInTheDocument(),
      );
    });

    it("keeps an entry unread after an explicit 'mark as unread' click -- no silent auto-revert", async () => {
      stubMatchMedia(true);
      const feed = toDomainFeed({ id: "feed-1", title: "Hacker News", folder: null });
      // Starts READ, not unread: opening it must not itself write anything,
      // so the only `putEntry` call this test expects is the explicit
      // "Mark as unread" click below.
      let currentEntry = toDomainEntry({
        id: "entry-1",
        feedId: "feed-1",
        title: "IndexedDB in practice",
        publishedAt: "2026-08-18T09:00:00.000Z",
        read: 1,
        starred: 0,
        link: "https://example.com/1",
        summary: null,
        content: "Full article body.",
      });

      // A stateful, mutating fake -- same shape as the sidebar-badge test
      // above -- is REQUIRED to reproduce this bug: `App.tsx`'s
      // `handleEntryChanged` re-fetches the entry via `getEntry` after every
      // write and feeds the fresh object back into `ReadingPaneContainer`'s
      // `entry` prop, exactly as production does. A STATIC `entry` prop
      // (what `ReadingPaneContainer.test.tsx` alone uses) can never
      // reproduce this: the auto-mark effect's dependency on the live entry
      // never changes if the entry prop itself never changes.
      const localStore: LocalStorePort = {
        ...makeLocalStore([feed], []),
        getFeed: vi.fn(async () => feed),
        listFeeds: vi.fn(async () => [feed]),
        getEntry: vi.fn(async () => currentEntry),
        listEntriesByFeed: vi.fn(async (feedId: string) =>
          feedId === currentEntry.feedId ? [currentEntry] : [],
        ),
        listEntriesByFeedPublished: vi.fn(async (feedId: string) =>
          feedId === currentEntry.feedId ? [currentEntry] : [],
        ),
        countUnreadByFeed: vi.fn(async () => unreadCounts([currentEntry])),
        putEntry: vi.fn(async (updated) => {
          currentEntry = updated;
        }),
      };

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      const entryButton = await screen.findByRole("button", { name: /^indexeddb in practice/i });
      fireEvent.click(entryButton);

      const markUnreadButton = await screen.findByRole("button", { name: /^mark as unread$/i });
      fireEvent.click(markUnreadButton);

      // Wait for the explicit write to settle AND for it to have genuinely
      // round-tripped back through App's live state -- the list item's own
      // accessible name reaching "...unread" proves the round trip
      // completed, not just that `putEntry` was called once.
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /^indexeddb in practice,.*unread$/i }),
        ).toBeInTheDocument(),
      );

      // The bug this test exists to catch: the auto-mark-on-open effect,
      // watching the LIVE `entry` prop, sees the fresh `read: 0` value and
      // silently writes it straight back to `read: 1`. Give any such stray
      // effect/re-render several turns to run, then assert the SETTLED
      // state -- not merely that "unread" was reached at some point, which
      // a `waitFor` can catch on a transient flicker before a revert.
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(
        screen.getByRole("button", { name: /^indexeddb in practice,.*unread$/i }),
      ).toBeInTheDocument();
      expect(localStore.putEntry).toHaveBeenCalledTimes(1);
      expect(currentEntry.read).toBe(0);
    });
  });

  describe("toggle error banner", () => {
    it("shows a failed toggle, clears it on the next successful toggle, and can be dismissed", async () => {
      stubMatchMedia(true);
      const localStore = makeLocalStore(feeds.map(toDomainFeed), entries.map(toDomainEntry));
      vi.mocked(localStore.putEntry)
        .mockRejectedValueOnce(new Error("disk full"))
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("disk full"));
      renderApp({ feeds, entries }, localStore);
      const toggle = () =>
        fireEvent.click(
          screen.getByRole("button", { name: /mark "indexeddb in practice" as read/i }),
        );

      toggle();
      expect(await screen.findByRole("alert")).toBeInTheDocument();

      toggle();
      await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());

      toggle();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("settings panel", () => {
    it("shows the settings row with controls when the settings toggle is opened, and hides it when closed", () => {
      stubMatchMedia(true);
      renderApp({ feeds, entries });

      expect(screen.queryByRole("region", { name: /visual settings/i })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^settings$/i }));
      expect(screen.getByRole("region", { name: /visual settings/i })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: /^auto$/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^close settings$/i }));
      expect(screen.queryByRole("region", { name: /visual settings/i })).not.toBeInTheDocument();
    });

    it("changing a control persists config/visual through the provider round-trip", async () => {
      stubMatchMedia(true);
      const localStore = makeLocalStore(feeds.map(toDomainFeed), entries.map(toDomainEntry));
      renderApp({ feeds, entries }, localStore);

      fireEvent.click(screen.getByRole("button", { name: /^settings$/i }));
      fireEvent.click(screen.getByRole("radio", { name: /^paginated$/i }));

      await waitFor(() =>
        expect(localStore.putConfigValue).toHaveBeenCalledWith(
          "visual",
          expect.objectContaining({ navMode: "paginated" }),
        ),
      );
    });
  });

  describe("pagination (navMode=paginated, client-side slicing over already-loaded entries)", () => {
    // Deterministically flush ALL pending Preact effects. A single
    // `act` + one microtask is not always enough: the settings-load render
    // queues a reset-on-navMode-change effect whose execution can otherwise
    // race with (and clobber) the test's scroll. Several event-loop turns
    // guarantee every queued effect has run and settled before we interact.
    async function flushEffects() {
      for (let i = 0; i < 5; i += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
    }

    function makeManyEntries(count: number, feedId = "feed-1"): AppEntry[] {
      return Array.from({ length: count }, (_, i) => ({
        id: `entry-${i + 1}`,
        feedId,
        title: `Article ${i + 1}`,
        publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        read: 0,
        starred: 0,
        link: `https://example.com/${i + 1}`,
        summary: null,
        content: null,
      }));
    }

    function localStoreWithNavMode(navMode: "auto" | "paginated", many: AppEntry[]) {
      const store = makeLocalStore(feeds.map(toDomainFeed), many.map(toDomainEntry));
      store.getConfigValue = vi.fn(async <T,>(key: string): Promise<T | undefined> => {
        if (key === "visual") return { navMode } as T;
        return undefined;
      }) as LocalStorePort["getConfigValue"];
      return store;
    }

    it("shows only the first page slice when paginated", async () => {
      stubMatchMedia(true);
      const many = makeManyEntries(25);
      renderApp({ feeds, entries: many }, localStoreWithNavMode("paginated", many));

      expect(await screen.findByRole("button", { name: /^article 1, /i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^article 20, /i })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^article 21, /i })).not.toBeInTheDocument();
      expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    });

    /**
     * Reaching the bottom of a page USED to jump to the next one. That was
     * removed as a defect, not simplified away: a page of 20 entries rarely
     * fits a viewport-height pane, so the scrollbar was almost always there,
     * and scrolling to read the rest of the page silently replaced it. Page
     * changes are explicit now.
     */
    it("does NOT change page when the list is scrolled to its end", async () => {
      stubMatchMedia(true);
      const many = makeManyEntries(25);
      const localStore = localStoreWithNavMode("paginated", many);
      renderApp({ feeds, entries: many }, localStore);

      const list = await screen.findByRole("list", { name: "Entries" });
      await screen.findByText("Page 1 of 2");
      await flushEffects();
      Object.defineProperty(list, "clientHeight", { value: 50, configurable: true });
      Object.defineProperty(list, "scrollHeight", { value: 100, configurable: true });
      list.scrollTop = 50;
      fireEvent.scroll(list);
      await flushEffects();

      expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^article 1, /i })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^article 21, /i })).not.toBeInTheDocument();
    });

    it("advances to the next slice of already-loaded entries via Next, with no new store query", async () => {
      stubMatchMedia(true);
      const many = makeManyEntries(25);
      const localStore = localStoreWithNavMode("paginated", many);
      renderApp({ feeds, entries: many }, localStore);

      await screen.findByText("Page 1 of 2");
      await flushEffects();
      fireEvent.click(screen.getByRole("button", { name: /next page/i }));

      expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^article 21, /i })).toBeInTheDocument();
      // Slicing is client-side over already-loaded entries: no store query ran.
      expect(localStore.listEntriesByFeedPublished).not.toHaveBeenCalled();
    });

    it("resets to page 1 when the entries change", async () => {
      stubMatchMedia(true);
      const many = makeManyEntries(25);
      const first = renderApp({ feeds, entries: many }, localStoreWithNavMode("paginated", many));

      await screen.findByText("Page 1 of 2");
      await flushEffects();
      fireEvent.click(screen.getByRole("button", { name: /next page/i }));
      expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
      first.unmount();

      // Re-render with a different (smaller) entry set → page resets to 1.
      // With only one page the footer is hidden entirely (single-page
      // behavior), which also confirms the page is no longer on page 2.
      const smaller = makeManyEntries(5);
      const localStore = localStoreWithNavMode("paginated", smaller);
      renderApp({ feeds, entries: smaller }, localStore);

      expect(await screen.findByRole("list", { name: "Entries" })).toBeInTheDocument();
      expect(screen.queryByText(/page \d+ of \d+/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /next page/i })).not.toBeInTheDocument();
    });

    it("shows the full list with no slicing when navMode is auto", async () => {
      stubMatchMedia(true);
      const many = makeManyEntries(25);
      renderApp({ feeds, entries: many }, localStoreWithNavMode("auto", many));

      expect(await screen.findByRole("button", { name: /^article 1, /i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^article 25, /i })).toBeInTheDocument();
      expect(screen.queryByText(/page \d+ of \d+/i)).not.toBeInTheDocument();
    });
  });

  describe("content pagination (navMode=paginated, the reading pane's body split into pages)", () => {
    function localStoreWithNavMode(navMode: "auto" | "paginated", many: AppEntry[]) {
      const store = makeLocalStore(feeds.map(toDomainFeed), many.map(toDomainEntry));
      store.getConfigValue = vi.fn(async <T,>(key: string): Promise<T | undefined> => {
        if (key === "visual") return { navMode } as T;
        return undefined;
      }) as LocalStorePort["getConfigValue"];
      return store;
    }

    function makeLongEntry(): AppEntry {
      return {
        id: "entry-long",
        feedId: "feed-1",
        title: "A long article",
        publishedAt: "2026-08-18T09:00:00.000Z",
        read: 0,
        starred: 0,
        link: "https://example.com/long",
        summary: null,
        content:
          "<h1>Title</h1><p>P1</p><p>P2</p><p>P3</p><p>P4</p><p>P5</p><p>P6</p><p>P7</p><p>P8</p><p>P9</p><p>P10</p>",
      };
    }

    it("splits the selected entry's body into pages and renders only page 1 with a footer", async () => {
      stubMatchMedia(true);
      const many = [makeLongEntry()];
      renderApp({ feeds, entries: many }, localStoreWithNavMode("paginated", many));

      fireEvent.click(screen.getByRole("button", { name: /^a long article/i }));

      // Page 1 shows the first page's blocks; the footer reveals the total.
      // Wait for the footer first: it renders in the same commit as the
      // paginated page-1 body, so it is the deterministic signal that the
      // (asynchronously loaded) paginated mode is active before we assert on
      // the page content.
      expect(await screen.findByText(/page 1 of \d+/i)).toBeInTheDocument();
      expect(screen.getByText("P1")).toBeInTheDocument();
      // A block beyond the first page is not rendered.
      expect(screen.queryByText("P10")).not.toBeInTheDocument();
    });

    it("advances to the next content page when Next is clicked", async () => {
      stubMatchMedia(true);
      const many = [makeLongEntry()];
      renderApp({ feeds, entries: many }, localStoreWithNavMode("paginated", many));

      fireEvent.click(screen.getByRole("button", { name: /^a long article/i }));
      await screen.findByText(/page 1 of \d+/i);

      fireEvent.click(screen.getByRole("button", { name: /next page/i }));

      expect(await screen.findByText(/page 2 of \d+/i)).toBeInTheDocument();
    });

    it("resets the content page to 1 when a different entry is opened", async () => {
      stubMatchMedia(true);
      const long = makeLongEntry();
      const short = {
        ...long,
        id: "entry-short",
        title: "A short article",
        link: "https://example.com/short",
        content: "<p>Only one block.</p>",
      };
      const many = [long, short];
      renderApp({ feeds, entries: many }, localStoreWithNavMode("paginated", many));

      fireEvent.click(screen.getByRole("button", { name: /^a long article/i }));
      await screen.findByText(/page 1 of \d+/i);
      fireEvent.click(screen.getByRole("button", { name: /next page/i }));
      await screen.findByText(/page 2 of \d+/i);

      fireEvent.click(screen.getByRole("button", { name: /^a short article/i }));

      // The short entry has a single page → no footer (page effectively reset).
      expect(await screen.findByText("Only one block.")).toBeInTheDocument();
      expect(screen.queryByText(/page \d+ of \d+/i)).not.toBeInTheDocument();
    });

    it("does not paginate the pane content when navMode is auto", async () => {
      stubMatchMedia(true);
      const many = [makeLongEntry()];
      renderApp({ feeds, entries: many }, localStoreWithNavMode("auto", many));

      fireEvent.click(screen.getByRole("button", { name: /^a long article/i }));

      // Whole body rendered, no content-pagination footer.
      expect(await screen.findByText("P10")).toBeInTheDocument();
      expect(screen.queryByText(/page \d+ of \d+/i)).not.toBeInTheDocument();
    });
  });

  /**
   * `AddFeedContainer` and `RefreshContainer` mounted
   * inside `App.tsx`. Uses a stateful fake `LocalStorePort` (mutated by
   * `updateFeed`/`putEntry`/`deleteFeed`, the same way the real
   * `idbLocalStore` would be) rather than the shared static-array
   * `makeLocalStore` helper, since these flows genuinely change which feeds
   * and entries exist.
   */
  describe("add-feed, refresh, and remove-feed mounted in App", () => {
    function makeStatefulLocalStore(): LocalStorePort {
      let feedsState: Feed[] = [];
      let entriesState: Entry[] = [];
      return {
        getFeed: vi.fn(async (id: string) => feedsState.find((f) => f.id === id)),
        listFeeds: vi.fn(async () => feedsState),
        listFeedsByFolder: vi.fn(),
        putFeed: vi.fn(async (feed: Feed) => {
          feedsState = [...feedsState.filter((f) => f.id !== feed.id), feed];
        }),
        mergeLibrary: vi.fn(),
        updateFeed: vi.fn(
          async (id: string, patch: Partial<Feed>, entries: readonly Entry[] = []) => {
            if (!feedsState.some((f) => f.id === id)) return false;
            feedsState = feedsState.map((f) => (f.id === id ? { ...f, ...patch } : f));
            entriesState = [...entriesState, ...entries];
            return true;
          },
        ),
        addFeedWithEntries: vi.fn(async (feed: Feed, entries: readonly Entry[]) => {
          if (feedsState.some((f) => f.id === feed.id)) {
            return "duplicate" as const;
          }
          feedsState = [...feedsState, feed];
          entriesState = [...entriesState, ...entries];
          return "created" as const;
        }),
        deleteFeed: vi.fn(async (id: string) => {
          feedsState = feedsState.filter((f) => f.id !== id);
          entriesState = entriesState.filter((e) => e.feedId !== id);
        }),
        getEntry: vi.fn(async (id: string) => entriesState.find((e) => e.id === id)),
        getEntryByFeedAndGuid: vi.fn(),
        putEntry: vi.fn(async (entry: Entry) => {
          entriesState = entriesState.map((e) => (e.id === entry.id ? entry : e));
        }),
        pruneEntry: vi.fn(),
        listEntriesByFeed: vi.fn(async (feedId: string) =>
          entriesState.filter((e) => e.feedId === feedId),
        ),
        listEntriesByFeedPublished: vi.fn(async (feedId: string) =>
          entriesState
            .filter((e) => e.feedId === feedId)
            .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
        ),
        listEntriesByPublished: vi.fn(),
        listUnreadEntries: vi.fn(),
        countUnreadByFeed: vi.fn(async () => unreadCounts(entriesState)),
        listStarredEntries: vi.fn(),
        getConfigValue: vi.fn(),
        putConfigValue: vi.fn(),
      } as unknown as LocalStorePort;
    }

    it("adding a feed selects it and shows its entries, without a page reload", async () => {
      stubMatchMedia(true);
      const localStore = makeStatefulLocalStore();
      const newFeedUrl = "https://example.com/new-feed.xml";
      const feedSourceStub: FeedSourcePort = {
        fetchFeed: vi.fn().mockResolvedValue({
          status: "updated",
          body: "<rss/>",
          contentType: "application/rss+xml",
          etag: null,
          lastModified: null,
        }),
      };
      const feedParserStub: FeedParserPort = {
        parse: vi.fn().mockReturnValue({
          status: "parsed",
          feed: {
            title: "New Feed",
            siteUrl: null,
            entries: [
              createEntry({
                id: `${newFeedUrl}:1`,
                feedId: newFeedUrl,
                contentHash: "hash-1",
                title: "First post",
                link: "https://example.com/first-post",
                publishedAt: "2026-08-19T09:00:00.000Z",
                fetchedAt: "2026-08-19T09:00:00.000Z",
              }),
            ],
          },
        }),
      };

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource: feedSourceStub,
            feedParser: feedParserStub,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      await screen.findByText(/no feeds yet/i);
      fireEvent.input(screen.getByRole("textbox", { name: /feed url/i }), {
        target: { value: newFeedUrl },
      });
      fireEvent.click(screen.getByRole("button", { name: /^add feed$/i }));

      expect(await screen.findByText(/added.*new feed/i)).toBeInTheDocument();
      // Anchored exactly to the sidebar's own accessible-name format
      // (`"${title}, ${count} unread"`) -- a looser `/new feed.*unread/i`
      // also matches the entry row's accessible name ("First post, New
      // Feed, published ..., unread"), which is ambiguous once the entry
      // itself renders.
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /^new feed, \d+ unread$/i })).toHaveAttribute(
          "aria-current",
          "true",
        ),
      );
      expect(await screen.findByRole("button", { name: /^first post/i })).toBeInTheDocument();
    });

    it("refreshing reloads the selected feed's entries and the sidebar's unread count", async () => {
      stubMatchMedia(true);
      const localStore = makeStatefulLocalStore();
      const feed = toDomainFeed({ id: "feed-1", title: "Hacker News", folder: null });
      await localStore.putFeed(feed);
      const feedSourceStub: FeedSourcePort = {
        fetchFeed: vi.fn().mockResolvedValue({
          status: "updated",
          body: "<rss/>",
          contentType: "application/rss+xml",
          etag: null,
          lastModified: null,
        }),
      };
      const feedParserStub: FeedParserPort = {
        parse: vi.fn().mockReturnValue({
          status: "parsed",
          feed: {
            title: "Hacker News",
            siteUrl: null,
            entries: [
              createEntry({
                id: "feed-1:1",
                feedId: "feed-1",
                contentHash: "hash-1",
                title: "Freshly refreshed post",
                link: "https://example.com/refreshed",
                publishedAt: "2026-08-19T09:00:00.000Z",
                fetchedAt: "2026-08-19T09:00:00.000Z",
              }),
            ],
          },
        }),
      };

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource: feedSourceStub,
            feedParser: feedParserStub,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      await screen.findByRole("button", { name: /hacker news.*unread/i });
      fireEvent.click(screen.getByRole("button", { name: /^refresh$/i }));

      expect(
        await screen.findByRole("button", { name: /^freshly refreshed post/i }),
      ).toBeInTheDocument();
    });

    it("removing the selected feed clears the selection and its entry list", async () => {
      stubMatchMedia(true);
      const localStore = makeStatefulLocalStore();
      const feed = toDomainFeed({ id: "feed-1", title: "Hacker News", folder: null });
      await localStore.putFeed(feed);
      const feedSourceStub: FeedSourcePort = { fetchFeed: vi.fn() };
      const feedParserStub: FeedParserPort = { parse: vi.fn() };

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource: feedSourceStub,
            feedParser: feedParserStub,
            opmlCodec: feedsmithOpmlCodec,
            articleSource: articleSourceStub,
          }}
        >
          <SettingsProvider>
            <SanitizerContext.Provider value={identitySanitize}>
              <App />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>,
      );

      await screen.findByRole("button", { name: /hacker news.*unread/i });
      // Wait for the feed to genuinely be the SELECTED feed (its entry list
      // has settled) before removing it -- otherwise this assertion could
      // pass by coincidence, catching App's default-selection effect still
      // mid-flight rather than proving removal actually cleared it.
      await screen.findByText(/this feed has no entries yet/i);

      fireEvent.click(screen.getByRole("button", { name: /^remove hacker news$/i }));
      fireEvent.click(screen.getByRole("button", { name: /^confirm removal$/i }));

      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /hacker news/i })).not.toBeInTheDocument(),
      );
      expect(await screen.findByText(/add a feed to see its entries/i)).toBeInTheDocument();
    });
  });
});

/**
 * Page memory. Moving to another feed and back, or to another entry and
 * back, returns to the page you left rather than to page 1.
 *
 * Scope, asserted deliberately: memory is keyed to the exact list/document it
 * was taken from. When the underlying entries change (a refresh, a prune) the
 * remembered list position is DROPPED, because a page number only means
 * something against the list it was measured on. Nothing is persisted across
 * a reload for the same reason.
 */
describe("App — remembered pagination position", () => {
  async function flush() {
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  function paginatedStore(all: AppEntry[]) {
    const store = makeLocalStore(feeds.map(toDomainFeed), all.map(toDomainEntry));
    store.getConfigValue = vi.fn(async <T,>(key: string): Promise<T | undefined> => {
      if (key === "visual") return { navMode: "paginated" } as T;
      return undefined;
    }) as LocalStorePort["getConfigValue"];
    return store;
  }

  function entriesFor(feedId: string, count: number, prefix: string): AppEntry[] {
    return Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${i + 1}`,
      feedId,
      title: `${prefix} ${i + 1}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      read: 0 as const,
      starred: 0 as const,
      link: `https://example.com/${prefix}/${i + 1}`,
      summary: null,
      content: null,
    }));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns to the page you left when you switch feeds and come back", async () => {
    stubMatchMedia(true);
    const all = [...entriesFor("feed-1", 25, "Alpha"), ...entriesFor("feed-2", 25, "Beta")];
    renderApp({ feeds, entries: all }, paginatedStore(all));

    // Feed 1 -> page 2.
    fireEvent.click(screen.getByRole("button", { name: /^Hacker News,/i }));
    await screen.findByText("Page 1 of 2");
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();

    // Away to feed 2: its own position starts at page 1.
    fireEvent.click(screen.getByRole("button", { name: /^Ars Technica,/i }));
    await flush();
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();

    // Back to feed 1: page 2 again, not page 1.
    fireEvent.click(screen.getByRole("button", { name: /^Hacker News,/i }));
    await flush();
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Alpha 21,/i })).toBeInTheDocument();
  });

  it("returns to the content page you left when you reopen the same entry", async () => {
    stubMatchMedia(true);
    const long: AppEntry = {
      id: "entry-long",
      feedId: "feed-1",
      title: "A long article",
      publishedAt: "2026-08-18T09:00:00.000Z",
      read: 0,
      starred: 0,
      link: "https://example.com/long",
      summary: null,
      content: Array.from({ length: 14 }, (_, i) => `<p>P${i + 1}</p>`).join(""),
    };
    const other: AppEntry = {
      ...long,
      id: "entry-other",
      title: "Another article",
      link: "https://example.com/other",
      content: "<p>Only one</p>",
    };
    const all = [long, other];
    renderApp({ feeds, entries: all }, paginatedStore(all));

    fireEvent.click(screen.getByRole("button", { name: /^a long article/i }));
    await screen.findByText(/page 1 of \d+/i);
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(await screen.findByText(/page 2 of \d+/i)).toBeInTheDocument();

    // Open a different entry, then come back to the first one.
    fireEvent.click(screen.getByRole("button", { name: /^another article/i }));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /^a long article/i }));
    await flush();

    expect(screen.getByText(/page 2 of \d+/i)).toBeInTheDocument();
  });

  it("drops the remembered list page when the underlying entries change", async () => {
    stubMatchMedia(true);
    const all = entriesFor("feed-1", 25, "Alpha");
    const first = renderApp({ feeds, entries: all }, paginatedStore(all));

    fireEvent.click(screen.getByRole("button", { name: /^Hacker News,/i }));
    await screen.findByText("Page 1 of 2");
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
    first.unmount();

    const fewer = entriesFor("feed-1", 5, "Alpha");
    renderApp({ feeds, entries: fewer }, paginatedStore(fewer));
    await flush();

    // One page only: the footer is hidden entirely, which is also proof the
    // stale "page 2" was not restored.
    expect(screen.queryByText(/page \d+ of \d+/i)).not.toBeInTheDocument();
  });
});

/**
 * Structural guard for the defect class grid.css's file comment describes:
 * a direct child of `.app-shell` with NO grid placement falls into the
 * implicit grid and lands somewhere nobody chose.
 *
 * `grid.test.ts` guards the CSS side (every known non-pane class has a
 * full-width area). It cannot guard THIS side, because it reads CSS text and
 * has no idea what `App` actually renders. This test renders the real shell
 * and checks the DOM: every direct child must carry a class the layout
 * actually places.
 *
 * It was written after `EntryList`'s pagination nav — a sibling of the `<ul>`
 * inside a Fragment, and therefore a direct child of `.app-shell` — turned out
 * to have no `grid-area` at all.
 */
describe("App — every direct child of the shell has a placement", () => {
  const PLACED_CLASSES = [
    "app-shell__toggle-error",
    "app-shell__actions",
    "app-shell__settings",
    "app-shell__search",
    "app-shell__feed-note",
    "feed-sidebar",
    "feed-sidebar-pane",
    "entry-list-pane",
    "reading-pane",
  ];

  it("places every direct child of .app-shell", async () => {
    stubMatchMedia(true);
    const { container } = renderApp({ feeds, entries });

    const shell = container.querySelector(".app-shell");
    expect(shell).not.toBeNull();

    const unplaced = [...(shell as HTMLElement).children]
      .map((child) => child.className)
      .filter(
        (className) => !PLACED_CLASSES.some((known) => className.split(/\s+/).includes(known)),
      );

    expect(unplaced).toEqual([]);
  });
  it("places the pagination nav too, which is a sibling of the list", async () => {
    stubMatchMedia(true);
    const many = Array.from({ length: 25 }, (_, i) => ({
      id: `e-${i + 1}`,
      feedId: "feed-1",
      title: `Article ${i + 1}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      read: 0 as const,
      starred: 0 as const,
      link: `https://example.com/${i + 1}`,
      summary: null,
      content: null,
    }));
    const store = makeLocalStore(feeds.map(toDomainFeed), many.map(toDomainEntry));
    store.getConfigValue = vi.fn(async <T,>(key: string): Promise<T | undefined> =>
      key === "visual" ? ({ navMode: "paginated" } as T) : undefined,
    ) as LocalStorePort["getConfigValue"];

    const { container } = renderApp({ feeds, entries: many }, store);
    // The footer only exists once the paginated mode has loaded.
    await screen.findByText(/page 1 of/i);

    const shell = container.querySelector(".app-shell") as HTMLElement;
    const unplaced = [...shell.children]
      .map((child) => child.className)
      .filter(
        (className) => !PLACED_CLASSES.some((known) => className.split(/\s+/).includes(known)),
      );

    expect(unplaced).toEqual([]);
  });
});

/**
 * The search box searches the WHOLE library, so its results routinely point
 * at a feed other than the one on screen. Opening one is therefore a
 * multi-step move -- select the feed, wait for its entries, select the entry,
 * and page the list to where that entry actually is -- and every step of it
 * lives in `App`. A result that selects an article the list is not showing is
 * a half-finished navigation, which is exactly what "take me to where you
 * found it" is asking not to happen.
 */
describe("App — opening a search result", () => {
  function searchableStore(navMode: "auto" | "paginated", allEntries: AppEntry[]) {
    const store = makeLocalStore(feeds.map(toDomainFeed), allEntries.map(toDomainEntry));
    store.listEntriesByPublished = vi.fn(async () =>
      allEntries.map(toDomainEntry).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    ) as LocalStorePort["listEntriesByPublished"];
    store.getConfigValue = vi.fn(async <T,>(key: string): Promise<T | undefined> => {
      if (key === "visual") return { navMode } as T;
      return undefined;
    }) as LocalStorePort["getConfigValue"];
    return store;
  }

  function typeSearch(text: string) {
    fireEvent.input(screen.getByRole("searchbox"), { target: { value: text } });
  }

  it("opens an article that lives in a feed other than the one being read", async () => {
    stubMatchMedia(true);
    renderApp({}, searchableStore("auto", entries));
    await openFirstFeed();
    // Feed 1 is the one being read; the match is in feed 2.
    await screen.findByRole("button", { name: /^indexeddb in practice,/i });

    typeSearch("service worker");
    fireEvent.click(
      await screen.findByRole("button", {
        name: /^service worker gotchas, in ars technica/i,
      }),
    );

    // The reading pane is on the found article...
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Service worker gotchas" })).toBeInTheDocument(),
    );
    // ...and the list beside it is that article's feed, not the old one.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^indexeddb in practice,/i }),
      ).not.toBeInTheDocument(),
    );
  });

  it("selects the feed, and no article, for a feed result", async () => {
    stubMatchMedia(true);
    renderApp({}, searchableStore("auto", entries));
    await openFirstFeed();
    await screen.findByRole("button", { name: /^indexeddb in practice,/i });

    typeSearch("ars technica");
    fireEvent.click(await screen.findByRole("button", { name: "Feed: Ars Technica" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^service worker gotchas,/i })).toBeInTheDocument(),
    );
    // Nothing was opened: picking a feed is "show me this feed", not "open
    // something in it".
    expect(screen.getByText(/select an entry/i)).toBeInTheDocument();
  });

  it("pages the list to where the found article actually is", async () => {
    // The defect this guards: selecting the fortieth match leaves the list on
    // page one, so the reader ends up with a reading pane showing an article
    // that is nowhere in the list beside it.
    stubMatchMedia(true);
    const buried: AppEntry[] = Array.from({ length: 25 }, (_, i) => ({
      id: `entry-${i + 1}`,
      feedId: "feed-2",
      // i=0 is the OLDEST, so newest-first ordering puts it last: page 2.
      title: i === 0 ? "Deep buried needle" : `Article ${i + 1}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      read: 0 as const,
      starred: 0 as const,
      link: `https://example.com/${i + 1}`,
      summary: null,
      content: null,
    }));

    renderApp({}, searchableStore("paginated", buried));
    await screen.findByRole("searchbox");

    typeSearch("buried needle");
    fireEvent.click(
      await screen.findByRole("button", { name: /^deep buried needle, in ars technica/i }),
    );

    await waitFor(() => expect(screen.getByText("Page 2 of 2")).toBeInTheDocument());
    // And it is really on screen, not merely on a page number that says so.
    expect(
      screen.getByRole("button", { name: /^deep buried needle, .*unread/i }),
    ).toBeInTheDocument();
  });

  it("pages the list even when the result is opened right after the feeds arrive", async () => {
    // The effects of a render run a moment after it. One left over from before
    // the click used to see the old feed and throw the jump away.
    stubMatchMedia(true);
    const buried: AppEntry[] = Array.from({ length: 25 }, (_, i) => ({
      ...entries[0],
      id: `entry-${i + 1}`,
      feedId: "feed-2",
      title: i === 0 ? "Deep buried needle" : `Article ${i + 1}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    }));
    const store = searchableStore("paginated", buried);
    renderApp({}, store);
    await screen.findByRole("searchbox");
    typeSearch("buried needle");
    const name = /^deep buried needle, in ars technica/i;
    await screen.findByRole("button", { name });

    // Click between a render and its effects, whichever render that is.
    const observer = new MutationObserver(() => {
      observer.disconnect();
      screen.getByRole("button", { name }).click();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    screen.getByRole("button", { name: /^hacker news/i }).click();

    await waitFor(() => expect(screen.getByText("Page 2 of 2")).toBeInTheDocument());
  });
});

/** Behavior of the store-driven shell that only shows up across reloads. */
describe("App — views, reloads and placement of the non-list states", () => {
  /** A store whose reads reflect its writes, over the shared fixtures. */
  function liveStore(initial: AppEntry[] = entries, navMode?: "paginated") {
    let state = initial.map(toDomainEntry);
    const store = makeLocalStore(feeds.map(toDomainFeed), []);
    const newestFirst = (items: Entry[]) =>
      [...items].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    Object.assign(store, {
      getEntry: vi.fn(async (id: string) => state.find((entry) => entry.id === id)),
      putEntry: vi.fn(async (next: Entry) => {
        state = state.map((entry) => (entry.id === next.id ? next : entry));
      }),
      listEntriesByFeed: vi.fn(async (id: string) => state.filter((e) => e.feedId === id)),
      listEntriesByFeedPublished: vi.fn(async (id: string) =>
        newestFirst(state.filter((entry) => entry.feedId === id)),
      ),
      listUnreadEntries: vi.fn(async () => newestFirst(state.filter((e) => e.read === 0))),
      listStarredEntries: vi.fn(async () => newestFirst(state.filter((e) => e.starred === 1))),
      countUnreadByFeed: vi.fn(async () => unreadCounts(state)),
      getConfigValue: vi.fn(async (key: string) =>
        key === "visual" && navMode ? { navMode } : undefined,
      ),
    });
    return store;
  }

  function manyEntries(count: number): AppEntry[] {
    return Array.from({ length: count }, (_, i) => ({
      ...entries[0],
      id: `e-${i + 1}`,
      title: `Article ${i + 1}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, count - i)).toISOString(),
    }));
  }

  it("lists unread articles from every feed, and keeps the open one when it becomes read", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore());
    fireEvent.click(await screen.findByRole("button", { name: /^all unread, 2 articles$/i }));

    fireEvent.click(await screen.findByRole("button", { name: /^service worker gotchas/i }));
    expect(screen.getByRole("button", { name: /^indexeddb in practice/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /mark all read/i }));

    await screen.findByRole("button", { name: /^all unread, 0 articles$/i });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^indexeddb in practice/i }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("heading", { name: "Service worker gotchas" })).toBeInTheDocument();
  });

  it("lists starred articles only", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore());

    fireEvent.click(await screen.findByRole("button", { name: /^starred$/i }));

    await waitFor(() =>
      expect(document.querySelector(".entry-list-header__title")).toHaveTextContent("Starred"),
    );
    expect(await screen.findByRole("button", { name: /^indexeddb in practice/i })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^service worker/i })).not.toBeInTheDocument();
  });

  it("marks every article of the feed read, not only the visible page", async () => {
    stubMatchMedia(true);
    const store = liveStore(manyEntries(25), "paginated");
    renderApp({}, store);
    await screen.findByText(/page 1 of 2/i);

    fireEvent.click(screen.getByRole("button", { name: /mark all read/i }));

    await screen.findByRole("button", { name: /^all unread, 0 articles$/i });
    expect(store.putEntry).toHaveBeenCalledTimes(25);
  });

  it("stays on the current page when an article on it is opened and marked read", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore(manyEntries(25), "paginated"));
    await screen.findByText(/page 1 of 2/i);
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));

    fireEvent.click(await screen.findByRole("button", { name: /^article 25,/i }));

    await screen.findByRole("button", { name: /^all unread, 24 articles$/i });
    expect(screen.getByText(/page 2 of 2/i)).toBeInTheDocument();
  });

  it("keeps the same list element, and so its scroll, while a refresh reloads it", async () => {
    stubMatchMedia(true);
    const store = liveStore();
    renderApp({}, store);
    await openFirstFeed();
    await screen.findByRole("button", { name: /^indexeddb in practice/i });
    const list = screen.getByRole("list", { name: "Entries" });
    const loads = vi.mocked(store.listEntriesByFeedPublished).mock.calls.length;
    vi.mocked(feedSource.fetchFeed).mockResolvedValue({ status: "not-modified" });

    fireEvent.click(screen.getByRole("button", { name: /^refresh/i }));

    await waitFor(() =>
      expect(vi.mocked(store.listEntriesByFeedPublished).mock.calls.length).toBeGreaterThan(loads),
    );
    await act(async () => {});
    expect(screen.getByRole("list", { name: "Entries" })).toBe(list);
  });

  it("places the loading, empty and error states in the list's own area", async () => {
    stubMatchMedia(true);
    const store = liveStore([]);
    const { container, unmount } = renderApp({}, store);
    expect(
      container.querySelector(".app-shell > .entry-list-pane .entry-list--loading"),
    ).not.toBeNull();
    await screen.findByText(/all caught up/i);
    expect(
      container.querySelector(".app-shell > .entry-list-pane .entry-list--empty"),
    ).not.toBeNull();
    unmount();

    vi.mocked(store.listUnreadEntries).mockRejectedValue(new Error("disk"));
    const failed = renderApp({}, store);
    expect(await screen.findByText(/could not load these entries.*disk/i)).toBeInTheDocument();
    expect(
      failed.container.querySelector(".app-shell > .entry-list-pane .entry-list--error"),
    ).not.toBeNull();
  });

  it("starts each article at its top", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore(manyEntries(2)));
    fireEvent.click(await screen.findByRole("button", { name: /^article 1,/i }));
    const pane = screen.getByRole("region", { name: "Reading pane" });
    pane.scrollTop = 300;

    fireEvent.click(screen.getByRole("button", { name: /^article 2,/i }));

    await waitFor(() => expect(pane.scrollTop).toBe(0));
  });

  it("says so when the settings could not be saved", async () => {
    stubMatchMedia(true);
    const store = liveStore();
    store.putConfigValue = vi.fn().mockRejectedValue(new Error("quota"));
    renderApp({}, store);
    fireEvent.click(await screen.findByRole("button", { name: /^settings$/i }));

    fireEvent.click(screen.getByRole("radio", { name: /^dark$/i }));

    expect(await screen.findByText(/settings could not be saved.*quota/i)).toBeInTheDocument();
  });

  it("closes the settings on Escape and on a press outside, not inside", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore());
    const toggle = await screen.findByRole("button", { name: /^settings$/i });
    const panel = document.getElementById("app-settings-panel") as HTMLElement;

    fireEvent.click(toggle);
    fireEvent.pointerDown(panel);
    expect(panel).not.toHaveAttribute("hidden");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(panel).toHaveAttribute("hidden");
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);
    fireEvent.pointerDown(document.body);
    expect(panel).toHaveAttribute("hidden");
  });

  function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body) {
    fireEvent.keyDown(target, { key, ...init });
  }
  const openTitle = () => document.querySelector(".reading-pane__title")?.textContent;

  it("moves with j and k, and stops at both ends", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore(manyEntries(2)));
    await screen.findByRole("button", { name: /^article 1,/i });

    press("j");
    await waitFor(() => expect(openTitle()).toBe("Article 1"));
    press("J");
    await waitFor(() => expect(openTitle()).toBe("Article 2"));
    press("j");
    press("k");
    await waitFor(() => expect(openTitle()).toBe("Article 1"));
    press("k");
    expect(openTitle()).toBe("Article 1");
  });

  it("turns the list page when j goes past its end", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore(manyEntries(25), "paginated"));
    await screen.findByText(/page 1 of 2/i);
    fireEvent.click(screen.getByRole("button", { name: /^article 20,/i }));

    press("j");

    expect(await screen.findByText(/page 2 of 2/i)).toBeInTheDocument();
    expect(openTitle()).toBe("Article 21");
  });

  it("stars with s and toggles read with m", async () => {
    stubMatchMedia(true);
    const store = liveStore([{ ...entries[0], starred: 0 }]);
    renderApp({}, store);
    await screen.findByRole("button", { name: /^indexeddb in practice/i });
    press("j");
    await screen.findByRole("button", { name: /^mark as unread$/i });

    press("s");
    await waitFor(async () => expect((await store.getEntry("entry-1"))?.starred).toBe(1));
    press("m");
    await waitFor(async () => expect((await store.getEntry("entry-1"))?.read).toBe(0));
  });

  it("leaves the keys alone while typing, with a modifier, or when turned off", async () => {
    stubMatchMedia(true);
    renderApp({}, liveStore());
    await screen.findByRole("button", { name: /^indexeddb in practice/i });

    press("j", {}, screen.getByRole("searchbox"));
    press("j", { ctrlKey: true });
    press("j", { repeat: true });
    fireEvent.click(screen.getByRole("button", { name: /^settings$/i }));
    press("j");
    fireEvent.click(
      within(screen.getByRole("group", { name: /keyboard shortcuts/i })).getByRole("radio", {
        name: /^off$/i,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /close settings/i }));
    press("j");

    expect(openTitle()).toBeUndefined();
  });

  it("does not change an article that is no longer on screen on a narrow viewport", async () => {
    stubMatchMedia(false);
    const store = liveStore([{ ...entries[0], starred: 0, read: 1 }]);
    renderApp({}, store);
    await openFirstFeed();
    fireEvent.click(await screen.findByRole("button", { name: /^indexeddb in practice/i }));
    fireEvent.click(screen.getByRole("button", { name: /back/i }));

    press("s");
    press("m");

    await act(async () => {});
    expect(store.putEntry).not.toHaveBeenCalled();
  });
});

describe("App — Explore", () => {
  const RSS = `<rss version="2.0"><channel><title>Real title</title><link>https://x.example</link>
    <item><title>Hello</title><link>https://x.example/1</link><guid>1</guid></item></channel></rss>`;

  /** The real store and parser: only the network is replaced. */
  async function renderExplore(result: FeedFetchResult, exploreTopic?: string) {
    const db = await openReaderSSDatabase();
    const localStore = createIdbLocalStore(db);
    for (const feed of await localStore.listFeeds()) await localStore.deleteFeed(feed.id);
    const fetchFeed = vi.fn(async () => result);
    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource: { fetchFeed },
          feedParser: realFeedParser,
          opmlCodec: feedsmithOpmlCodec,
          articleSource: articleSourceStub,
        }}
      >
        <SettingsProvider>
          <SanitizerContext.Provider value={identitySanitize}>
            <App exploreTopic={exploreTopic} />
          </SanitizerContext.Provider>
        </SettingsProvider>
      </ServicesProvider>,
    );
    return { localStore, fetchFeed, close: () => db.close() };
  }
  const ok: FeedFetchResult = {
    status: "updated",
    body: RSS,
    contentType: "application/rss+xml",
    etag: null,
    lastModified: null,
  };

  it("welcomes an empty library, and one click adds a feed to the topic's collection", async () => {
    stubMatchMedia(true);
    const { localStore, close } = await renderExplore(ok);
    fireEvent.change(await screen.findByRole("combobox", { name: "Topic" }), {
      target: { value: "Space" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Subscribe: NASA" }));

    expect(await screen.findByRole("button", { name: "Added: NASA" })).toBeInTheDocument();
    expect(await localStore.listFeeds()).toMatchObject([{ title: "NASA", folder: "Space" }]);
    // Still open, to keep choosing, with the new feed already behind it.
    expect(await screen.findByRole("button", { name: /^hello/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /explore feeds/i })).toBeInTheDocument();
    close();
  });

  it("says why a feed could not be added, and lets it be tried again", async () => {
    stubMatchMedia(true);
    const { fetchFeed, close } = await renderExplore(
      { status: "error", code: "UPSTREAM_ERROR", message: "It is down." },
      "Space",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subscribe: NASA" }));
    expect(await screen.findByText(/could not be added. it is down/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Subscribe: NASA" }));
    await waitFor(() => expect(fetchFeed).toHaveBeenCalledTimes(2));
    close();
  });

  it("stays closed for a library with feeds, and swaps with the settings", async () => {
    stubMatchMedia(true);
    renderApp();
    await screen.findByRole("button", { name: /^indexeddb in practice/i });
    expect(screen.queryByRole("region", { name: /explore feeds/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Explore" }));
    expect(screen.getByRole("region", { name: /explore feeds/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.queryByRole("region", { name: /explore feeds/i })).not.toBeInTheDocument();
  });

  it("keeps its topic and its errors while closed", async () => {
    stubMatchMedia(true);
    const { close } = await renderExplore(
      { status: "error", code: "UPSTREAM_ERROR", message: "It is down." },
      "Space",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Subscribe: NASA" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Explore" }));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Explore" }));

    expect(await screen.findByText(/it is down/i)).toBeVisible();
    close();
  });

  it("notices a feed that another tab already added", async () => {
    stubMatchMedia(true);
    const { localStore, close } = await renderExplore(ok, "Space");
    await screen.findByRole("button", { name: "Subscribe: NASA" });
    const url = "https://www.nasa.gov/rss/dyn/breaking_news.rss";
    await localStore.putFeed(
      createFeed({ id: url, url, normalizedUrl: url, title: "NASA", addedAt: clock.now() }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Subscribe: NASA" }));

    expect(await screen.findByRole("button", { name: "Added: NASA" })).toBeInTheDocument();
    close();
  });

  it("searches every topic, and files what it finds under its own", async () => {
    stubMatchMedia(true);
    const { localStore, close } = await renderExplore(ok, "Food");
    const search = await screen.findByRole("searchbox", { name: /search all topics/i });
    fireEvent.input(search, { target: { value: "nasa breaking" } });
    expect(screen.getByText(/no feeds match/i)).toBeInTheDocument();
    fireEvent.input(search, { target: { value: "space nasa.gov" } });
    expect(screen.queryByRole("button", { name: "Subscribe: Eater" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe: NASA" }));

    expect(await screen.findByRole("button", { name: "Added: NASA" })).toBeInTheDocument();
    expect(await localStore.listFeeds()).toMatchObject([{ title: "NASA", folder: "Space" }]);
    // Picking a topic leaves the search.
    fireEvent.change(screen.getByRole("combobox", { name: "Topic" }), {
      target: { value: "Food" },
    });
    expect(search).toHaveValue("");
    expect(screen.getByRole("button", { name: "Subscribe: Eater" })).toBeInTheDocument();
    close();
  });
});

describe("App — finding your way", () => {
  async function renderLibrary(count: number, articleSource = articleSourceStub) {
    const db = await openReaderSSDatabase();
    const localStore = createIdbLocalStore(db);
    for (const feed of await localStore.listFeeds()) await localStore.deleteFeed(feed.id);
    for (let i = 1; i <= count; i += 1) {
      const url = `https://site${i}.example/feed`;
      const parsed = realFeedParser.parse({
        body: `<rss version="2.0"><channel><title>Site ${i}</title><item><title>Post ${i}</title><link>${url}/1</link><guid>${i}</guid></item></channel></rss>`,
        feedId: url,
        fetchedAt: clock.now(),
      });
      if (parsed.status === "error") throw new Error(parsed.message);
      await localStore.addFeedWithEntries(
        createFeed({ id: url, url, normalizedUrl: url, title: `Site ${i}`, addedAt: clock.now() }),
        parsed.feed.entries,
      );
    }
    const { container } = render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource: { fetchFeed: vi.fn() },
          feedParser: realFeedParser,
          opmlCodec: feedsmithOpmlCodec,
          articleSource,
        }}
      >
        <SettingsProvider>
          <SanitizerContext.Provider value={identitySanitize}>
            <App />
          </SanitizerContext.Provider>
        </SettingsProvider>
      </ServicesProvider>,
    );
    return { container, localStore, close: () => db.close() };
  }

  describe("an article whose feed only gives a summary", () => {
    const FULL = `<p>${"The whole story. ".repeat(60)}</p>`;
    const pane = () => within(screen.getByRole("region", { name: "Reading pane" }));

    it("is completed from its site, kept, and can go back to the feed's version", async () => {
      stubMatchMedia(true);
      const fetchArticle = vi.fn(async () => FULL);
      const { localStore, close } = await renderLibrary(2, { fetchArticle });
      fireEvent.click(await screen.findByRole("button", { name: /^post 1,/i }));
      expect(pane().getByRole("status")).toHaveTextContent(/getting the full article/i);

      expect(await pane().findByText(/the whole story/i)).toBeInTheDocument();
      expect(pane().getByRole("status")).toHaveTextContent(
        "Article text taken from site1.example.",
      );
      expect(pane().getByRole("link", { name: /original article/i })).toBeInTheDocument();
      expect(fetchArticle).toHaveBeenCalledExactlyOnceWith("https://site1.example/feed/1");
      // Opening it also marked it read: neither write undid the other.
      await waitFor(async () => {
        const [entry] = await localStore.listEntriesByFeed("https://site1.example/feed");
        expect(entry).toMatchObject({ articleHtml: FULL, read: 1 });
      });

      fireEvent.click(pane().getByRole("button", { name: "Show the feed's version" }));
      expect(pane().queryByText(/the whole story/i)).not.toBeInTheDocument();
      fireEvent.click(pane().getByRole("button", { name: "Show the full article" }));
      expect(pane().getByText(/the whole story/i)).toBeInTheDocument();
      expect(fetchArticle).toHaveBeenCalledTimes(1);
      close();
    });

    it("says so when the site does not give it", async () => {
      stubMatchMedia(true);
      const { close } = await renderLibrary(2);
      fireEvent.click(await screen.findByRole("button", { name: /^post 2,/i }));
      expect(
        await pane().findByText(/could not be loaded from site2\.example/i),
      ).toBeInTheDocument();
      close();
    });

    it("is asked for once, however often it is opened", async () => {
      stubMatchMedia(true);
      let answer: (html: string) => void = () => {};
      const fetchArticle = vi.fn(() => new Promise<string>((resolve) => (answer = resolve)));
      const { close } = await renderLibrary(2, { fetchArticle });
      const open = async (name: RegExp) =>
        fireEvent.click(await screen.findByRole("button", { name }));
      const wait = () => new Promise((resolve) => setTimeout(resolve, 400));

      // Back while it is still on its way.
      await open(/^post 1,/i);
      await waitFor(() => expect(fetchArticle).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByRole("button", { name: /^site 1,/i }));
      await open(/^post 1,/i);
      await wait();
      expect(fetchArticle).toHaveBeenCalledTimes(1);

      // Its page says no more than the feed.
      answer("<p>Short.</p>");
      await waitFor(() => expect(pane().queryByRole("status")).not.toBeInTheDocument());
      fireEvent.click(screen.getByRole("button", { name: /^site 2,/i }));
      fireEvent.click(screen.getByRole("button", { name: /^site 1,/i }));
      await open(/^post 1,/i);
      await wait();
      expect(pane().queryByRole("status")).not.toBeInTheDocument();
      expect(fetchArticle).toHaveBeenCalledTimes(1);
      close();
    });

    it("is left alone when the setting is off", async () => {
      stubMatchMedia(true);
      const fetchArticle = vi.fn(async () => FULL);
      const { localStore, close } = await renderLibrary(2, { fetchArticle });
      const post = await screen.findByRole("button", { name: /^post 1,/i });
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      fireEvent.click(screen.getByRole("radio", { name: "Show only what the feed gives" }));
      fireEvent.click(post);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(fetchArticle).not.toHaveBeenCalled();
      expect(pane().queryByRole("status")).not.toBeInTheDocument();
      await localStore.putConfigValue("visual", undefined);
      close();
    });
  });

  it("opens on everything unread, naming each article's feed", async () => {
    stubMatchMedia(true);
    const { container, close } = await renderLibrary(2);
    expect(await screen.findByRole("button", { name: /^post 1,/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^post 2,/i })).toBeInTheDocument();
    expect(container.querySelectorAll(".entry-list-item__feed")).toHaveLength(2);

    // Inside one feed its name is already the list's heading.
    fireEvent.click(screen.getByRole("button", { name: /^site 1,/i }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^post 2,/i })).not.toBeInTheDocument(),
    );
    expect(container.querySelectorAll(".entry-list-item__feed")).toHaveLength(0);
    close();
  });

  it("folds the feeds away once one is picked on a narrow screen", async () => {
    stubMatchMedia(false);
    const { container, close } = await renderLibrary(2);
    const toggle = await screen.findByRole("button", { name: "Feeds" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(await screen.findByRole("button", { name: /^site 1,/i }));

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    expect(container.querySelector(".app-shell")).toHaveAttribute("data-feeds", "closed");
    fireEvent.click(toggle);
    expect(container.querySelector(".app-shell")).not.toHaveAttribute("data-feeds");
    close();
  });
});
