/**
 * Single-key shortcuts. They never fire while something is being typed, with a
 * modifier held (those belong to the browser), or on a held-down key.
 *
 * They can be turned off in the settings: with a screen reader or speech input,
 * single letters are easily pressed by accident (WCAG 2.1.4).
 */
import { useEffect, useRef } from "preact/hooks";

const TYPING = "input, textarea, select, [contenteditable]";

export function useShortcuts(enabled: boolean, actions: Readonly<Record<string, () => void>>) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (!enabled) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(TYPING)) return;
      const key = event.key.toLowerCase();
      if (!Object.hasOwn(actionsRef.current, key)) return;
      event.preventDefault();
      actionsRef.current[key]();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [enabled]);
}
