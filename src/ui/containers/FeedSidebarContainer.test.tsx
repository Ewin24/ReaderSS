import { articleSourceStub } from "../../test/doubles/articleSourceStub";
import { opmlCodecStub } from "../../test/doubles/opmlCodecStub";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import type { ClockPort } from "../../ports/ClockPort";
import type { FeedParserPort } from "../../ports/FeedParserPort";
import type { FeedSourcePort } from "../../ports/FeedSourcePort";
import type { LocalStorePort } from "../../ports/LocalStorePort";
import { createFeed, type Feed } from "../../domain/models/Feed";
import { ServicesProvider } from "../../app/providers/ServicesContext";
import { FeedSidebarContainer } from "./FeedSidebarContainer";

const clock: ClockPort = { now: () => "2026-08-19T10:00:00.000Z" };
const feedSource: FeedSourcePort = { fetchFeed: vi.fn() };
const feedParser: FeedParserPort = { parse: vi.fn() };

function makeFeed(overrides: Partial<Feed> = {}): Feed {
  return {
    ...createFeed({
      id: "feed-1",
      url: "https://example.com/feed",
      normalizedUrl: "https://example.com/feed",
      title: "Hacker News",
      addedAt: "2026-08-19T00:00:00.000Z",
    }),
    ...overrides,
  };
}

function makeLocalStore(overrides: Partial<LocalStorePort> = {}): LocalStorePort {
  return {
    getFeed: vi.fn(),
    listFeeds: vi.fn().mockResolvedValue([]),
    listFeedsByFolder: vi.fn(),
    putFeed: vi.fn(),
    mergeLibrary: vi.fn(),
    updateFeed: vi.fn().mockResolvedValue(true),
    deleteFeed: vi.fn(),
    getEntry: vi.fn(),
    getEntryByFeedAndGuid: vi.fn(),
    putEntry: vi.fn(),
    pruneEntry: vi.fn(),
    listEntriesByFeed: vi.fn().mockResolvedValue([]),
    listEntriesByFeedPublished: vi.fn(),
    listEntriesByPublished: vi.fn(),
    listUnreadEntries: vi.fn(),
    countUnreadByFeed: vi.fn().mockResolvedValue(new Map()),
    listStarredEntries: vi.fn(),
    getConfigValue: vi.fn(),
    putConfigValue: vi.fn(),
    ...overrides,
  } as unknown as LocalStorePort;
}

describe("FeedSidebarContainer", () => {
  it("loads feeds via listFeeds and their unread counts via one countUnreadByFeed read", async () => {
    const feed = makeFeed();
    const localStore = makeLocalStore({
      listFeeds: vi.fn().mockResolvedValue([feed]),
      countUnreadByFeed: vi.fn().mockResolvedValue(new Map([["feed-1", 2]])),
    });

    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} />
      </ServicesProvider>,
    );

    expect(
      await screen.findByRole("button", { name: /hacker news.*2 unread/i }),
    ).toBeInTheDocument();
  });

  it("re-fetches feeds and unread counts when refreshSignal changes", async () => {
    const listFeeds = vi
      .fn()
      .mockResolvedValueOnce([makeFeed({ id: "feed-1", title: "Hacker News" })])
      .mockResolvedValueOnce([
        makeFeed({ id: "feed-1", title: "Hacker News" }),
        makeFeed({
          id: "feed-2",
          url: "https://example.com/feed2",
          normalizedUrl: "https://example.com/feed2",
          title: "Ars Technica",
        }),
      ]);
    const localStore = makeLocalStore({ listFeeds });

    const { rerender } = render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 0]} />
      </ServicesProvider>,
    );

    // `.*unread` scopes these to the SELECT button specifically -- every row
    // now also renders a "Remove <title>" button, which
    // would otherwise ambiguously match the same substring.
    await screen.findByRole("button", { name: /hacker news.*unread/i });
    expect(listFeeds).toHaveBeenCalledTimes(1);

    rerender(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[1, 0]} />
      </ServicesProvider>,
    );

    await waitFor(() => expect(listFeeds).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("button", { name: /ars technica.*unread/i }),
    ).toBeInTheDocument();
  });

  it("re-fetches on a change to EITHER slot of the refreshSignal tuple, not just the first", async () => {
    // `refreshSignal` is `[feedListVersion, entryStateVersion]` -- this
    // container must react to either changing on its own, since either one
    // (a feed added/removed, or an entry's read/unread state changing) is a
    // valid reason to re-fetch. Previously this was one summed number, so a
    // change to either counter always changed the sum too; the tuple form
    // must preserve that same "either slot changing re-fetches" behavior
    // explicitly, without relying on arithmetic.
    const listFeeds = vi.fn().mockResolvedValue([makeFeed({ id: "feed-1", title: "Hacker News" })]);
    const localStore = makeLocalStore({ listFeeds });
    // A SINGLE stable `services` object, reused across every render call
    // below -- matching production, where `services` comes from a context
    // value built once by `buildServices()` and never recreated for the
    // lifetime of the app. Constructing a fresh `services` literal on each
    // `rerender` call (as JSX naturally invites) would itself change
    // `FeedSidebarContainer`'s `useServices()` reference every time and
    // mask the exact thing this test isolates: whether `refreshSignal`'s
    // VALUES, not `services`, drive the re-fetch decision.
    const services = {
      localStore,
      clock,
      feedSource,
      feedParser,
      opmlCodec: opmlCodecStub,
      articleSource: articleSourceStub,
    };

    const { rerender } = render(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 0]} />
      </ServicesProvider>,
    );

    await screen.findByRole("button", { name: /hacker news.*unread/i });
    expect(listFeeds).toHaveBeenCalledTimes(1);

    // Only the SECOND slot changes here (entryStateVersion) -- the first
    // slot (feedListVersion) stays at 0.
    rerender(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 1]} />
      </ServicesProvider>,
    );

    await waitFor(() => expect(listFeeds).toHaveBeenCalledTimes(2));

    // A re-render handing down a NEW array with the SAME values must NOT
    // trigger a further re-fetch -- proves the effect depends on the two
    // destructured numbers, not on `refreshSignal`'s own array identity
    // (which would differ on every render, causing a needless re-fetch on
    // every unrelated App.tsx re-render in production).
    rerender(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 1]} />
      </ServicesProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listFeeds).toHaveBeenCalledTimes(2);
  });

  it("shows a loading state before the store resolves, not an empty state", async () => {
    let resolveFeeds: (feeds: Feed[]) => void = () => {};
    const listFeeds = vi.fn(
      () =>
        new Promise<Feed[]>((resolve) => {
          resolveFeeds = resolve;
        }),
    );
    const localStore = makeLocalStore({ listFeeds });

    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} />
      </ServicesProvider>,
    );

    expect(screen.getByText(/loading/i)).toBeInTheDocument();
    expect(screen.queryByText(/no feeds yet/i)).not.toBeInTheDocument();

    resolveFeeds([]);
    await waitFor(() => expect(screen.getByText(/no feeds yet/i)).toBeInTheDocument());
  });

  it("surfaces a distinct load-error message when the store read fails, instead of a false empty state", async () => {
    const localStore = makeLocalStore({
      listFeeds: vi.fn().mockRejectedValue(new Error("IDB closed")),
    });
    const onLoadError = vi.fn();

    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer
          selectedFeedId={null}
          onSelectFeed={vi.fn()}
          onLoadError={onLoadError}
        />
      </ServicesProvider>,
    );

    await waitFor(() => expect(onLoadError).toHaveBeenCalledWith("IDB closed"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/no feeds yet/i)).not.toBeInTheDocument();
  });

  /**
   * `deleteFeed` (idbLocalStore, cascading entry deletion) was previously
   * unreachable from the UI. Removal is destructive and irreversible, and
   * must be confirmed before it happens, so
   * the remove control MUST require an explicit confirmation step before
   * `services.localStore.deleteFeed` is ever called.
   */
  describe("remove feed", () => {
    it("does not call deleteFeed on the first click -- it requires an explicit confirmation step", async () => {
      const feed = makeFeed();
      const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue([feed]) });
      const onFeedRemoved = vi.fn();

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: opmlCodecStub,
            articleSource: articleSourceStub,
          }}
        >
          <FeedSidebarContainer
            selectedFeedId={null}
            onSelectFeed={vi.fn()}
            onFeedRemoved={onFeedRemoved}
          />
        </ServicesProvider>,
      );

      fireEvent.click(await screen.findByRole("button", { name: /^remove hacker news$/i }));

      expect(localStore.deleteFeed).not.toHaveBeenCalled();
      expect(onFeedRemoved).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /^hacker news,/i })).toBeInTheDocument();
    });

    it("states plainly what removal deletes -- the feed and its saved entries, including starred ones", async () => {
      const feed = makeFeed();
      const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue([feed]) });

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: opmlCodecStub,
            articleSource: articleSourceStub,
          }}
        >
          <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} />
        </ServicesProvider>,
      );

      fireEvent.click(await screen.findByRole("button", { name: /^remove hacker news$/i }));

      expect(screen.getByText(/saved entries/i)).toBeInTheDocument();
      expect(screen.getByText(/including any starred/i)).toBeInTheDocument();
    });

    it("cancelling the confirmation never calls deleteFeed and leaves the feed in the list", async () => {
      const feed = makeFeed();
      const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue([feed]) });

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: opmlCodecStub,
            articleSource: articleSourceStub,
          }}
        >
          <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} />
        </ServicesProvider>,
      );

      fireEvent.click(await screen.findByRole("button", { name: /^remove hacker news$/i }));
      fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

      expect(localStore.deleteFeed).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /hacker news.*unread/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^remove hacker news$/i })).toBeInTheDocument();
    });

    it("confirming removal calls deleteFeed, drops the feed from the rendered list, and calls onFeedRemoved", async () => {
      const feed = makeFeed();
      const localStore = makeLocalStore({
        listFeeds: vi.fn().mockResolvedValue([feed]),
        deleteFeed: vi.fn().mockResolvedValue(undefined),
      });
      const onFeedRemoved = vi.fn();

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: opmlCodecStub,
            articleSource: articleSourceStub,
          }}
        >
          <FeedSidebarContainer
            selectedFeedId={null}
            onSelectFeed={vi.fn()}
            onFeedRemoved={onFeedRemoved}
          />
        </ServicesProvider>,
      );

      fireEvent.click(await screen.findByRole("button", { name: /^remove hacker news$/i }));
      fireEvent.click(screen.getByRole("button", { name: /^confirm removal$/i }));

      await waitFor(() => expect(localStore.deleteFeed).toHaveBeenCalledWith(feed.id));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /^hacker news,/i })).not.toBeInTheDocument(),
      );
      expect(onFeedRemoved).toHaveBeenCalledWith(feed.id);
    });

    it("surfaces a distinct message when deleteFeed fails, without removing the feed from the list", async () => {
      const feed = makeFeed();
      const localStore = makeLocalStore({
        listFeeds: vi.fn().mockResolvedValue([feed]),
        deleteFeed: vi.fn().mockRejectedValue(new Error("IndexedDB transaction aborted")),
      });

      render(
        <ServicesProvider
          services={{
            localStore,
            clock,
            feedSource,
            feedParser,
            opmlCodec: opmlCodecStub,
            articleSource: articleSourceStub,
          }}
        >
          <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} />
        </ServicesProvider>,
      );

      fireEvent.click(await screen.findByRole("button", { name: /^remove hacker news$/i }));
      fireEvent.click(screen.getByRole("button", { name: /^confirm removal$/i }));

      expect(await screen.findByText(/indexeddb transaction aborted/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /hacker news.*unread/i })).toBeInTheDocument();
    });
  });
});

describe("FeedSidebarContainer — moving a feed into a collection", () => {
  function setup(storeOverrides: Partial<LocalStorePort> = {}, onFeedMoved = vi.fn()) {
    const feed = makeFeed({ id: "feed-1", title: "Hacker News", folder: null });
    const localStore = makeLocalStore({
      listFeeds: vi.fn().mockResolvedValue([feed]),
      getFeed: vi.fn().mockResolvedValue(feed),
      putFeed: vi.fn().mockResolvedValue(undefined),
      ...storeOverrides,
    });

    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer
          selectedFeedId={null}
          onSelectFeed={vi.fn()}
          onFeedMoved={onFeedMoved}
        />
      </ServicesProvider>,
    );
    return { localStore, onFeedMoved };
  }

  async function fileIntoNewCollection(name: string) {
    fireEvent.click(
      await screen.findByRole("button", { name: "Move Hacker News to a collection" }),
    );
    fireEvent.change(screen.getByLabelText(/collection for hacker news/i), {
      target: { value: "__new__" },
    });
    fireEvent.input(screen.getByLabelText(/new collection name/i), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  }

  it("writes the collection through the real service and reports it up", async () => {
    const { localStore, onFeedMoved } = setup();

    await fileIntoNewCollection("Comics");

    await waitFor(() =>
      expect(localStore.putFeed).toHaveBeenCalledWith(
        expect.objectContaining({ id: "feed-1", folder: "Comics" }),
      ),
    );
    expect(onFeedMoved).toHaveBeenCalledWith("feed-1", "Comics");
  });

  it("re-groups the sidebar in place, without re-reading the whole list", async () => {
    const { localStore } = setup();

    await fileIntoNewCollection("Comics");

    // The heading appears because the feed now belongs to a collection.
    expect(await screen.findByRole("heading", { name: /comics/i })).toBeInTheDocument();
    // Only the initial load ran: re-counting every feed's unread entries to
    // learn one folder name would be wasted work.
    expect(localStore.listFeeds).toHaveBeenCalledTimes(1);
  });

  it("shows a failed write instead of pretending the feed moved", async () => {
    const { onFeedMoved } = setup({
      putFeed: vi.fn().mockRejectedValue(new Error("quota exceeded")),
    });

    await fileIntoNewCollection("Comics");

    expect(await screen.findByRole("alert")).toHaveTextContent(/quota exceeded/i);
    expect(onFeedMoved).not.toHaveBeenCalled();
  });

  it("says so when the feed was removed while the picker was open", async () => {
    setup({ getFeed: vi.fn().mockResolvedValue(undefined) });

    await fileIntoNewCollection("Comics");

    expect(await screen.findByRole("alert")).toHaveTextContent(/no longer exists/i);
  });
});

/**
 * `load()` used to flip back to "loading" on EVERY refresh, and the loading
 * branch returns a different element tree — so `FeedSidebar` unmounted and
 * remounted, losing which collections the reader had collapsed.
 *
 * That fired constantly: opening any article marks it read, which bumps the
 * entry-state signal, which reloads this container. Collapse a collection,
 * click an article, and everything sprang open again — plus a flash of
 * "Loading feeds…" every time.
 */
describe("FeedSidebarContainer — a refresh must not reset the sidebar's own state", () => {
  const twoCollections = () => [
    makeFeed({ id: "feed-1", title: "Hacker News", folder: "Tech" }),
    makeFeed({ id: "feed-2", title: "Ars Technica", folder: "News" }),
  ];

  it("keeps a collapsed collection collapsed across a refresh", async () => {
    const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue(twoCollections()) });
    const services = {
      localStore,
      clock,
      feedSource,
      feedParser,
      opmlCodec: opmlCodecStub,
      articleSource: articleSourceStub,
    };

    const { rerender } = render(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 0]} />
      </ServicesProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /^tech,/i }));
    expect(screen.queryByRole("list", { name: "Tech" })).not.toBeInTheDocument();

    // Exactly what marking an entry read does to this container.
    rerender(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 1]} />
      </ServicesProvider>,
    );
    await waitFor(() => expect(localStore.listFeeds).toHaveBeenCalledTimes(2));

    expect(screen.queryByRole("list", { name: "Tech" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^tech,/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("does not blank the list back to 'Loading feeds…' on a refresh", async () => {
    const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue(twoCollections()) });
    const services = {
      localStore,
      clock,
      feedSource,
      feedParser,
      opmlCodec: opmlCodecStub,
      articleSource: articleSourceStub,
    };

    const { rerender } = render(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 0]} />
      </ServicesProvider>,
    );
    await screen.findByRole("button", { name: /^hacker news,/i });

    rerender(
      <ServicesProvider services={services}>
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 1]} />
      </ServicesProvider>,
    );

    // The list stays on screen through the reload: no flash of a placeholder.
    expect(screen.getByRole("button", { name: /^hacker news,/i })).toBeInTheDocument();
    expect(screen.queryByText(/loading feeds/i)).not.toBeInTheDocument();
  });

  it("still shows the placeholder on the very first load", () => {
    const localStore = makeLocalStore({
      listFeeds: vi.fn().mockReturnValue(new Promise(() => {})),
    });

    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource,
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <FeedSidebarContainer selectedFeedId={null} onSelectFeed={vi.fn()} refreshSignal={[0, 0]} />
      </ServicesProvider>,
    );

    expect(screen.getByText(/loading feeds/i)).toBeInTheDocument();
  });
});
