import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { EntryListItem, type EntryListItemData } from "../EntryListItem/EntryListItem";
import { Pagination } from "../Pagination";

export interface EntryListProps {
  entries: EntryListItemData[];
  selectedEntryId: string | null;
  onSelectEntry: (entryId: string) => void;
  /** Whether each row names its feed. */
  showFeed?: boolean;
  emptyMessage?: string;
  /** What the list is showing: a feed's title, or a library-wide view's name. */
  title?: string;
  /** Marks everything in the list read, not only the visible page. No handler
   * means no control. */
  onMarkAllRead?: () => void;
  /** Focus fallback target for narrow-viewport back-navigation (see
   * App.tsx); optional so standalone renders/tests are unaffected. */
  listRef?: RefObject<HTMLUListElement>;
  /** Threaded straight through to every `EntryListItem` row; see that
   * component's doc comment for why both are optional. */
  onToggleRead?: (entryId: string) => void;
  onToggleStar?: (entryId: string) => void;
  /** Fixed-viewport pagination (navMode=paginated). When `page`/`pageCount`
   * are supplied a footer nav renders; when absent the list renders exactly as before (infinite
   * scroll, no footer) — backward compatible. */
  page?: number;
  pageCount?: number;
  onPrevPage?: () => void;
  onNextPage?: () => void;
}

export function EntryList({
  entries,
  selectedEntryId,
  onSelectEntry,
  showFeed,
  emptyMessage,
  title,
  onMarkAllRead,
  listRef,
  onToggleRead,
  onToggleStar,
  page,
  pageCount,
  onPrevPage,
  onNextPage,
}: EntryListProps) {
  const paginated = page !== undefined && pageCount !== undefined && pageCount > 0;
  // Improvement C: a single page (or fewer) has nothing to paginate, so hide
  // the footer instead of showing a "Page 1 of 1" bar with two dead buttons.
  const showPagination = paginated && pageCount !== undefined && pageCount > 1;

  // BUG B: keep the scroll container at the top whenever the page changes so
  // each page starts at its beginning instead of landing mid/bottom. The ref is
  // owned here (so the reset works regardless of callers) and also forwarded to
  // `listRef` for the App's focus-fallback target.
  const listRefInternal = useRef<HTMLUListElement | null>(null);
  const setListRef = (el: HTMLUListElement | null) => {
    listRefInternal.current = el;
    if (listRef) listRef.current = el;
  };
  useEffect(() => {
    if (listRefInternal.current) {
      listRefInternal.current.scrollTop = 0;
    }
  }, [page]);

  // After the hooks, never before them: an early return above would make this
  // component call a different number of hooks once entries arrive.
  if (entries.length === 0) {
    return (
      <div class="entry-list-pane">
        <div class="entry-list entry-list--empty">
          <p class="empty-state">{emptyMessage ?? "This feed has no entries yet."}</p>
        </div>
      </div>
    );
  }

  return (
    // The list and its pagination footer share ONE placed container.
    //
    // They used to be siblings in a Fragment, which made both of them direct
    // children of `.app-shell` -- and the footer had no `grid-area`, so it
    // fell into the implicit grid and rendered somewhere nobody chose. That is
    // exactly the defect grid.css's file comment describes. Wrapping them also
    // gives the footer its natural place: pinned under a list that scrolls
    // inside the column, instead of scrolling away with the entries.
    <div class="entry-list-pane">
      {(title !== undefined || onMarkAllRead) && (
        <div class="entry-list-header">
          <span class="entry-list-header__title">{title}</span>
          {onMarkAllRead && (
            <button type="button" class="btn" onClick={onMarkAllRead}>
              Mark all read
            </button>
          )}
        </div>
      )}
      <ul class="entry-list" aria-label="Entries" tabIndex={-1} ref={setListRef}>
        {entries.map((entry) => (
          <EntryListItem
            key={entry.id}
            entry={entry}
            selected={entry.id === selectedEntryId}
            showFeed={showFeed}
            onSelect={onSelectEntry}
            onToggleRead={onToggleRead}
            onToggleStar={onToggleStar}
          />
        ))}
      </ul>
      {showPagination && (
        <Pagination
          label="Entry pages"
          page={page}
          pageCount={pageCount}
          onPrevPage={onPrevPage}
          onNextPage={onNextPage}
        />
      )}
    </div>
  );
}
