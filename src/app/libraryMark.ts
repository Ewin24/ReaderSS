/** Tells the landing page (`public/enter.js`), before it paints, whether there is
 * a library to go straight to: one with feeds, not merely an app once opened. */
const KEY = "readerss:entered";

export function markLibrary(hasFeeds: boolean): void {
  try {
    if (hasFeeds) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the landing page asks the database instead.
  }
}
