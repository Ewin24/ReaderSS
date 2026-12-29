/* Runs before the landing page paints, so it is a plain blocking script.
 * Whoever already uses the app, or installed it, goes straight in; the app's
 * own link back here (#about) does not bounce. */
(function () {
  var root = document.documentElement;
  var entered = false;
  try {
    entered = localStorage.getItem("readerss:entered") === "1";
  } catch {
    // Storage blocked: show the page.
  }
  var installed = matchMedia("(display-mode: standalone)").matches;
  if (location.hash !== "#about" && (entered || installed)) {
    location.replace("/app/");
    return;
  }
  root.classList.add("js");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // The page opens on the noise and calms down by itself.
  root.classList.add("noisy");
  setTimeout(function () {
    // Unless the visitor has used the switch meanwhile.
    if (!root.dataset.chosen) root.classList.remove("noisy");
  }, 1500);
})();
