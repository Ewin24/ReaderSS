/** Feeds to start from, by topic. Presentational only; `ExploreContainer`
 * subscribes and knows what is already in the library. */
import type { CatalogMatch, CatalogTopic } from "../../../domain/catalog/catalog";

export interface ExploreFeedItem extends CatalogMatch {
  readonly state: "available" | "adding" | "added";
  readonly errorMessage?: string;
}

export interface ExplorePanelProps {
  readonly topics: readonly CatalogTopic[];
  /** The chosen topic; none while searching. */
  readonly topic: CatalogTopic | undefined;
  readonly query: string;
  readonly feeds: readonly ExploreFeedItem[];
  readonly onQueryChange: (query: string) => void;
  readonly onSelectTopic: (name: string) => void;
  readonly onSubscribe: (match: CatalogMatch) => void;
}

const LANGUAGES = [
  { lang: "en", label: "Topics in English" },
  { lang: "es", label: "En español" },
];

const ACTION_LABELS = { available: "Subscribe", adding: "Adding…", added: "Added" } as const;

export function ExplorePanel({
  topics,
  topic,
  query,
  feeds,
  onQueryChange,
  onSelectTopic,
  onSubscribe,
}: ExplorePanelProps) {
  return (
    <section class="explore" aria-label="Explore feeds">
      <h2 class="explore__title">Explore</h2>
      <p class="explore__hint">Pick a topic and subscribe to what you like.</p>
      <div class="explore__find">
        <select
          class="search-panel__input"
          aria-label="Topic"
          value={topic?.name ?? ""}
          onChange={(event) => onSelectTopic(event.currentTarget.value)}
        >
          {topic === undefined && <option value="">Every topic</option>}
          {LANGUAGES.map(({ lang, label }) => (
            <optgroup key={lang} label={label} lang={lang}>
              {topics
                .filter((candidate) => candidate.lang === lang)
                .map(({ name }) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <input
          class="search-panel__input"
          type="search"
          aria-label="Search all topics"
          placeholder="Search all topics…"
          autoComplete="off"
          value={query}
          onInput={(event) => onQueryChange(event.currentTarget.value)}
        />
      </div>
      <p class="explore__hint" role="status">
        {topic === undefined &&
          (feeds.length === 0
            ? "No feeds match. You can still add any site by its address."
            : `${feeds.length} ${feeds.length === 1 ? "feed" : "feeds"} found`)}
      </p>
      <ul class="explore__feeds" aria-label={topic?.name ?? "Search results"}>
        {feeds.map(({ feed, topic: source, state, errorMessage }) => (
          <li key={feed.url} class="explore__feed" lang={source.lang}>
            <span class="explore__name">
              <strong>{feed.title}</strong>
              <span class="explore__host">
                {topic === undefined && `${source.name} · `}
                {new URL(feed.url).hostname.replace(/^www\./, "")}
              </span>
            </span>
            {/* `aria-disabled`, not `disabled`: a disabled button drops keyboard
             * focus, and the next feed would be a whole page of tabs away. */}
            <button
              type="button"
              class="btn explore__subscribe"
              lang="en"
              aria-label={`${ACTION_LABELS[state]}: ${feed.title}`}
              aria-disabled={state !== "available"}
              onClick={() => {
                if (state === "available") onSubscribe({ feed, topic: source });
              }}
            >
              {ACTION_LABELS[state]}
            </button>
            {errorMessage !== undefined && (
              <p class="explore__error" role="alert" lang="en">
                Could not be added. {errorMessage}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
