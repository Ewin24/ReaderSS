import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { formatPublished } from "../formatPublished";
import { looksLikeSummary } from "../../../domain/article/fullArticle";
import { toSafeHref } from "../../../domain/url/safeUrl";
import { shortHash } from "../../../domain/identity/hash";
import {
  CONTENT_PAGE_SIZE,
  contentPageBlocks,
  splitTopLevelHtmlBlocks,
} from "../../../domain/visual/contentPagination";
import { SafeHtml, useSanitizer } from "../SafeHtml";
import { Pagination } from "../Pagination";

export interface ReadingPaneEntry {
  id: string;
  title: string;
  feedTitle: string;
  publishedAt: string;
  link: string;
  summary: string | null;
  content: string | null;
  read: 0 | 1;
  starred: 0 | 1;
}

/**
 * Where the full article stands, for an entry whose feed only gives a summary.
 * `shown` and `hidden`: there is one, and `entry.content` is or is not it.
 */
export type FullArticleState = "loading" | "failed" | "shown" | "hidden";

export interface ReadingPaneProps {
  entry: ReadingPaneEntry | null;
  fullArticle?: FullArticleState | null;
  /** Switches between the full article and the feed's own text. */
  onToggleFullArticle?: () => void;
  onBack?: () => void;
  /** Focus target for narrow-viewport navigation (see App.tsx); optional so
   * standalone renders/tests are unaffected. */
  headingRef?: RefObject<HTMLHeadingElement>;
  /**
   * Explicit "Mark as unread" action in the pane header, reachable as an
   * explicit action, and the star/unstar toggle. Both optional, same rationale as
   * `EntryListItem`'s toggle props: no handler means no control rendered,
   * rather than a button wired to a no-op. Opening an entry marking it read
   * is NOT this component's job -- that side effect belongs to whatever
   * binds real data to it (`ReadingPaneContainer`), since this component
   * stays presentational.
   */
  onToggleRead?: (entryId: string) => void;
  onToggleStar?: (entryId: string) => void;
  /**
   * Content pagination (navMode=paginated). When `page`/`pageCount` are
   * supplied (and `pageCount > 1`) the pane's body is split into top-level
   * blocks and shown one page at a time, with a footer nav; when absent the pane renders the whole
   * body as before (backward compatible).
   */
  page?: number;
  pageCount?: number;
  /**
   * Blocks rendered per content page. MUST be the same value the consumer
   * used to derive `pageCount` (App measures it from the pane's height via
   * `useViewportPageSize`). Passing it explicitly is what keeps counting and
   * slicing in sync: when the pane sliced by a hard-coded constant while App
   * counted by the measured size, page 1 rendered the wrong number of blocks
   * and the trailing pages were empty.
   */
  blocksPerPage?: number;
  onPrevPage?: () => void;
  onNextPage?: () => void;
}

function fullArticleNotice(state: FullArticleState, link: string): string {
  const site = /^https?:\/\/(?:www\.)?([^/:?#]+)/i.exec(link)?.[1] ?? "the site";
  switch (state) {
    case "loading":
      return "This is a summary. Getting the full article…";
    case "failed":
      return `This is a summary. The full article could not be loaded from ${site}.`;
    case "shown":
      // Not "full": a paid article may still be cut.
      return `Article text taken from ${site}.`;
    case "hidden":
      return "This is what the feed provides.";
  }
}

interface ReadingPaneContentProps {
  entry: ReadingPaneEntry;
  fullArticle?: FullArticleState | null;
  onToggleFullArticle?: () => void;
  headingRef?: RefObject<HTMLHeadingElement>;
  page?: number;
  pageCount?: number;
  blocksPerPage?: number;
}

function ReadingPaneContent({
  entry,
  fullArticle,
  onToggleFullArticle,
  headingRef,
  page,
  pageCount,
  blocksPerPage,
}: ReadingPaneContentProps) {
  // A feed can independently supply full content, only a summary, or
  // neither, in which case summary-only entries link to the original.
  // These two booleans classify which of those three states
  // this entry is in so the correct notice text is shown below; `body`
  // picks whichever of content/summary is present, and is falsy when both
  // are null.
  // Some feeds put the whole article in the summary: calling that one would be wrong.
  const isSummaryOnly =
    entry.content === null && entry.summary !== null && looksLikeSummary(entry.summary);
  const hasNoContent = entry.content === null && entry.summary === null;
  const body = entry.content ?? entry.summary;
  const safeLink = toSafeHref(entry.link);
  const paginated = page !== undefined && pageCount !== undefined && pageCount > 1;

  return (
    <article class="reading-pane__article">
      <h1 class="reading-pane__title" tabIndex={-1} ref={headingRef}>
        {entry.title}
      </h1>
      <p class="reading-pane__meta">
        <span>{entry.feedTitle}</span>
        <time dateTime={entry.publishedAt}>{formatPublished(entry.publishedAt)}</time>
      </p>
      {fullArticle && (
        <div class="reading-pane__notice reading-pane__full-article">
          <p role="status">{fullArticleNotice(fullArticle, entry.link)}</p>
          {(fullArticle === "shown" || fullArticle === "hidden") && (
            <button type="button" class="btn" onClick={onToggleFullArticle}>
              {fullArticle === "shown" ? "Show the feed's version" : "Show the full article"}
            </button>
          )}
        </div>
      )}
      {!fullArticle && isSummaryOnly && (
        <p class="reading-pane__notice">This is a summary provided by the feed.</p>
      )}
      {!fullArticle && hasNoContent && (
        <p class="reading-pane__notice">This feed provided no content for this entry.</p>
      )}
      {body &&
        (paginated ? (
          <PaginatedContent
            body={body}
            entryId={entry.id}
            page={page}
            blocksPerPage={blocksPerPage}
          />
        ) : (
          // The single enforced sanitization choke point: `body` is raw,
          // feed-supplied HTML and must never reach the DOM through plain
          // text interpolation.
          <SafeHtml html={body} cacheKey={`${entry.id}:${shortHash(body)}`} />
        ))}
      {safeLink && (
        <a
          class="btn reading-pane__original-link"
          href={safeLink}
          target="_blank"
          rel="noopener noreferrer nofollow"
        >
          Read the original article
        </a>
      )}
    </article>
  );
}

/**
 * Paginated body renderer (navMode=paginated). SAFETY: we split the CLEAN,
 * already-sanitized output of the single choke point (`useSanitizer` here is
 * the same DOMPurify SafeHtml uses) into top-level blocks, rejoin the current
 * page, and re-render through `<SafeHtml>` with a page-extended `cacheKey`.
 * The splitter never runs on raw feed HTML, and re-sanitizing an already-clean
 * page is idempotent-safe. Mounted only when there is body content AND more
 * than one page, so consumers without a sanitizer in the non-paginated path
 * are unaffected.
 */
function PaginatedContent({
  body,
  entryId,
  page,
  blocksPerPage,
}: {
  body: string;
  entryId: string;
  page: number;
  blocksPerPage?: number;
}) {
  const sanitize = useSanitizer();
  const baseKey = `${entryId}:${shortHash(body)}`;
  const cleanBody = sanitize(body, baseKey);
  const blocks = splitTopLevelHtmlBlocks(cleanBody);
  const perPage = blocksPerPage ?? CONTENT_PAGE_SIZE;
  const htmlToRender = contentPageBlocks(blocks, page, perPage).join("");
  return <SafeHtml html={htmlToRender} cacheKey={`${baseKey}:p${page}:n${perPage}`} />;
}

export function ReadingPane({
  entry,
  fullArticle,
  onToggleFullArticle,
  onBack,
  headingRef,
  onToggleRead,
  onToggleStar,
  page,
  pageCount,
  blocksPerPage,
  onPrevPage,
  onNextPage,
}: ReadingPaneProps) {
  const paginated = page !== undefined && pageCount !== undefined && pageCount > 1;

  // Every page, and every article, starts at its top instead of inheriting the
  // previous one's scroll position.
  const paneRef = useRef<HTMLElement | null>(null);
  const entryId = entry?.id;
  useEffect(() => {
    if (paneRef.current) {
      paneRef.current.scrollTop = 0;
    }
  }, [page, entryId]);

  return (
    <section class="reading-pane" aria-label="Reading pane" ref={paneRef}>
      {onBack && (
        <button type="button" class="btn reading-pane__back" onClick={onBack}>
          Back to list
        </button>
      )}
      {entry && (onToggleRead || onToggleStar) && (
        <div class="reading-pane__actions">
          {onToggleRead && entry.read === 1 && (
            <button
              type="button"
              class="btn reading-pane__toggle-read"
              title="Mark as unread"
              onClick={() => onToggleRead(entry.id)}
            >
              Mark as unread
            </button>
          )}
          {onToggleStar && (
            <button
              type="button"
              class="btn reading-pane__toggle-star"
              aria-pressed={entry.starred === 1}
              title={entry.starred === 1 ? "Unstar" : "Star"}
              onClick={() => onToggleStar(entry.id)}
            >
              {entry.starred === 1 ? "Unstar" : "Star"}
            </button>
          )}
        </div>
      )}
      {entry ? (
        // Keyed, so opening another article replays its entrance animation.
        <ReadingPaneContent
          key={entry.id}
          entry={entry}
          fullArticle={fullArticle}
          onToggleFullArticle={onToggleFullArticle}
          headingRef={headingRef}
          page={page}
          pageCount={pageCount}
          blocksPerPage={blocksPerPage}
        />
      ) : (
        <p class="empty-state">Select an entry to start reading.</p>
      )}
      {entry && paginated && (
        <Pagination
          label="Article pages"
          page={page}
          pageCount={pageCount}
          onPrevPage={onPrevPage}
          onNextPage={onNextPage}
        />
      )}
    </section>
  );
}
