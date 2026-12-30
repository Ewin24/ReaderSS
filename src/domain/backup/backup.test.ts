import { describe, expect, it } from "vitest";
import { createEntry, type Entry } from "../models/Entry";
import { createFeed } from "../models/Feed";
import { mergeEntry, mergeFeed, parseBackup, serializeBackup } from "./backup";

const FEED_ID = "https://a.example/feed.xml";
const feed = createFeed({
  id: FEED_ID,
  url: FEED_ID,
  normalizedUrl: FEED_ID,
  title: "A",
  folder: "Tech",
  note: "why",
  addedAt: "2026-01-01T00:00:00.000Z",
});
const entry: Entry = {
  ...createEntry({
    id: "a:1",
    feedId: FEED_ID,
    contentHash: "h",
    title: "Post",
    link: "https://a.example/1",
    publishedAt: "2026-01-01T00:00:00.000Z",
    fetchedAt: "2026-01-01T00:00:00.000Z",
    contentHtml: "<p>Hi</p>",
  }),
  read: 1,
  readChangedAt: "2026-01-02T00:00:00.000Z",
  starred: 1,
  starredChangedAt: "2026-01-03T00:00:00.000Z",
};
const file = (feeds: unknown[], entries: unknown[]) =>
  JSON.stringify({ format: "readerss-backup", version: 1, feeds, entries });

describe("backup file", () => {
  it("round-trips feeds, notes, read state and stars", () => {
    const parsed = parseBackup(serializeBackup([feed], [entry], "2026-02-01T00:00:00.000Z"));

    expect(parsed).toEqual({ status: "ok", feeds: [feed], entries: [entry], skippedCount: 0 });
  });

  it("keeps the full article fetched from the site, and skips a damaged one", () => {
    const entry = {
      ...createEntry({
        id: "e",
        feedId: "f",
        contentHash: "h",
        title: "T",
        link: "",
        publishedAt: "2026-12-30T00:00:00.000Z",
        fetchedAt: "2026-12-30T00:00:00.000Z",
      }),
      articleHtml: "<p>Full</p>",
    };
    const text = serializeBackup(
      [],
      [entry, { ...entry, id: "x", articleHtml: 3 as never }],
      "2026-12-30T00:00:00.000Z",
    );
    expect(parseBackup(text)).toMatchObject({ entries: [entry], skippedCount: 1 });
  });

  it("stores dates in the one form the indexes sort by, and keeps one record per id", () => {
    const parsed = parseBackup(
      file([feed, feed], [entry, { ...entry, publishedAt: "Thu, 01 Jan 2026 00:00:00 GMT" }]),
    );

    expect(parsed).toMatchObject({ feeds: [feed], entries: [entry] });
  });

  it("drops the fetch validators, so the first refresh after a restore is a full one", () => {
    const parsed = parseBackup(
      file([{ ...feed, etag: "x", lastFetchedAt: "2026-01-09T00:00:00.000Z" }], []),
    );

    expect(parsed).toMatchObject({ feeds: [{ etag: null, lastFetchedAt: null }] });
  });

  it.each([
    ["not JSON", "<opml/>"],
    ["other JSON", "{}"],
    ["null", "null"],
    ["missing lists", '{"format":"readerss-backup","version":1}'],
  ])("rejects %s", (_name, text) => {
    expect(parseBackup(text).status).toBe("invalid");
  });

  it("says a newer version needs a newer app", () => {
    const parsed = parseBackup('{"format":"readerss-backup","version":2,"feeds":[],"entries":[]}');

    expect(parsed).toMatchObject({ status: "invalid", message: expect.stringMatching(/newer/i) });
  });

  it.each([
    ["a script URL", [{ ...feed, url: "javascript:alert(1)" }], []],
    ["a reserved view id", [{ ...feed, id: "view:unread", normalizedUrl: "view:unread" }], []],
    ["a non-object", [], [null]],
    ["an unknown read value", [], [{ ...entry, read: 2 }]],
    ["a star without its date", [], [{ ...entry, starredChangedAt: null }]],
    ["a broken date", [], [{ ...entry, publishedAt: "soon" }]],
    ["a non-text body", [], [{ ...entry, contentHtml: { a: 1 } }]],
  ])("skips and counts %s", (_name, feeds, entries) => {
    expect(parseBackup(file(feeds, entries))).toEqual({
      status: "ok",
      feeds: [],
      entries: [],
      skippedCount: 1,
    });
  });
});

describe("merging a backup into what is stored", () => {
  it("fills in the note and collection of a feed added again, and never replaces one", () => {
    const again = { ...feed, addedAt: "2026-03-01T00:00:00.000Z", note: null, folder: "Mine" };

    expect(mergeFeed(again, feed)).toEqual({ ...again, note: "why" });
  });

  it("does not bring back a note or collection you cleared", () => {
    const cleared = { ...feed, note: null, folder: null };

    expect(mergeFeed(cleared, feed)).toBe(cleared);
  });

  it("fills in a full article that is missing, for the same version of the entry", () => {
    const stored = createEntry({
      ...{ id: "e", feedId: "f", contentHash: "h", title: "T", link: "" },
      ...{ publishedAt: "2026-12-30T00:00:00.000Z", fetchedAt: "2026-12-30T00:00:00.000Z" },
    });
    const incoming = { ...stored, articleHtml: "<p>Full</p>" };
    expect(mergeEntry(stored, incoming)).toEqual(incoming);
    const mine = { ...stored, articleHtml: "<p>Mine</p>" };
    expect(mergeEntry(mine, incoming)).toBe(mine);
    const corrected = { ...stored, contentHash: "h2" };
    expect(mergeEntry(corrected, incoming)).toBe(corrected);
  });

  it("takes each state from whichever side changed it last, and keeps the stored content", () => {
    const stored: Entry = {
      ...entry,
      title: "Corrected",
      read: 0,
      readChangedAt: "2026-01-05T00:00:00.000Z",
      starred: 0,
      starredChangedAt: "2026-01-01T00:00:00.000Z",
    };

    expect(mergeEntry(stored, entry)).toEqual({
      ...stored,
      starred: 1,
      starredChangedAt: entry.starredChangedAt,
    });
  });

  it("returns the stored entry itself when the backup has nothing newer", () => {
    expect(mergeEntry(entry, { ...entry, read: 0, readChangedAt: null })).toBe(entry);
  });
});
