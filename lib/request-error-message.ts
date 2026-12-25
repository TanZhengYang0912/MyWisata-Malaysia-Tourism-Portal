/**
 * Browsers report a lost connection (TypeError) or a refused device such as the camera (DOMException) with
 * English technical text, so people get the page's own wording instead.
 */
export function requestErrorMessage(error: unknown, fallback: string): string {
  const fromBrowser = error instanceof TypeError || (typeof DOMException !== "undefined" && error instanceof DOMException);
  return error instanceof Error && !fromBrowser && error.message ? error.message : fallback;
}
