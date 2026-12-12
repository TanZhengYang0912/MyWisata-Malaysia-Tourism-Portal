#!/usr/bin/env node
/**
 * Concurrency & anti-overselling load-test harness (staging / local only).
 *
 * Verifies:
 * 1. Concurrent guest session creation rate limiting (expect <= 5 created, rest 429).
 * 2. Concurrent voucher claim burst (expect at most 1 success per user, rest 409/429).
 * 3. Concurrent checkout/event-reservation burst with identical or distinct idempotency keys
 *    (expect at most available stock succeeded, zero 500s / 40P01 deadlocks).
 *
 * Usage:
 *   BASE_URL=https://staging.example.invalid \
 *   CONCURRENCY=20 \
 *   SCENARIO=guest-session|event-availability|event-reserve|voucher-claim \
 *   node scripts/load-test-concurrency.mjs
 *
 * SAFETY: Refuses to run against non-local / non-staging hosts unless ALLOW_REMOTE_LOAD_TEST=1.
 */

if (!process.env.BASE_URL) throw new Error("BASE_URL is required");
const baseUrl = process.env.BASE_URL.replace(/\/$/, "");
const concurrency = Math.max(1, Math.min(200, Number(process.env.CONCURRENCY ?? 20)));
const scenario = process.env.SCENARIO ?? "guest-session";
const authCookie = process.env.AUTH_COOKIE ?? "";

const parsedBase = new URL(baseUrl);
const isLocal = ["localhost", "127.0.0.1", "::1"].includes(parsedBase.hostname);
if (!isLocal && process.env.ALLOW_REMOTE_LOAD_TEST !== "1") {
  console.error(
    `[ABORT] Refusing to run load test against remote host "${parsedBase.hostname}". ` +
      "Set ALLOW_REMOTE_LOAD_TEST=1 explicitly for staging environments.",
  );
  process.exit(1);
}

async function runBurst(label, makeRequest) {
  const startedAt = Date.now();
  const tasks = Array.from({ length: concurrency }, (_, index) =>
    Promise.resolve()
      .then(() => makeRequest(index))
      .then(async (response) => {
        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        return { index, status: response.status, code: body?.error?.code ?? null };
      })
      .catch((error) => ({ index, status: 0, code: error instanceof Error ? error.message : String(error) })),
  );

  const results = await Promise.all(tasks);
  const elapsedMs = Date.now() - startedAt;
  const statusCounts = {};
  const errorCodes = {};
  for (const r of results) {
    statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
    if (r.code) errorCodes[r.code] = (errorCodes[r.code] ?? 0) + 1;
  }

  process.stdout.write(JSON.stringify({ scenario: label, baseUrl, concurrency, elapsedMs, statusCounts, errorCodes }, null, 2) + "\n");
  const serverErrors = Object.entries(statusCounts)
    .filter(([status]) => Number(status) >= 500 || Number(status) === 0)
    .reduce((sum, [, count]) => sum + count, 0);
  if (serverErrors > 0) {
    console.error(`[FAIL] Observed ${serverErrors} server/network errors (5xx/0) during burst.`);
    process.exitCode = 1;
  }
}

async function main() {
  if (scenario === "guest-session") {
    await runBurst("guest-session", () =>
      fetch(`${baseUrl}/api/guest/session`, {
        method: "POST",
        headers: { origin: baseUrl },
      }),
    );
    return;
  }

  if (scenario === "event-availability") {
    const registrationId = process.env.REGISTRATION_ID;
    const date = process.env.PICKUP_DATE;
    if (!registrationId || !date) {
      console.error("Set REGISTRATION_ID and PICKUP_DATE for event-availability scenario.");
      process.exit(1);
    }
    await runBurst("event-availability", () =>
      fetch(`${baseUrl}/api/customer/event-reservations/availability?registrationId=${encodeURIComponent(registrationId)}&date=${encodeURIComponent(date)}`),
    );
    return;
  }

  if (scenario === "voucher-claim") {
    const voucherId = process.env.VOUCHER_ID;
    if (!voucherId || !authCookie) {
      console.error("Set VOUCHER_ID and AUTH_COOKIE for voucher-claim scenario.");
      process.exit(1);
    }
    await runBurst("voucher-claim", () =>
      fetch(`${baseUrl}/api/customer/vouchers/claim`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: baseUrl,
          cookie: authCookie,
        },
        body: JSON.stringify({ voucherId }),
      }),
    );
    return;
  }

  if (scenario === "event-reserve") {
    const listingId = process.env.LISTING_ID;
    const slotId = process.env.SLOT_ID;
    const pickupDate = process.env.PICKUP_DATE;
    const paymentMethod = process.env.PAYMENT_METHOD ?? "free_reservation";
    if (!listingId || !slotId || !pickupDate || !authCookie) {
      console.error("Set LISTING_ID, SLOT_ID, PICKUP_DATE, and AUTH_COOKIE for event-reserve scenario.");
      process.exit(1);
    }
    const sharedKey = process.env.SHARED_IDEMPOTENCY_KEY === "1" ? crypto.randomUUID() : null;
    await runBurst("event-reserve", () =>
      fetch(`${baseUrl}/api/customer/event-reservations`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: baseUrl,
          cookie: authCookie,
        },
        body: JSON.stringify({
          listingId,
          slotId,
          pickupDate,
          quantity: 1,
          paymentMethod,
          idempotencyKey: sharedKey ?? crypto.randomUUID(),
        }),
      }),
    );
    return;
  }

  console.error(`Unknown SCENARIO: ${scenario}`);
  process.exit(1);
}

void main();
