/**
 * Writes the whole library to a backup file, and brings one back.
 *
 * Restoring MERGES: it never deletes anything and never replaces the library,
 * so restoring an old backup, or the same one twice, costs nothing.
 */
import { parseBackup, serializeBackup } from "../domain/backup/backup";
import { describeError } from "../domain/errors/describeError";
import type { ClockPort } from "../ports/ClockPort";
import type { LocalStorePort, MergeLibraryCounts } from "../ports/LocalStorePort";

export type ExportBackupResult =
  | {
      readonly status: "exported";
      readonly text: string;
      readonly exportedAt: string;
      readonly feedCount: number;
      readonly entryCount: number;
    }
  | { readonly status: "error"; readonly message: string };

export async function exportBackup(deps: {
  readonly localStore: LocalStorePort;
  readonly clock: ClockPort;
}): Promise<ExportBackupResult> {
  try {
    // Two reads, so the library can change in between. Feeds last: one added
    // meanwhile is saved without articles, never the other way round.
    const allEntries = await deps.localStore.listEntriesByPublished();
    const feeds = await deps.localStore.listFeeds();
    const feedIds = new Set(feeds.map((feed) => feed.id));
    const entries = allEntries.filter((entry) => feedIds.has(entry.feedId));
    const exportedAt = deps.clock.now();
    return {
      status: "exported",
      text: serializeBackup(feeds, entries, exportedAt),
      exportedAt,
      feedCount: feeds.length,
      entryCount: entries.length,
    };
  } catch (error: unknown) {
    return { status: "error", message: describeError(error) };
  }
}

export type RestoreBackupResult =
  | ({ readonly status: "restored"; readonly skippedCount: number } & Omit<
      MergeLibraryCounts,
      "entriesSkipped"
    >)
  | { readonly status: "error"; readonly message: string };

export async function restoreBackup(
  deps: { readonly localStore: LocalStorePort },
  text: string,
): Promise<RestoreBackupResult> {
  const parsed = parseBackup(text);
  if (parsed.status === "invalid") return { status: "error", message: parsed.message };
  try {
    const { entriesSkipped, ...counts } = await deps.localStore.mergeLibrary(
      parsed.feeds,
      parsed.entries,
    );
    return { status: "restored", skippedCount: parsed.skippedCount + entriesSkipped, ...counts };
  } catch (error: unknown) {
    return { status: "error", message: `Nothing was restored. ${describeError(error)}` };
  }
}
