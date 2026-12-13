const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 10;
const MAX_TRACKED_USERS = 1_000;
const requestsByUser = new Map<string, number[]>();

export function consumeTripNameSuggestionRateLimit(userId: string, now = Date.now()) {
  const recent = (requestsByUser.get(userId) ?? [])
    .filter((timestamp) => timestamp > now - RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    requestsByUser.set(userId, recent);
    return false;
  }
  recent.push(now);
  if (!requestsByUser.has(userId) && requestsByUser.size >= MAX_TRACKED_USERS) {
    const oldestUserId = requestsByUser.keys().next().value;
    if (oldestUserId) requestsByUser.delete(oldestUserId);
  }
  requestsByUser.set(userId, recent);
  return true;
}

export function __resetTripNameSuggestionRouteStateForTests() {
  requestsByUser.clear();
}
