/**
 * The read/star writes shared by `EntryListContainer` and
 * `ReadingPaneContainer`. Both report the outcome the same way: a failed write
 * goes to `onToggleError`, so it is visible rather than a click that silently
 * did nothing; anything else goes to `onEntryChanged`, so the parent can
 * refresh its copy from the store.
 */
import { useCallback } from "preact/hooks";
import { useServices } from "../../app/providers/ServicesContext";
import { describeError } from "../../domain/errors/describeError";
import { toggleRead } from "../../services/toggleRead";
import { toggleStar } from "../../services/toggleStar";

export interface EntryToggleCallbacks {
  /** Called after a toggle's write settles, so the parent can refresh its
   * copy of the entry from the store. */
  onEntryChanged?: (entryId: string) => void;
  /** Called instead of `onEntryChanged` when a toggle's write fails. */
  onToggleError?: (entryId: string, message: string) => void;
}

export function useEntryToggles({ onEntryChanged, onToggleError }: EntryToggleCallbacks) {
  const services = useServices();

  const report = useCallback(
    (entryId: string, write: ReturnType<typeof toggleRead> | ReturnType<typeof toggleStar>) => {
      write
        .then((result) => {
          if (result.status === "error") onToggleError?.(entryId, result.message);
          else onEntryChanged?.(entryId);
        })
        .catch((error: unknown) => onToggleError?.(entryId, describeError(error)));
    },
    [onEntryChanged, onToggleError],
  );

  const setRead = useCallback(
    (entryId: string, next: 0 | 1) => report(entryId, toggleRead(services, entryId, next)),
    [services, report],
  );
  const setStarred = useCallback(
    (entryId: string, next: 0 | 1) => report(entryId, toggleStar(services, entryId, next)),
    [services, report],
  );

  return { setRead, setStarred };
}
