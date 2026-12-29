/**
 * Selections that are not a feed: every unread entry, or every starred one,
 * across the whole library. They share the selection slot with feed ids; a
 * feed id is always an http(s) URL, so the two can never collide.
 */
export const UNREAD_VIEW = "view:unread";
export const STARRED_VIEW = "view:starred";

export const VIEW_LABELS: Readonly<Record<string, string>> = {
  [UNREAD_VIEW]: "All unread",
  [STARRED_VIEW]: "Starred",
};
