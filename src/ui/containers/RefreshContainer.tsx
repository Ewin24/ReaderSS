/**
 * Refresh control invoking the real `refreshFeeds` service. `Services` is
 * structurally a `RefreshFeedsDeps`, so it is passed straight through, the
 * same pattern every other container uses.
 *
 * Per-feed failures render through the existing `RefreshErrorChip` -- ONE
 * chip per failed feed, never one aggregated message, for per-feed error
 * isolation on a partial refresh failure. A failed
 * outcome's `FeedRefreshOutcome` carries only the `feedId`, not the feed's
 * title, so each failing feed's title is looked up with a targeted
 * `getFeed` call after the batch settles, rather than loading every feed up
 * front only to discard the successful ones.
 */
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { useServices } from "../../app/providers/ServicesContext";
import type { Feed } from "../../domain/models/Feed";
import { listStaleFeeds, refreshFeeds } from "../../services/refreshFeeds";
import { describeError } from "../../domain/errors/describeError";
import { RefreshErrorChip } from "../components/RefreshErrorChip";

/** How old a feed has to be to be refreshed without being asked. */
const AUTO_REFRESH_AGE_MS = 30 * 60 * 1000;

export interface RefreshContainerProps {
  /** Also refresh on open, on coming back to the app or online, only the feeds that
   * have not been checked for a while. */
  autoRefresh?: boolean;
  /** Called after a refresh pass completes, successful or not, so a parent
   * can reload the data it owns (e.g. the currently displayed entry list
   * and the sidebar's unread counts). */
  onRefreshed?: () => void;
}

interface FailedFeed {
  readonly feedId: string;
  readonly feedTitle: string;
  readonly errorMessage: string;
}

export function RefreshContainer({ autoRefresh = false, onRefreshed }: RefreshContainerProps) {
  const services = useServices();
  const [refreshing, setRefreshing] = useState(false);
  const [failedFeeds, setFailedFeeds] = useState<readonly FailedFeed[]>([]);

  /** One pass at a time, whoever asked for it. */
  const runningRef = useRef(false);

  const refresh = useCallback(
    async (only?: readonly Feed[]) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setRefreshing(true);
      try {
        const result = await refreshFeeds(services, only);
        // With no connection an automatic pass says so once, not once per feed.
        const reached = only
          ? result.outcomes.filter((outcome) => !outcome.notReached)
          : result.outcomes;
        const failed = reached.filter((outcome) => outcome.status === "failed");
        const withTitles = await Promise.all(
          failed.map(async (outcome) => {
            const feed = await services.localStore.getFeed(outcome.feedId);
            return {
              feedId: outcome.feedId,
              feedTitle: feed?.title ?? outcome.feedId,
              errorMessage: outcome.errorMessage ?? "Refresh failed for an unknown reason.",
            };
          }),
        );
        if (reached.length < result.outcomes.length) {
          withTitles.push({
            feedId: "refresh",
            feedTitle: "Refresh",
            errorMessage: "Could not connect. It will try again when you come back.",
          });
        }
        // A partial pass says nothing about the feeds it did not reach, unless
        // they are no longer subscribed.
        const keep = new Set(
          only ? (await services.localStore.listFeeds()).map((feed) => feed.id) : [],
        );
        for (const outcome of reached) keep.delete(outcome.feedId);
        setFailedFeeds((current) => [
          ...current.filter((failed) => keep.has(failed.feedId)),
          ...withTitles,
        ]);
      } catch (error) {
        setFailedFeeds([
          { feedId: "refresh", feedTitle: "Refresh", errorMessage: describeError(error) },
        ]);
      } finally {
        runningRef.current = false;
        setRefreshing(false);
        onRefreshed?.();
      }
    },
    [services, onRefreshed],
  );

  useEffect(() => {
    if (!autoRefresh) return;
    function refreshStale() {
      // Offline, every feed would fail and be marked as checked.
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      listStaleFeeds(services, AUTO_REFRESH_AGE_MS)
        .then((stale) => (stale.length > 0 ? refresh(stale) : undefined))
        // Nobody asked for this pass; the Refresh button reports the same problem.
        .catch(() => {});
    }
    refreshStale();
    document.addEventListener("visibilitychange", refreshStale);
    window.addEventListener("online", refreshStale);
    return () => {
      document.removeEventListener("visibilitychange", refreshStale);
      window.removeEventListener("online", refreshStale);
    };
  }, [autoRefresh, services, refresh]);

  return (
    <div class="refresh-container">
      <button
        type="button"
        class="btn refresh-container__button"
        aria-busy={refreshing}
        disabled={refreshing}
        onClick={() => void refresh()}
      >
        {refreshing ? "Refreshing…" : "Refresh"}
      </button>
      {failedFeeds.map((failed) => (
        <RefreshErrorChip
          key={failed.feedId}
          feedTitle={failed.feedTitle}
          errorMessage={failed.errorMessage}
        />
      ))}
    </div>
  );
}
