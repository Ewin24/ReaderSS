import { describe, expect, it, vi } from "vitest";
import { createEntry, type Entry } from "../domain/models/Entry";
import type { LocalStorePort } from "../ports/LocalStorePort";
import { fetchFullArticle } from "./fetchFullArticle";
import { toggleStar } from "./toggleStar";

const FULL = `<p>${"word ".repeat(400)}</p>`;

function setup(overrides: Partial<Entry> = {}, article: string | null = FULL) {
  const entry: Entry = {
    ...createEntry({
      id: "e1",
      feedId: "f1",
      contentHash: "h1",
      title: "T",
      link: "https://example.com/1",
      publishedAt: "2026-12-30T00:00:00.000Z",
      fetchedAt: "2026-12-30T00:00:00.000Z",
      summaryHtml: "<p>Short.</p>",
    }),
    ...overrides,
  };
  const rows = new Map([[entry.id, entry]]);
  const localStore = {
    getEntry: async (id: string) => rows.get(id),
    putEntry: async (next: Entry) => void rows.set(next.id, next),
    saveArticle: async (id: string, contentHash: string, articleHtml: string) => {
      const row = rows.get(id);
      if (row?.contentHash !== contentHash) return false;
      rows.set(id, { ...row, articleHtml });
      return true;
    },
  } as unknown as LocalStorePort;
  const articleSource = { fetchArticle: vi.fn(async () => article) };
  return { rows, deps: { localStore, articleSource } };
}

describe("fetchFullArticle", () => {
  it("keeps the article next to the feed's own text", async () => {
    const { rows, deps } = setup();
    expect(await fetchFullArticle(deps, "e1")).toBe("saved");
    expect(deps.articleSource.fetchArticle).toHaveBeenCalledWith("https://example.com/1");
    expect(rows.get("e1")).toMatchObject({ articleHtml: FULL, summaryHtml: "<p>Short.</p>" });
  });

  it.each([
    ["the feed already has it", { contentHtml: FULL }],
    ["it was fetched before", { articleHtml: FULL }],
    ["there is no usable link", { link: "javascript:alert(1)" }],
  ])("asks for nothing when %s", async (_name, overrides) => {
    const { deps } = setup(overrides);
    expect(await fetchFullArticle(deps, "e1")).toBe("not-needed");
    expect(deps.articleSource.fetchArticle).not.toHaveBeenCalled();
  });

  it("keeps the summary when the page has no more than that, or cannot be had", async () => {
    const wall = setup({}, "<p>Accept our cookies.</p>");
    expect(await fetchFullArticle(wall.deps, "e1")).toBe("not-needed");
    const blocked = setup({}, null);
    expect(await fetchFullArticle(blocked.deps, "e1")).toBe("failed");
    expect(wall.rows.get("e1")?.articleHtml).toBeUndefined();
  });

  it("loses neither the article nor a star given at the same time", async () => {
    const { rows, deps } = setup();
    const clock = { now: () => "2026-12-30T10:00:00.000Z" };
    await Promise.all([fetchFullArticle(deps, "e1"), toggleStar({ ...deps, clock }, "e1", 1)]);
    expect(rows.get("e1")).toMatchObject({ articleHtml: FULL, starred: 1 });
  });

  it("does not bring back an entry removed, or overwrite one corrected, meanwhile", async () => {
    const removed = setup();
    removed.deps.articleSource.fetchArticle.mockImplementation(async () => {
      removed.rows.clear();
      return FULL;
    });
    expect(await fetchFullArticle(removed.deps, "e1")).toBe("failed");
    expect(removed.rows.size).toBe(0);

    const corrected = setup();
    corrected.deps.articleSource.fetchArticle.mockImplementation(async () => {
      corrected.rows.set("e1", { ...corrected.rows.get("e1")!, contentHash: "h2" });
      return FULL;
    });
    expect(await fetchFullArticle(corrected.deps, "e1")).toBe("failed");
    expect(corrected.rows.get("e1")?.articleHtml).toBeUndefined();
  });
});
