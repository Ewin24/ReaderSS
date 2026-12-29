/**
 * The current page of a paginated list or document, remembered per key: go to
 * another feed (or article) and come back, and you land on the page you left.
 *
 * The page is DERIVED from the key on every render, so there is no reset
 * effect to keep in step with whatever is on screen. A remembered page beyond
 * the end (the list got shorter) is clamped, never shown empty.
 *
 * Session-scoped and in-memory on purpose: a page NUMBER only means something
 * against the list it was taken from, and a reload rebuilds that list.
 */
import { useCallback, useState } from "preact/hooks";
import { clampPage } from "../domain/visual/pagination";

export function usePageMemory(
  key: string | null,
  pageCount: number,
): readonly [page: number, goTo: (page: number) => void] {
  const [pages, setPages] = useState<ReadonlyMap<string | null, number>>(() => new Map());

  const goTo = useCallback(
    (next: number) => {
      setPages((current) => new Map(current).set(key, clampPage(next, pageCount)));
    },
    [key, pageCount],
  );

  return [clampPage(pages.get(key) ?? 1, pageCount), goTo];
}
