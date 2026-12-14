/**
 * Persists checkout / reservation idempotency keys in sessionStorage keyed by
 * request fingerprint so accidental page refreshes or network retries reuse the
 * exact same idempotency key instead of spawning duplicate checkout attempts.
 */
const MAX_ATTEMPT_AGE_MS = 15 * 60 * 1000;

export const CHECKOUT_IDEMPOTENCY_STORAGE_KEY = "mylawatan:checkout:attempt";
export const EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY = "mylawatan:event-reserve:attempt";

type StoredAttempt = {
  fingerprint: string;
  idempotencyKey: string;
  createdAt: number;
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function writeAttempt(storageKey: string, fingerprint: string, now = Date.now()): string {
  const next: StoredAttempt = {
    fingerprint,
    idempotencyKey: generateIdempotencyKey(),
    createdAt: now,
  };
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Best-effort persistence in private/restricted browsers.
  }
  return next.idempotencyKey;
}

export function getOrCreateClientIdempotencyKey(storageKey: string, fingerprint: string): string {
  const now = Date.now();
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAttempt>;
      if (
        parsed.fingerprint === fingerprint
        && typeof parsed.idempotencyKey === "string"
        && parsed.idempotencyKey.length >= 16
        && typeof parsed.createdAt === "number"
        && now - parsed.createdAt < MAX_ATTEMPT_AGE_MS
      ) {
        return parsed.idempotencyKey;
      }
    }
  } catch {
    // Ignore storage read failures in private/restricted browsers.
  }

  return writeAttempt(storageKey, fingerprint, now);
}

/** Forces a brand-new idempotency key (e.g., after a prior checkout closed/expired). */
export function rotateClientIdempotencyKey(storageKey: string, fingerprint: string): string {
  return writeAttempt(storageKey, fingerprint);
}

export function clearClientIdempotencyKey(storageKey: string): void {
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Ignore storage failures.
  }
}

export function clearAllCheckoutIdempotencyKeys(): void {
  clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
  clearClientIdempotencyKey(EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY);
}
