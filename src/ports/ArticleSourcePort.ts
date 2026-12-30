/** Port over getting the text of an article from its own web page. The only
 * production implementation is `adapters/article/webArticleSource.ts`. */
export interface ArticleSourcePort {
  /** The article's HTML, NOT sanitized, with absolute addresses. `null` when it
   * could not be had: offline, blocked by the site, or no article in the page. */
  fetchArticle(url: string): Promise<string | null>;
}
