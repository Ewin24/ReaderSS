/** Decides when a feed's text is only a taste of the article, and whether what
 * its page gave is any better. */
import { htmlToText } from "../search/librarySearch";

/** More than this and the feed already carries the article. */
const SUMMARY_MAX_CHARS = 1500;
/** Less than this is a cookie wall or an error page, not an article. */
const ARTICLE_MIN_CHARS = 500;

export function looksLikeSummary(feedHtml: string | null): boolean {
  return feedHtml === null || htmlToText(feedHtml).length < SUMMARY_MAX_CHARS;
}

export function isFullerThan(articleHtml: string, feedHtml: string | null): boolean {
  const length = htmlToText(articleHtml).length;
  return length >= ARTICLE_MIN_CHARS && length > htmlToText(feedHtml ?? "").length * 1.5;
}
