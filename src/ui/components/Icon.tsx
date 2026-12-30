/** Inline stroke icons: they follow `currentColor`, unlike emoji, which every
 * system draws in its own colors and which vanish on a dark theme. */
const PATHS = {
  note: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  folder: "M3 6.5h6l2 2.5h10v9.5H3z",
  trash: "M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
