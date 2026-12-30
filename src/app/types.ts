/**
 * View-model types for `App.tsx`'s `AppProps` test-only override. `AppEntry`
 * is intentionally flat (feed-scoped, denormalized at render time by
 * App.tsx) so the presentational leaf components never need to know about
 * feeds. Production (`main.tsx`) never constructs these directly --
 * `App.tsx` builds them from `services.localStore`'s real `Feed`/`Entry`
 * domain objects when no override is supplied. The fixture DATA that used
 * to default to these shapes (`src/app/fixtures.ts`) was retired; these
 * type definitions were not, since `AppProps` still uses them.
 */
export interface AppFeed {
  id: string;
  title: string;
  folder: string | null;
  /** The reader's own note about this feed. Optional here, unlike on the
   * `Feed` domain model, so the test-only override does not have to state it
   * in every fixture that does not care about notes. */
  note?: string | null;
}

export interface AppEntry {
  id: string;
  feedId: string;
  title: string;
  publishedAt: string;
  read: 0 | 1;
  starred: 0 | 1;
  link: string;
  summary: string | null;
  content: string | null;
  /** The article taken from its own page, if there is one. */
  article?: string | null;
}
