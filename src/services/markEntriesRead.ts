/**
 * Marks a batch of entries read. Every write still goes through `toggleRead`,
 * the only writer of the read state and its change timestamp, so an entry that
 * was already read keeps its timestamp.
 *
 * A failure does not stop the rest; the first message is reported.
 */
import { toggleRead, type ToggleReadDeps } from "./toggleRead";

export async function markEntriesRead(
  deps: ToggleReadDeps,
  entryIds: readonly string[],
): Promise<{ readonly errorMessage: string | null }> {
  let errorMessage: string | null = null;
  // ponytail: one small transaction per entry; a bulk port method if marking
  // thousands at once ever feels slow.
  for (const id of entryIds) {
    const result = await toggleRead(deps, id, 1);
    if (result.status === "error") errorMessage ??= result.message;
  }
  return { errorMessage };
}
