import { useEffect, useRef, useState } from "preact/hooks";
import { looksLikeSummary } from "../domain/article/fullArticle";
import { toSafeHref } from "../domain/url/safeUrl";
import { fetchFullArticle, type FetchFullArticleResult } from "../services/fetchFullArticle";
import { useServices } from "./providers/ServicesContext";
import type { AppEntry } from "./types";

/** Long enough to skip past articles with J and K without asking for each. */
const DELAY_MS = 300;

/**
 * Gets the full text of the open article when its feed only gives a summary.
 * Leaving the article does not stop it: the text is kept for the next visit.
 */
export function useFullArticle(
  entry: AppEntry | null,
  enabled: boolean,
  onSaved: (entryId: string) => void,
): "loading" | "failed" | null {
  const services = useServices();
  const [failedId, setFailedId] = useState<string | null>(null);
  const [settledId, setSettledId] = useState<string | null>(null);

  /** Asked for in this visit. One still running is joined, not repeated, and an
   * article whose page has nothing to add is not asked for again. */
  const requests = useRef(new Map<string, Promise<FetchFullArticleResult>>());
  const complete = useRef(new Set<string>());

  const wantedId =
    enabled &&
    entry !== null &&
    !complete.current.has(entry.id) &&
    !entry.article &&
    toSafeHref(entry.link) !== null &&
    looksLikeSummary(entry.content ?? entry.summary)
      ? entry.id
      : null;

  useEffect(() => {
    if (wantedId === null) return;
    let left = false;
    setFailedId(null);
    setSettledId(null);
    const timer = setTimeout(() => {
      let request = requests.current.get(wantedId);
      if (request === undefined) {
        request = fetchFullArticle(services, wantedId)
          // A store that cannot keep it: the summary is what there is.
          .catch(() => "failed" as const)
          .then((result) => {
            requests.current.delete(wantedId);
            if (result === "not-needed") complete.current.add(wantedId);
            if (result === "saved") onSaved(wantedId);
            return result;
          });
        requests.current.set(wantedId, request);
      }
      void request.then((result) => {
        if (left) return;
        setSettledId(wantedId);
        if (result === "failed") setFailedId(wantedId);
      });
    }, DELAY_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [services, wantedId, onSaved]);

  if (wantedId === null) return null;
  if (failedId === wantedId) return "failed";
  return settledId === wantedId ? null : "loading";
}
