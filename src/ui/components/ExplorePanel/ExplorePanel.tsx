/** Feeds to start from, by topic. Presentational only; `ExploreContainer`
 * subscribes and knows what is already in the library. */
import type { CatalogTopic } from "../../../domain/catalog/catalog";

export interface ExploreFeedItem {
  readonly title: string;
  readonly url: string;
  readonly state: "available" | "adding" | "added";
  readonly errorMessage?: string;
}

export interface ExplorePanelProps {
  readonly topics: readonly CatalogTopic[];
  readonly topic: CatalogTopic;
  readonly feeds: readonly ExploreFeedItem[];
  readonly onSelectTopic: (name: string) => void;
  readonly onSubscribe: (url: string) => void;
}

const LANGUAGES = [
  { lang: "en", label: "Topics in English" },
  { lang: "es", label: "En español" },
];

const ACTION_LABELS = { available: "Subscribe", adding: "Adding…", added: "Added" } as const;

export function ExplorePanel({
  topics,
  topic,
  feeds,
  onSelectTopic,
  onSubscribe,
}: ExplorePanelProps) {
  return (
    <section class="explore" aria-label="Explore feeds">
      <h2 class="explore__title">Explore</h2>
      <p class="explore__hint">Pick a topic and subscribe to what you like.</p>
      {LANGUAGES.map(({ lang, label }) => (
        <div key={lang} class="explore__topics" role="group" aria-label={label} lang={lang}>
          <span class="explore__language" aria-hidden="true">
            {label}
          </span>
          {topics
            .filter((candidate) => candidate.lang === lang)
            .map(({ name }) => (
              <button
                key={name}
                type="button"
                class="btn explore__topic"
                aria-pressed={name === topic.name}
                onClick={() => onSelectTopic(name)}
              >
                {name}
              </button>
            ))}
        </div>
      ))}
      <ul class="explore__feeds" aria-label={topic.name} lang={topic.lang}>
        {feeds.map((feed) => (
          <li key={feed.url} class="explore__feed">
            <span class="explore__name">
              <strong>{feed.title}</strong>
              <span class="explore__host">{new URL(feed.url).hostname.replace(/^www\./, "")}</span>
            </span>
            {/* `aria-disabled`, not `disabled`: a disabled button drops keyboard
             * focus, and the next feed would be a whole page of tabs away. */}
            <button
              type="button"
              class="btn explore__subscribe"
              lang="en"
              aria-label={`${ACTION_LABELS[feed.state]}: ${feed.title}`}
              aria-disabled={feed.state !== "available"}
              onClick={() => {
                if (feed.state === "available") onSubscribe(feed.url);
              }}
            >
              {ACTION_LABELS[feed.state]}
            </button>
            {feed.errorMessage !== undefined && (
              <p class="explore__error" role="alert" lang="en">
                Could not be added. {feed.errorMessage}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
