/**
 * Closes an open floating panel on Escape or on a press outside it. Escape
 * returns focus to the control that opened it, so a keyboard user is not left
 * inside something that just disappeared.
 */
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

export function useDismissable(
  open: boolean,
  close: () => void,
  panelRef: RefObject<HTMLElement>,
  toggleRef: RefObject<HTMLElement>,
): void {
  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      close();
      toggleRef.current?.focus();
    }
    function handlePointerDown(event: Event) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || toggleRef.current?.contains(target)) return;
      close();
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open, close, panelRef, toggleRef]);
}
