/**
 * Behaviour of the landing page. The page is plain HTML and reads fine without
 * this: the script only makes the sample reader playable and starts the scenes
 * when they are scrolled to.
 */
/** `DB_NAME` of the store, repeated so this page does not load the store. */
export const DATABASE_NAME = "readerss";

/** How many feeds are stored, without creating the database for a newcomer. */
async function countFeeds(): Promise<number> {
  const databases = await indexedDB.databases();
  if (!databases.some(({ name }) => name === DATABASE_NAME)) return 0;
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE_NAME);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      try {
        const counting = db.transaction("feeds").objectStore("feeds").count();
        counting.onsuccess = () => resolve(counting.result);
        counting.onerror = () => reject(counting.error);
      } catch (error) {
        reject(error);
      } finally {
        // Waits for the count; left open it could block the app's upgrades.
        db.close();
      }
    };
  });
}

/** `public/enter.js` sends returning readers in. This covers those whose library
 * is older than its mark. */
export async function enterIfKnown(go = (url: string) => location.replace(url)): Promise<void> {
  if (location.hash === "#about") return;
  try {
    if ((await countFeeds()) > 0) go("/app/");
  } catch {
    // Not supported, or storage is blocked: the page's own button is there.
  }
}

export function startDemo(root: Document): void {
  const rows = [...root.querySelectorAll<HTMLElement>(".demo__row")];
  const part = (name: string) => root.querySelector<HTMLElement>(`.demo__pane [data-${name}]`)!;
  const demo = root.querySelector(".demo")!;
  let current = 0;

  function open(index: number) {
    const row = rows[index];
    if (row === undefined) return;
    current = index;
    rows.forEach((other) => other.toggleAttribute("aria-current", false));
    row.setAttribute("aria-current", "true");
    row.classList.add("is-read");
    part("title").textContent = row.querySelector(".demo__title")!.textContent;
    part("site").textContent = row.querySelector(".demo__site")!.textContent;
    part("body").textContent = row.nextElementSibling!.textContent!.trim();
  }

  const actions: Record<string, () => void> = {
    j: () => open(current + 1),
    k: () => open(current - 1),
    s: () => void rows[current].classList.toggle("is-starred"),
    m: () => void rows[current].classList.toggle("is-read"),
  };
  function press(key: string) {
    actions[key]();
    const button = root.querySelector(`[data-key="${key}"]`);
    button?.classList.add("is-pressed");
    setTimeout(() => button?.classList.remove("is-pressed"), 160);
  }

  rows.forEach((row, index) => row.addEventListener("click", () => open(index)));
  root.querySelectorAll<HTMLElement>("[data-key]").forEach((button) => {
    button.addEventListener("click", () => press(button.dataset.key!));
  });
  root.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    // Only while the sample is in use (WCAG 2.1.4): there is no setting here to
    // turn single letters off.
    if (!demo.contains(root.activeElement) && !demo.matches(":hover")) return;
    const key = event.key.toLowerCase();
    if (Object.hasOwn(actions, key)) press(key);
  });

  const noise = root.querySelector<HTMLElement>("[data-noise]")!;
  noise.addEventListener("click", () => {
    root.documentElement.dataset.chosen = "true";
    const noisy = root.documentElement.classList.toggle("noisy");
    noise.setAttribute("aria-pressed", String(noisy));
  });

  open(0);
}

export function startReveals(root: Document): void {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        target.classList.add("is-in");
        observer.unobserve(target);
      }
    },
    { threshold: 0.35 },
  );
  root.querySelectorAll("[data-reveal]").forEach((element) => observer.observe(element));
}
