export interface PaginationProps {
  /** Accessible name; distinct per instance, since the entry list and the
   * reading pane can both show one at the same time. */
  label: string;
  page: number;
  pageCount: number;
  onPrevPage?: () => void;
  onNextPage?: () => void;
}

/** "Page N of M" footer with Prev/Next, shared by the list and the pane. */
export function Pagination({ label, page, pageCount, onPrevPage, onNextPage }: PaginationProps) {
  return (
    <nav class="pagination" aria-label={label}>
      <span class="pagination__page">
        Page {page} of {pageCount}
      </span>
      <button
        type="button"
        class="btn"
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={onPrevPage}
      >
        Prev
      </button>
      <button
        type="button"
        class="btn"
        aria-label="Next page"
        disabled={page >= pageCount}
        onClick={onNextPage}
      >
        Next
      </button>
    </nav>
  );
}
