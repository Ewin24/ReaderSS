import type { ArticleSourcePort } from "../../ports/ArticleSourcePort";

/** For tests that are not about full articles: every page is out of reach. */
export const articleSourceStub: ArticleSourcePort = { fetchArticle: async () => null };
