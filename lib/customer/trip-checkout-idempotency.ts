import { isDatabaseUuid } from "@/lib/validation/uuid";

export const TRIP_CHECKOUT_RECEIPT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export type TripCheckoutAttempt = {
  attemptId: string;
  lineKeys: string[];
  createdAt: number;
};

export type TripCheckoutAttemptState =
  | { status: "ready"; attempt: TripCheckoutAttempt }
  | { status: "expired"; attemptId: string }
  | { status: "changed"; attemptId: string };

type AttemptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storageKey(tripId: string) {
  return `trip-checkout:${tripId}`;
}

function parseAttempt(raw: string): TripCheckoutAttempt | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const attempt = value as Partial<TripCheckoutAttempt>;
    if (
      typeof attempt.attemptId !== "string"
      || !isDatabaseUuid(attempt.attemptId)
      || !Array.isArray(attempt.lineKeys)
      || !attempt.lineKeys.every(isDatabaseUuid)
      || typeof attempt.createdAt !== "number"
      || !Number.isFinite(attempt.createdAt)
    ) return null;
    return {
      attemptId: attempt.attemptId,
      lineKeys: [...attempt.lineKeys],
      createdAt: attempt.createdAt,
    };
  } catch {
    return null;
  }
}

export function getTripCheckoutAttempt(
  storage: AttemptStorage,
  tripId: string,
  lineCount: number,
  now = Date.now(),
): TripCheckoutAttemptState {
  if (!Number.isInteger(lineCount) || lineCount < 1) {
    throw new Error("trip_checkout_attempt_invalid_line_count");
  }

  const key = storageKey(tripId);
  const stored = storage.getItem(key);
  if (stored !== null) {
    const existing = parseAttempt(stored);
    if (!existing) throw new Error("trip_checkout_attempt_invalid");
    if (existing.lineKeys.length !== lineCount) {
      return { status: "changed", attemptId: existing.attemptId };
    }
    if (now - existing.createdAt >= TRIP_CHECKOUT_RECEIPT_RETENTION_MS) {
      return { status: "expired", attemptId: existing.attemptId };
    }
    return { status: "ready", attempt: existing };
  }

  const attempt: TripCheckoutAttempt = {
    attemptId: crypto.randomUUID(),
    lineKeys: Array.from({ length: lineCount }, () => crypto.randomUUID()),
    createdAt: now,
  };
  storage.setItem(key, JSON.stringify(attempt));
  return { status: "ready", attempt };
}

export function clearTripCheckoutAttempt(storage: AttemptStorage, tripId: string, attemptId: string) {
  const key = storageKey(tripId);
  const stored = storage.getItem(key);
  if (stored === null) return;
  const existing = parseAttempt(stored);
  if (existing?.attemptId === attemptId) storage.removeItem(key);
}
