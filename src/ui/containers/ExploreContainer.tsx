/** Binds `ExplorePanel` to the catalog and to the same subscribe service the
 * add-feed form uses. */
import { useCallback, useMemo, useState } from "preact/hooks";
import { useServices } from "../../app/providers/ServicesContext";
import { CATALOG } from "../../domain/catalog/catalog";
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
  /** By URL: being added, or the reason it could not be. */
  const [attempts, setAttempts] = useState<
    Readonly<Record<string, "adding" | { error: string } | undefined>>
  >({});

  const handleSubscribe = useCallback(
    (url: string) => {
      const finish = (error?: string) =>
        setAttempts((current) => ({
          ...current,
          [url]: error === undefined ? undefined : { error },
        }));
      setAttempts((current) => ({ ...current, [url]: "adding" }));
      // The topic becomes the feed's collection, so ten clicks leave an ordered
      // sidebar instead of a pile.
      subscribeToFeed(services, { url, folder: topic.name })
        .then((result) => {
          if (result.status === "subscribed") onSubscribed?.(result.feed.id);
          // Added in another tab: the library shown here is behind.
          if (result.status === "duplicate") onSubscribed?.(result.existing.id);
          finish("message" in result ? result.message : undefined);
        })
        .catch((error: unknown) => finish(describeError(error)));
    },
    [services, topic, onSubscribed],
  );

  const feeds = useMemo(
    () =>
      topic.feeds.map(({ title, url }): ExploreFeedItem => {
        const attempt = attempts[url];
        if (subscribedIds.has(normalizeFeedUrl(url))) return { title, url, state: "added" };
        if (attempt === "adding") return { title, url, state: "adding" };
        return { title, url, state: "available", errorMessage: attempt?.error };
      }),
    [topic, attempts, subscribedIds],
  );

  return (
    <ExplorePanel
      topics={CATALOG}
      topic={topic}
      feeds={feeds}
      onSelectTopic={setTopicName}
      onSubscribe={handleSubscribe}
    />
  );
}
