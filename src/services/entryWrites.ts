/** The last write under way for each entry. */
const writes = new Map<string, Promise<unknown>>();

/**
 * One at a time per entry: every such write reads the whole entry and puts it
 * back, so two at once (starring an article while opening it marks it read)
 * would lose one.
 */
export function queueEntryWrite<T>(entryId: string, write: () => Promise<T>): Promise<T> {
  const previous = writes.get(entryId);
  const current = previous === undefined ? write() : previous.then(write, write);
  writes.set(entryId, current);
  const clear = () => {
    if (writes.get(entryId) === current) writes.delete(entryId);
  };
  current.then(clear, clear);
  return current;
}
