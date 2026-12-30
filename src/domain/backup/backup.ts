/**
 * The backup file: everything a reader would miss if this browser's storage
 * were cleared -- subscriptions, notes, collections, articles, what was read
 * and what was starred.
 *
 * Reading one back is a trust boundary: the file may be edited, truncated or
 * someone else's. Every record is rebuilt field by field, and one that does not
 * hold together is skipped and counted rather than stored. Article HTML stays
 * raw here exactly as it does in the store; it is sanitized when rendered.
 */
import { createEntry, type Entry } from "../models/Entry";
import { createFeed, type Feed } from "../models/Feed";
import { toSafeHref } from "../url/safeUrl";

const FORMAT = "readerss-backup";
const VERSION = 1;

export type ParseBackupResult =
  | { readonly status: "invalid"; readonly message: string }
  | {
      readonly status: "ok";
      readonly feeds: readonly Feed[];
      readonly entries: readonly Entry[];
      /** Records that were damaged and left out. */
      readonly skippedCount: number;
    };

export function serializeBackup(
  feeds: readonly Feed[],
  entries: readonly Entry[],
  exportedAt: string,
): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, exportedAt, feeds, entries });
}

type Raw = Record<string, unknown>;

function isRaw(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/** The store sorts dates as text, which only works in this one form. */
function toIso(date: string): string {
  return new Date(date).toISOString();
}

function byId<T extends { id: string }>(records: readonly T[]): T[] {
  return [...new Map(records.map((record) => [record.id, record])).values()];
}

function isFlag(value: unknown): value is 0 | 1 {
  return value === 0 || value === 1;
}

function isOptional<T>(
  value: unknown,
  is: (value: unknown) => value is T,
): value is T | null | undefined {
  return value === null || value === undefined || is(value);
}

const isString = (value: unknown): value is string => typeof value === "string";

function readFeed(raw: unknown): Feed | null {
  if (!isRaw(raw)) return null;
  const { id, url, normalizedUrl, title, siteUrl, folder, note, addedAt, unstableGuid } = raw;
  if (!isText(id) || id !== normalizedUrl || toSafeHref(id) === null) return null;
  if (!isText(url) || toSafeHref(url) === null) return null;
  if (!isString(title) || !isDate(addedAt)) return null;
  if (!isOptional(siteUrl, isString) || !isOptional(folder, isString)) return null;
  if (!isOptional(note, isString)) return null;
  // `createFeed` leaves the fetch bookkeeping empty on purpose: a restored
  // validator would make the origin answer "not modified" for articles this
  // browser may not have.
  return {
    ...createFeed({ id, url, normalizedUrl: id, title, siteUrl, folder, note, addedAt }),
    unstableGuid: unstableGuid === 1 ? 1 : 0,
  };
}

function readEntry(raw: unknown): Entry | null {
  if (!isRaw(raw)) return null;
  const { id, feedId, guid, contentHash, title, link, author, publishedAt, fetchedAt } = raw;
  const { summaryHtml, contentHtml, articleHtml, hasFullContent, updatedAt } = raw;
  const { read, readChangedAt, starred, starredChangedAt } = raw;
  if (!isText(id) || !isText(feedId) || !isString(contentHash)) return null;
  if (!isString(title) || !isString(link)) return null;
  if (!isDate(publishedAt) || !isDate(fetchedAt)) return null;
  if (!isOptional(guid, isString) || !isOptional(author, isString)) return null;
  if (!isOptional(summaryHtml, isString) || !isOptional(contentHtml, isString)) return null;
  if (!isOptional(articleHtml, isString)) return null;
  if (!isFlag(read) || !isOptional(readChangedAt, isDate)) return null;
  if (!isFlag(starred) || !isOptional(starredChangedAt, isDate)) return null;
  // A star without its date would be invisible to the starred list.
  if (starred === 1 && !isDate(starredChangedAt)) return null;
  return {
    ...createEntry({
      id,
      feedId,
      guid,
      contentHash,
      title,
      link,
      author,
      publishedAt: toIso(publishedAt),
      fetchedAt: toIso(fetchedAt),
      summaryHtml,
      contentHtml,
      hasFullContent: hasFullContent === 1 ? 1 : 0,
    }),
    ...(articleHtml && { articleHtml }),
    read,
    readChangedAt: readChangedAt ? toIso(readChangedAt) : null,
    starred,
    starredChangedAt: starredChangedAt ? toIso(starredChangedAt) : null,
    updatedAt: toIso(isDate(updatedAt) ? updatedAt : fetchedAt),
  };
}

export function parseBackup(text: string): ParseBackupResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { status: "invalid", message: "That file is not a ReaderSS backup." };
  }
  if (!isRaw(raw) || raw.format !== FORMAT || typeof raw.version !== "number") {
    return { status: "invalid", message: "That file is not a ReaderSS backup." };
  }
  if (raw.version > VERSION) {
    return {
      status: "invalid",
      message: "That backup was made by a newer version of ReaderSS. Reload the app and try again.",
    };
  }
  if (!Array.isArray(raw.feeds) || !Array.isArray(raw.entries)) {
    return { status: "invalid", message: "That backup is damaged: its lists are missing." };
  }

  const feeds = raw.feeds.map(readFeed).filter((feed) => feed !== null);
  const entries = raw.entries.map(readEntry).filter((entry) => entry !== null);
  return {
    status: "ok",
    feeds: byId(feeds),
    entries: byId(entries),
    skippedCount: raw.feeds.length + raw.entries.length - feeds.length - entries.length,
  };
}

/**
 * What you wrote here stays. For a feed you removed and added again, the backup
 * fills in the note and collection; for the same subscription (same `addedAt`),
 * an empty one means you cleared it, so it stays empty.
 *
 * Returns `stored` itself when there is nothing to change.
 */
export function mergeFeed(stored: Feed, incoming: Feed): Feed {
  if (stored.addedAt === incoming.addedAt) return stored;
  const note = stored.note ?? incoming.note;
  const folder = stored.folder ?? incoming.folder;
  return note === (stored.note ?? null) && folder === stored.folder
    ? stored
    : { ...stored, note, folder };
}

function isNewer(incoming: string | null, stored: string | null): boolean {
  if (incoming === null) return false;
  return stored === null || Date.parse(incoming) > Date.parse(stored);
}

/** Read and starred each follow whichever side changed them last. The stored
 * content stays: it is at least as fresh; only a full article it lacks is taken,
 * when both are the same version of the entry. Returns `stored` itself when there is
 * nothing to change. */
export function mergeEntry(stored: Entry, incoming: Entry): Entry {
  const read = isNewer(incoming.readChangedAt, stored.readChangedAt);
  const starred = isNewer(incoming.starredChangedAt, stored.starredChangedAt);
  const article =
    !stored.articleHtml && incoming.articleHtml && stored.contentHash === incoming.contentHash;
  if (!read && !starred && !article) return stored;
  return {
    ...stored,
    ...(read && { read: incoming.read, readChangedAt: incoming.readChangedAt }),
    ...(article && { articleHtml: incoming.articleHtml }),
    ...(starred && { starred: incoming.starred, starredChangedAt: incoming.starredChangedAt }),
  };
}
