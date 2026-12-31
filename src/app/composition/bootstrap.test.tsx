import { articleSourceStub } from "../../test/doubles/articleSourceStub";
import { feedsmithOpmlCodec } from "../../adapters/opml/feedsmithOpmlCodec";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { waitFor, within } from "@testing-library/preact";
import { createFeed } from "../../domain/models/Feed";
import type { ClockPort } from "../../ports/ClockPort";
import type { FeedParserPort } from "../../ports/FeedParserPort";
import type { FeedSourcePort } from "../../ports/FeedSourcePort";
import type { LocalStorePort } from "../../ports/LocalStorePort";
import type { Services } from "../providers/ServicesContext";
import { buildServices } from "./buildServices";
import { bootstrapApp, renderStartupFailure, takeExploreTopic } from "./bootstrap";

vi.mock("./buildServices", () => ({
  buildServices: vi.fn(),
}));

const clock: ClockPort = { now: () => "2026-08-19T10:00:00.000Z" };
const feedSource: FeedSourcePort = { fetchFeed: vi.fn() };
const feedParser: FeedParserPort = { parse: vi.fn() };

function makeLocalStore(): LocalStorePort {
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
    listStarredEntries: vi.fn(),
    getConfigValue: vi.fn(),
    putConfigValue: vi.fn(),
  } as unknown as LocalStorePort;
}

const buildServicesMock = vi.mocked(buildServices);

/**
 * `toBeInTheDocument()` requires the element to actually be attached to
 * `document` -- a bare `document.createElement("div")` is not, so every
 * assertion against it would fail regardless of `bootstrapApp`'s behavior.
 * Attaches a fresh root to `document.body` for the test and detaches it
 * afterward (the module-level `afterEach` below only runs
 * `@testing-library/preact`'s `cleanup()`, which does not know about roots
 * this file manages by hand).
 */
function makeAttachedRoot(): HTMLElement {
  const root = document.createElement("div");
  document.body.appendChild(root);
  return root;
}

afterEach(async () => {
  vi.clearAllMocks();
  // Unmounted, not just detached: the app is still loading when a test ends, and
  // would render again after jsdom is gone, failing the run.
  for (const root of document.body.children) render(null, root);
  // And Preact may still have effects queued for the next frame.
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
  document.body.replaceChildren();
});

/**
 * `main.tsx` used to await `buildServices()` -- which opens IndexedDB --
 * before the first `render()`, with no `.catch()` anywhere and no
 * `unhandledrejection` handler in `src/**`. If `openReaderSSDatabase()`
 * rejects (its own `DatabaseBlockedError`/timeout; Safari private browsing
 * reaches the same place), `render()` is never reached, `<ErrorBoundary>`
 * never mounts (it only catches errors during rendering, not a rejection
 * before the tree exists), and the user gets a permanently blank page.
 * `bootstrapApp` closes this: it never lets the rejection escape uncaught,
 * and the failure branch renders a visible, actionable fallback directly
 * into the root element.
 */
describe("bootstrapApp", () => {
  it("leaves for the landing page when there are no feeds, unless coming from it", async () => {
    const localStore = makeLocalStore();
    const services: Services = {
      localStore,
      clock,
      feedSource,
      feedParser,
      opmlCodec: feedsmithOpmlCodec,
      articleSource: articleSourceStub,
    };
    buildServicesMock.mockResolvedValue({ services, sanitize: (html) => html });
    const leave = vi.fn();
    const root = makeAttachedRoot();
    // Left by a version that set it just for opening the app.
    localStorage.setItem("readerss:entered", "1");
    await bootstrapApp(root, leave);
    expect(leave).toHaveBeenCalledExactlyOnceWith("/");
    expect(localStorage.getItem("readerss:entered")).toBeNull();
    expect(root.children).toHaveLength(0);

    location.hash = "#explore";
    await bootstrapApp(root, leave);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(location.hash).toBe("");
    expect(within(root).getByRole("navigation", { name: "Feeds" })).toBeInTheDocument();
    expect(localStorage.getItem("readerss:entered")).toBeNull();
  });

  it("renders the app tree into the root element when buildServices resolves", async () => {
    const localStore = makeLocalStore();
    vi.mocked(localStore.listFeeds).mockResolvedValue([
      createFeed({ id: "f", url: "f", normalizedUrl: "f", title: "F", addedAt: clock.now() }),
    ]);
    const services: Services = {
      localStore,
      clock,
      feedSource,
      feedParser,
      opmlCodec: feedsmithOpmlCodec,
      articleSource: articleSourceStub,
    };
    buildServicesMock.mockResolvedValue({ services, sanitize: (html) => html });
    const root = makeAttachedRoot();

    await bootstrapApp(root);

    expect(within(root).getByRole("navigation", { name: "Feeds" })).toBeInTheDocument();
    expect(root.children.length).toBeGreaterThan(0);
    // The landing page sends this visitor straight in from now on.
    await waitFor(() => expect(localStorage.getItem("readerss:entered")).toBe("1"));
  });

  it("renders a visible fallback into the root element instead of leaving it blank when buildServices rejects", async () => {
    buildServicesMock.mockRejectedValue(
      new Error("Database blocked: timed out waiting for other tabs"),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const root = makeAttachedRoot();

    await bootstrapApp(root);

    expect(root.children.length).toBeGreaterThan(0);
    expect(within(root).getByRole("alert")).toBeInTheDocument();
    expect(within(root).getByText(/could not start/i)).toBeInTheDocument();
    expect(
      within(root).getByText(/database blocked: timed out waiting for other tabs/i),
    ).toBeInTheDocument();
    expect(within(root).getByText(/^reload this page\.$/i)).toBeInTheDocument();

    consoleError.mockRestore();
  });
});

describe("renderStartupFailure", () => {
  it("clears any existing content and renders an actionable, visible message", () => {
    const root = makeAttachedRoot();
    const stale = document.createElement("p");
    stale.textContent = "stale content";
    root.appendChild(stale);

    renderStartupFailure(root, new Error("IDB closed"));

    expect(within(root).queryByText("stale content")).not.toBeInTheDocument();
    expect(within(root).getByRole("alert")).toBeInTheDocument();
    expect(within(root).getByText(/idb closed/i)).toBeInTheDocument();
    expect(within(root).getByText(/private browsing and storage/i)).toBeInTheDocument();
    expect(within(root).getByText(/close other/i)).toBeInTheDocument();
  });

  it("stringifies a non-Error rejection instead of throwing", () => {
    const root = makeAttachedRoot();

    expect(() => renderStartupFailure(root, "plain string rejection")).not.toThrow();
    expect(within(root).getByText(/plain string rejection/i)).toBeInTheDocument();
  });
});

describe("takeExploreTopic", () => {
  it("reads the landing page's topic link once", () => {
    location.hash = "#explore=World%20news";
    expect(takeExploreTopic()).toBe("World news");
    expect(location.hash).toBe("");
    expect(takeExploreTopic()).toBeUndefined();
  });
});
