/**
 * Asks the browser not to evict this app's data when the disk runs low. Called
 * after the reader has just stored something worth keeping, because some
 * browsers ask the user. Best effort: a refusal changes nothing.
 */
export function requestPersistentStorage(): void {
  // Missing on an insecure origin and in older browsers.
  void navigator.storage?.persist?.().catch(() => {});
}
