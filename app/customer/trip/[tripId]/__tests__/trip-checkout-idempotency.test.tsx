import { describe, expect, it, vi } from "vitest";
import {
  clearTripCheckoutAttempt,
  getTripCheckoutAttempt,
  TRIP_CHECKOUT_RECEIPT_RETENTION_MS,
} from "@/lib/customer/trip-checkout-idempotency";

class MemoryStorage implements Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }

  removeItem(key: string) {
    this.values.delete(key);
  }
}

describe("Trip Planner checkout idempotency keys", () => {
  it("reuses the same line key when a response is lost after the server commits", async () => {
    const storage = new MemoryStorage();
    const committedKeys = new Set<string>();
    const requestKeys: string[] = [];
    const addItem = vi.fn(async (_line: { productId: string }, key: string) => {
      requestKeys.push(key);
      if (!committedKeys.has(key)) committedKeys.add(key);
      if (requestKeys.length === 1) throw new Error("response_lost_after_commit");
      return key;
    });

    const first = getTripCheckoutAttempt(storage, "trip-1", 1, 1000);
    if (first.status !== "ready") throw new Error("expected a new attempt");
    await expect(addItem({ productId: "place-1" }, first.attempt.lineKeys[0])).rejects.toThrow("response_lost_after_commit");

    const retry = getTripCheckoutAttempt(storage, "trip-1", 1, 2000);
    if (retry.status !== "ready") throw new Error("expected the unresolved attempt");
    await addItem({ productId: "place-1" }, retry.attempt.lineKeys[0]);

    expect(requestKeys[1]).toBe(requestKeys[0]);
    expect(committedKeys.size).toBe(1);
  });

  it("creates fresh keys after a confirmed attempt and clears only that attempt", () => {
    const storage = new MemoryStorage();
    const first = getTripCheckoutAttempt(storage, "trip-1", 2, 1000);
    if (first.status !== "ready") throw new Error("expected a new attempt");
    clearTripCheckoutAttempt(storage, "trip-1", first.attempt.attemptId);

    const next = getTripCheckoutAttempt(storage, "trip-1", 2, 2000);
    if (next.status !== "ready") throw new Error("expected a new attempt after confirmation");

    expect(next.attempt.attemptId).not.toBe(first.attempt.attemptId);
    expect(next.attempt.lineKeys).not.toEqual(first.attempt.lineKeys);
  });

  it("requires a fresh cart read after the receipt retention window", () => {
    const storage = new MemoryStorage();
    const first = getTripCheckoutAttempt(storage, "trip-1", 1, 1000);
    if (first.status !== "ready") throw new Error("expected a new attempt");

    expect(getTripCheckoutAttempt(
      storage,
      "trip-1",
      1,
      1000 + TRIP_CHECKOUT_RECEIPT_RETENTION_MS,
    )).toMatchObject({ status: "expired" });
    expect(storage.getItem("trip-checkout:trip-1")).not.toBeNull();
  });

  it("returns changed when the unresolved trip line count changes", () => {
    const storage = new MemoryStorage();
    const initial = getTripCheckoutAttempt(storage, "trip-1", 1, 1000);
    expect(initial.status).toBe("ready");

    expect(getTripCheckoutAttempt(storage, "trip-1", 2, 2000)).toMatchObject({
      status: "changed",
      attemptId: initial.status === "ready" ? initial.attempt.attemptId : "",
    });
  });
});
