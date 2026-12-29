/**
 * Binds `EntryList` (presentational, props-in/callbacks-out) to the real
 * `toggleRead`/`toggleStar` services via the services context. Both
 * services are the ONLY writers of their respective change
 * timestamps -- this container calls them directly, with no
 * intermediate state of its own, so there is exactly one write path from a
 * click to a stamped entry.
 *
 * A failed write is reported through `onToggleError`, never left as a
 * silent no-op. `toggleRead`/`toggleStar` already catch their own store
 * failures and resolve to a `status: "error"` result instead of rejecting,
 * but `useEntryToggles` still branches on a rejected promise too, so a
 * genuinely unexpected throw elsewhere in the chain is not silently
 * swallowed either.
 *
 * This container is mounted into `App.tsx` via the composition root
 * (`buildServices.ts`); this file and its test are also proof the wiring
 * works end-to-end against the real services.
 */
import { useCallback } from "preact/hooks";
import { EntryList, type EntryListProps } from "../components/EntryList";
import { useEntryToggles, type EntryToggleCallbacks } from "./useEntryToggles";

export type EntryListContainerProps = Omit<EntryListProps, "onToggleRead" | "onToggleStar"> &
  EntryToggleCallbacks;

export function EntryListContainer({
  onEntryChanged,
  onToggleError,
  ...listProps
}: EntryListContainerProps) {
  const { entries } = listProps;
  const { setRead, setStarred } = useEntryToggles({ onEntryChanged, onToggleError });

  const handleToggleRead = useCallback(
    (entryId: string) => {
      const current = entries.find((entry) => entry.id === entryId);
      if (current !== undefined) setRead(entryId, current.read === 1 ? 0 : 1);
    },
    [entries, setRead],
  );

  const handleToggleStar = useCallback(
    (entryId: string) => {
      const current = entries.find((entry) => entry.id === entryId);
      if (current !== undefined) setStarred(entryId, current.starred === 1 ? 0 : 1);
    },
    [entries, setStarred],
  );

  return (
    <EntryList {...listProps} onToggleRead={handleToggleRead} onToggleStar={handleToggleStar} />
  );
}
