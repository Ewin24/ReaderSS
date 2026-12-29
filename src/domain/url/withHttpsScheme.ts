/** A host with at least one dot, an optional port, then a path or the end. */
const BARE_ADDRESS = /^[^\s/:?#@]+\.[^\s/:?#@]+(?::\d+)?(?:[/?#]\S*)?$/;

/** Completes an address typed the way people type them (`example.com`).
 * Anything else is returned as it came, for the URL check to judge. */
export function withHttpsScheme(input: string): string {
  const trimmed = input.trim();
  return BARE_ADDRESS.test(trimmed) ? `https://${trimmed}` : input;
}
