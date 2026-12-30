import { articleSourceStub } from "../../test/doubles/articleSourceStub";
import { opmlCodecStub } from "../../test/doubles/opmlCodecStub";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import type { ClockPort } from "../../ports/ClockPort";
import type { FeedParserPort } from "../../ports/FeedParserPort";
import type { FeedFetchResult, FeedSourcePort } from "../../ports/FeedSourcePort";
import type { LocalStorePort } from "../../ports/LocalStorePort";
import { createFeed, type Feed } from "../../domain/models/Feed";
import { ServicesProvider } from "../../app/providers/ServicesContext";
import { RefreshContainer } from "./RefreshContainer";

/**
 * A refresh control invokes the real `refreshFeeds` (never mocked); per-feed
 * `lastError` entries render through the existing `RefreshErrorChip` -- ONE
 * chip per failed feed, never one aggregated message, so per-feed errors are
 * isolated even on a partial refresh failure.
 */
const clock: ClockPort = { now: () => "2026-08-19T10:00:00.000Z" };

function makeFeed(overrides: Partial<Feed> & { id: string; title: string }): Feed {
  return {
    ...createFeed({
      id: overrides.id,
      url: overrides.id,
      normalizedUrl: overrides.id,
      title: overrides.title,
      addedAt: "2026-08-01T00:00:00.000Z",
    }),
    ...overrides,
  };
}

function makeLocalStore(overrides: Partial<LocalStorePort> = {}): LocalStorePort {
  return {
    getFeed: vi.fn(),
    listFeeds: vi.fn().mockResolvedValue([]),
    listFeedsByFolder: vi.fn(),
    putFeed: vi.fn().mockResolvedValue(undefined),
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
    listStarredEntries: vi.fn(),
    getConfigValue: vi.fn(),
    putConfigValue: vi.fn(),
    ...overrides,
  } as unknown as LocalStorePort;
}

const feedParser: FeedParserPort = { parse: vi.fn() };

function renderContainer(
  localStore: LocalStorePort,
  feedSource: FeedSourcePort,
  onRefreshed?: () => void,
) {
  return render(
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
      <RefreshContainer onRefreshed={onRefreshed} />
    </ServicesProvider>,
  );
}

describe("RefreshContainer", () => {
  it("invokes refreshFeeds and renders no chips when every feed succeeds", async () => {
    const feedA = makeFeed({ id: "https://a.example/feed", title: "Feed A" });
    const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue([feedA]) });
    const feedSource: FeedSourcePort = {
      fetchFeed: vi.fn().mockResolvedValue({ status: "not-modified" } satisfies FeedFetchResult),
    };
    const onRefreshed = vi.fn();

    renderContainer(localStore, feedSource, onRefreshed);
    fireEvent.click(screen.getByRole("button", { name: /^refresh$/i }));

    await waitFor(() => expect(onRefreshed).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("indicates in-progress state until every feed has settled", async () => {
    let resolveFetch: (result: FeedFetchResult) => void = () => {};
    const feedA = makeFeed({ id: "https://a.example/feed", title: "Feed A" });
    const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue([feedA]) });
    const feedSource: FeedSourcePort = {
      fetchFeed: vi.fn(
        () =>
          new Promise<FeedFetchResult>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    };

    renderContainer(localStore, feedSource);
    fireEvent.click(screen.getByRole("button", { name: /^refresh$/i }));

    expect(await screen.findByRole("button", { name: /refreshing/i })).toBeDisabled();

    resolveFetch({ status: "not-modified" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^refresh$/i })).not.toBeDisabled(),
    );
  });

  it("renders one RefreshErrorChip per failed feed, never one aggregated message", async () => {
    const feedA = makeFeed({ id: "https://a.example/feed", title: "Feed A" });
    const feedB = makeFeed({ id: "https://b.example/feed", title: "Feed B" });
    const localStore = makeLocalStore({
      listFeeds: vi.fn().mockResolvedValue([feedA, feedB]),
      getFeed: vi.fn(async (id: string) => (id === feedA.id ? feedA : feedB)),
    });
    const feedSource: FeedSourcePort = {
      fetchFeed: vi.fn(async (url: string) =>
        url === feedA.id
          ? ({
              status: "error",
              code: "UPSTREAM_TIMEOUT",
              message: "timed out",
            } satisfies FeedFetchResult)
          : ({
              status: "error",
              code: "UPSTREAM_ERROR",
              message: "returned 500",
            } satisfies FeedFetchResult),
      ),
    };

    renderContainer(localStore, feedSource);
    fireEvent.click(screen.getByRole("button", { name: /^refresh$/i }));

    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(screen.getByText("Feed A")).toBeInTheDocument();
    expect(screen.getByText("Feed B")).toBeInTheDocument();
    expect(screen.getByText(/timed out/i)).toBeInTheDocument();
    expect(screen.getByText(/returned 500/i)).toBeInTheDocument();
  });
});

describe("RefreshContainer — refreshing on its own", () => {
  const fresh = makeFeed({
    id: "https://fresh.example/f",
    title: "Fresh",
    lastFetchedAt: "2026-08-19T09:45:00.000Z",
  });
  const stale = makeFeed({
    id: "https://stale.example/f",
    title: "Stale",
    lastFetchedAt: "2026-08-19T09:00:00.000Z",
  });
  const never = makeFeed({ id: "https://never.example/f", title: "Never" });

  function renderAuto(feeds: Feed[]) {
    const fetchFeed = vi.fn(async (): Promise<FeedFetchResult> => ({ status: "not-modified" }));
    const onRefreshed = vi.fn();
    const localStore = makeLocalStore({ listFeeds: vi.fn().mockResolvedValue(feeds) });
    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource: { fetchFeed },
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <RefreshContainer autoRefresh onRefreshed={onRefreshed} />
      </ServicesProvider>,
    );
    return { fetchFeed, onRefreshed, localStore };
  }

  it("fetches only the feeds not checked for a while when the app opens", async () => {
    const { fetchFeed, onRefreshed } = renderAuto([fresh, stale, never]);

    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    expect(fetchFeed.mock.calls.map(([url]: unknown[]) => url)).toEqual([stale.url, never.url]);
  });

  it("checks again on coming back, and does nothing while everything is fresh", async () => {
    const { fetchFeed, onRefreshed, localStore } = renderAuto([fresh]);
    await waitFor(() => expect(localStore.listFeeds).toHaveBeenCalledTimes(1));

    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => expect(localStore.listFeeds).toHaveBeenCalledTimes(2));
    expect(fetchFeed).not.toHaveBeenCalled();
    expect(onRefreshed).not.toHaveBeenCalled();
  });

  it("does not try while offline", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { localStore } = renderAuto([stale]);

    await Promise.resolve();
    expect(localStore.listFeeds).not.toHaveBeenCalled();
    onLine.mockRestore();
  });

  it("keeps showing the errors of feeds an automatic pass did not retry", async () => {
    let checked = false;
    const broken = makeFeed({ id: "https://broken.example/f", title: "Broken" });
    const fetchFeed = vi.fn(async (url: string): Promise<FeedFetchResult> =>
      url === broken.url
        ? { status: "error", code: "UPSTREAM_ERROR", message: "down" }
        : { status: "not-modified" },
    );
    const localStore = makeLocalStore({
      getFeed: vi.fn().mockResolvedValue(broken),
      listFeeds: vi.fn(async () =>
        checked ? [stale, { ...broken, lastFetchedAt: fresh.lastFetchedAt }] : [broken],
      ),
    });
    const onRefreshed = vi.fn();
    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource: { fetchFeed },
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <RefreshContainer autoRefresh onRefreshed={onRefreshed} />
      </ServicesProvider>,
    );
    await screen.findByText(/broken/i);

    checked = true;
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/broken/i)).toBeInTheDocument();
  });

  it("drops the error of a feed that was removed meanwhile", async () => {
    let feeds: Feed[] = [never];
    const fetchFeed = vi.fn(async (url: string): Promise<FeedFetchResult> =>
      url === never.url
        ? { status: "error", code: "UPSTREAM_ERROR", message: "down" }
        : { status: "not-modified" },
    );
    const localStore = makeLocalStore({
      getFeed: vi.fn().mockResolvedValue(never),
      listFeeds: vi.fn(async () => feeds),
    });
    renderWith(localStore, fetchFeed);
    await screen.findByText(/never/i);

    feeds = [stale];
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => expect(screen.queryByText(/never/i)).not.toBeInTheDocument());
  });

  it("shows one message, not one per feed, when nothing could be reached", async () => {
    const localStore = makeLocalStore({
      listFeeds: vi.fn().mockResolvedValue([stale, never]),
      getFeed: vi.fn().mockResolvedValue(stale),
    });
    renderWith(localStore, async () => ({
      status: "error",
      code: "NETWORK_ERROR",
      message: "the relay could not be reached",
    }));

    expect(await screen.findAllByText(/could not connect/i)).toHaveLength(1);
    expect(screen.queryByText(/stale|never/i)).not.toBeInTheDocument();
  });

  function renderWith(localStore: LocalStorePort, fetchFeed: FeedSourcePort["fetchFeed"]) {
    render(
      <ServicesProvider
        services={{
          localStore,
          clock,
          feedSource: { fetchFeed },
          feedParser,
          opmlCodec: opmlCodecStub,
          articleSource: articleSourceStub,
        }}
      >
        <RefreshContainer autoRefresh />
      </ServicesProvider>,
    );
  }

  it("catches up when the connection comes back", async () => {
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { fetchFeed } = renderAuto([stale]);
    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event("online"));

    await waitFor(() => expect(fetchFeed).toHaveBeenCalledTimes(1));
    onLine.mockRestore();
  });
});
