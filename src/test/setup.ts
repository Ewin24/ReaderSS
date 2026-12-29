import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/preact";
import { afterEach } from "vitest";

// The default second is not enough on a busy CI machine. A passing test does not
// wait any longer for it.
configure({ asyncUtilTimeout: 4000 });

// jsdom does not implement matchMedia. This default (always non-matching)
// stub lets components call useMediaQuery without crashing; tests that
// exercise responsive behavior override window.matchMedia explicitly.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

afterEach(() => {
  cleanup();
  indexedDB.deleteDatabase("readerss");
});
