import { describe, expect, it } from "vitest";
import { createEntry } from "../domain/models/Entry";
import { createFeed } from "../domain/models/Feed";
import type { LocalStorePort } from "../ports/LocalStorePort";
import { exportBackup } from "./backup";

const at = "2026-08-19T10:00:00.000Z";
const feed = (id: string) => createFeed({ id, url: id, normalizedUrl: id, title: id, addedAt: at });
const entry = (feedId: string) =>
  createEntry({
    id: `${feedId}#1`,
    feedId,
    contentHash: "h",
    title: "t",
    link: feedId,
    publishedAt: at,
    fetchedAt: at,
  });

describe("exportBackup", () => {
  it("never holds an article without its feed, whatever changes while it reads", async () => {
    const [kept, added, removed] = ["kept", "added", "removed"].map((n) => `https://${n}.example/`);
    // Another feed is added, and one removed, between the first read and the second.
    let reads = 0;
    const read =
      <T>(before: T, after: T) =>
      async () =>
        reads++ === 0 ? before : after;
    const localStore = {
      listFeeds: read([feed(kept), feed(removed)], [feed(kept), feed(added)]),
      listEntriesByPublished: read([entry(kept), entry(removed)], [entry(kept), entry(added)]),
    } as unknown as LocalStorePort;

    const result = await exportBackup({ localStore, clock: { now: () => at } });

    if (result.status !== "exported") throw new Error(result.message);
    const saved = JSON.parse(result.text);
    const ids = saved.feeds.map((f: { id: string }) => f.id);
    expect(ids).toContain(kept);
    expect(saved.entries.length).toBe(result.entryCount);
    for (const e of saved.entries) expect(ids).toContain(e.feedId);
  });
});
