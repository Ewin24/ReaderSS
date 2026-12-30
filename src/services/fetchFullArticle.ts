/**
 * Gets the full text of an article whose feed only gives a summary, and keeps it
 * with the entry so it is there offline and is not asked for again.
 *
 * It is stored apart from the feed's own text (`Entry.articleHtml`), raw like the
 * rest and sanitized when rendered. When the feed later corrects the entry, the
 * refresh replaces the whole record and this is fetched anew.
 */
import { isFullerThan, looksLikeSummary } from "../domain/article/fullArticle";
import { toSafeHref } from "../domain/url/safeUrl";
import type { ArticleSourcePort } from "../ports/ArticleSourcePort";
import type { LocalStorePort } from "../ports/LocalStorePort";
import { queueEntryWrite } from "./entryWrites";

export interface FetchFullArticleDeps {
  readonly localStore: LocalStorePort;
  readonly articleSource: ArticleSourcePort;
}

/** `not-needed`: the feed already says as much as the page does. */
export type FetchFullArticleResult = "saved" | "not-needed" | "failed";

/** Rejects only if the store does. */
export async function fetchFullArticle(
  { localStore, articleSource }: FetchFullArticleDeps,
  entryId: string,
): Promise<FetchFullArticleResult> {
  const entry = await localStore.getEntry(entryId);
  if (entry === undefined) return "failed";
  const feedHtml = entry.contentHtml ?? entry.summaryHtml;
  const url = toSafeHref(entry.link);
  if (entry.articleHtml || url === null || !looksLikeSummary(feedHtml)) return "not-needed";

  const articleHtml = await articleSource.fetchArticle(url);
  if (articleHtml === null) return "failed";
  if (!isFullerThan(articleHtml, feedHtml)) return "not-needed";

  // Queued: a toggle under way would put back the entry without the article.
  const saved = await queueEntryWrite(entryId, () =>
    localStore.saveArticle(entryId, entry.contentHash, articleHtml),
  );
  return saved ? "saved" : "failed";
}
