const SESSION_ENDED_EVENT = "mylawatan:session-ended";

/** Call when an API answers 401 although the page still shows a signed-in account. */
export function announceSessionEnded(): void {
  window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
}

export function onSessionEnded(listener: () => void): () => void {
  window.addEventListener(SESSION_ENDED_EVENT, listener);
  return () => window.removeEventListener(SESSION_ENDED_EVENT, listener);
}
