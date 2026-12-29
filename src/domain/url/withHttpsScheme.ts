/** A host with at least one dot, an optional port, then a path or the end. */
const BARE_ADDRESS = /^[^\s/:?#@]+\.[^\s/:?#@]+(?::\d+)?(?:[/?#]\S*)?$/;

/** Longer than any real address; keeps the pattern away from a huge paste. */
const MAX_LENGTH = 2048;

/** Completes an address typed the way people type them (`example.com`).
 * Anything else is returned as it came, for the URL check to judge. */
export function withHttpsScheme(input: string): string {
  const trimmed = input.trim();
  return trimmed.length <= MAX_LENGTH && BARE_ADDRESS.test(trimmed) ? `https://${trimmed}` : input;
}
