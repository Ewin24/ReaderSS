/** Binds `ExplorePanel` to the catalog and to the same subscribe service the
 * add-feed form uses. */
import { useCallback, useMemo, useState } from "preact/hooks";
import { useServices } from "../../app/providers/ServicesContext";
import { CATALOG, searchCatalog, type CatalogMatch } from "../../domain/catalog/catalog";
import { describeError } from "../../domain/errors/describeError";
import { normalizeFeedUrl } from "../../domain/url/normalizeFeedUrl";
import { subscribeToFeed } from "../../services/subscribeToFeed";
import { ExplorePanel, type ExploreFeedItem } from "../components/ExplorePanel";

export interface ExploreContainerProps {
  /** Ids of the feeds already in the library. */
  readonly subscribedIds: ReadonlySet<string>;
  /** Topic to start on, when the reader arrived asking for one. */
  readonly initialTopic?: string;
  readonly onSubscribed?: (feedId: string) => void;
}

export function ExploreContainer({
  subscribedIds,
  initialTopic,
  onSubscribed,
}: ExploreContainerProps) {
  const services = useServices();
  const [topicName, setTopicName] = useState(initialTopic);
  const topic = CATALOG.find(({ name }) => name === topicName) ?? CATALOG[0];
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const matches = useMemo(
    () => (searching ? searchCatalog(query) : topic.feeds.map((feed) => ({ feed, topic }))),
    [searching, query, topic],
  );
  /** By URL: being added, or the reason it could not be. */
  const [attempts, setAttempts] = useState<
    Readonly<Record<string, "adding" | { error: string } | undefined>>
  >({});

  const handleSubscribe = useCallback(
    ({ feed: { title, url }, topic: { name: folder } }: CatalogMatch) => {
      const finish = (error?: string) =>
        setAttempts((current) => ({
          ...current,
          [url]: error === undefined ? undefined : { error },
        }));
      setAttempts((current) => ({ ...current, [url]: "adding" }));
      // The topic becomes the feed's collection, so ten clicks leave an ordered
      // sidebar instead of a pile.
      subscribeToFeed(services, { url, title, folder })
        .then((result) => {
          if (result.status === "subscribed") onSubscribed?.(result.feed.id);
          // Added in another tab: the library shown here is behind.
          if (result.status === "duplicate") onSubscribed?.(result.existing.id);
          finish("message" in result ? result.message : undefined);
        })
        .catch((error: unknown) => finish(describeError(error)));
    },
    [services, onSubscribed],
  );

  const feeds = useMemo(
    () =>
      matches.map((match): ExploreFeedItem => {
        const attempt = attempts[match.feed.url];
        if (subscribedIds.has(normalizeFeedUrl(match.feed.url))) {
          return { ...match, state: "added" };
        }
        if (attempt === "adding") return { ...match, state: "adding" };
        return { ...match, state: "available", errorMessage: attempt?.error };
      }),
    [matches, attempts, subscribedIds],
  );

  return (
    <ExplorePanel
      topics={CATALOG}
      topic={searching ? undefined : topic}
      query={query}
      feeds={feeds}
      onQueryChange={setQuery}
      onSelectTopic={(name) => {
        setTopicName(name);
        setQuery("");
      }}
      onSubscribe={handleSubscribe}
    />
  );
}
