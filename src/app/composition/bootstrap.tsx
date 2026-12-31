/**
 * Composition-root bootstrap, split out of `main.tsx` so it is independently
 * testable under jsdom (`src/main.tsx` itself lives outside every Vitest
 * project's `include` glob -- see `vite.config.ts`'s `app` project, scoped
 * to `src/{adapters,services,ui,app,styles}/**`).
 *
 * `buildServices()` opens the real IndexedDB database before the first
 * `render()`. If it rejects --
 * `adapters/store/schema.ts`'s own `DatabaseBlockedError`/timeout (added to
 * fix a two-tab hang) is one real path there, Safari private browsing is
 * another -- there was previously no `.catch()` anywhere and no component
 * tree for `<ErrorBoundary>` to protect yet (it only catches errors during
 * rendering, not a rejection that happens before rendering starts). The
 * result was a permanently blank page with a console message the user would
 * never see.
 *
 * `bootstrapApp` closes that gap: it never lets the rejection propagate
 * uncaught, and on failure it renders a visible, actionable message directly
 * into the root element via plain DOM APIs (`textContent`/`appendChild`),
 * bypassing Preact entirely since no component tree exists to catch into.
 */
import { render } from "preact";
import { App } from "../App";
import { ErrorBoundary } from "../ErrorBoundary";
import { ServicesProvider } from "../providers/ServicesContext";
import { SettingsProvider } from "../providers/SettingsProvider";
import { SanitizerContext } from "../../ui/components/SafeHtml";
import { describeError } from "../../domain/errors/describeError";
import { loadVisualSettings } from "../../services/visualSettings";
import { markLibrary } from "../libraryMark";
import { buildServices } from "./buildServices";

/** The topic in `/app/#explore=Space`, a link from the landing page; its other
 * links are a bare `#explore`. Used up, so a reload does not open it again. */
export function takeExploreTopic(): string | undefined {
  if (!location.hash.startsWith("#explore")) return undefined;
  const topic = new URLSearchParams(location.hash.slice(1)).get("explore") ?? undefined;
  history.replaceState(null, "", location.pathname);
  return topic;
}

/**
 * Renders a startup-failure fallback directly into `root`, replacing
 * whatever it currently contains. Built with `createElement`/`textContent`
 * (raw-HTML sinks are banned repo-wide outside `SafeHtml.tsx` by
 * `eslint.config.js` and enforced independently by
 * `rawHtmlSinkGuard.test.ts`) since the failure message and the error's own
 * text both need to reach the DOM as plain text, not markup.
 */
export function renderStartupFailure(root: HTMLElement, error: unknown): void {
  root.replaceChildren();

  const container = document.createElement("div");
  container.className = "app-error app-error--startup";
  container.setAttribute("role", "alert");

  const heading = document.createElement("h1");
  heading.textContent = "ReaderSS could not start";
  container.appendChild(heading);

  const explanation = document.createElement("p");
  explanation.textContent =
    "Local storage could not be opened, so your saved articles are not available right now.";
  container.appendChild(explanation);

  const detail = document.createElement("p");
  detail.className = "app-error__detail";
  detail.textContent = describeError(error);
  container.appendChild(detail);

  const actionsIntro = document.createElement("p");
  actionsIntro.textContent = "Things you can try:";
  container.appendChild(actionsIntro);

  const actions = document.createElement("ul");
  for (const action of [
    "Reload this page.",
    "Check that private browsing and storage are allowed for this site.",
    "Close other open tabs of this app, then reload.",
  ]) {
    const item = document.createElement("li");
    item.textContent = action;
    actions.appendChild(item);
  }
  container.appendChild(actions);

  root.appendChild(container);
}

/**
 * Builds the real production services and mounts `<App>`, or -- if that
 * fails -- renders `renderStartupFailure` into the same root instead. Never
 * rejects: `main.tsx` can call this with `void bootstrapApp(root)` and rely
 * on it to always leave the root element with visible content.
 *
 * With no feeds there is nothing to read, so it leaves for the landing page
 * instead, unless the visitor comes from there to pick some.
 */
export async function bootstrapApp(
  root: HTMLElement,
  leave = (url: string) => location.replace(url),
): Promise<void> {
  try {
    const { services, sanitize } = await buildServices();
    if (!location.hash.startsWith("#explore")) {
      const feeds = await services.localStore.listFeeds();
      if (feeds.length === 0) {
        // First, or the landing page would send the visitor back.
        markLibrary(false);
        leave("/");
        return;
      }
    }
    // Before the first render, so the app never paints in the default theme and
    // then jumps to the saved one. Never rejects: a bad record means defaults.
    const initialSettings = await loadVisualSettings(services);

    const exploreTopic = takeExploreTopic();

    render(
      <ErrorBoundary>
        <ServicesProvider services={services}>
          <SettingsProvider initialSettings={initialSettings}>
            <SanitizerContext.Provider value={sanitize}>
              <App autoRefresh exploreTopic={exploreTopic} />
            </SanitizerContext.Provider>
          </SettingsProvider>
        </ServicesProvider>
      </ErrorBoundary>,
      root,
    );
  } catch (error) {
    console.error("ReaderSS: failed to start.", error);
    renderStartupFailure(root, error);
  }
}
