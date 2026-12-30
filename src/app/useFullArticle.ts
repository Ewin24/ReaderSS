import { useEffect, useState } from "preact/hooks";
import { looksLikeSummary } from "../domain/article/fullArticle";
import { toSafeHref } from "../domain/url/safeUrl";
import { fetchFullArticle } from "../services/fetchFullArticle";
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

  const wantedId =
    enabled &&
    entry !== null &&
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
      fetchFullArticle(services, wantedId)
        // A store that cannot keep it: the summary is what there is.
        .catch(() => "failed" as const)
        .then((result) => {
          if (result === "saved") onSaved(wantedId);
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
