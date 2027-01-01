import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reserveGuestRateLimit: vi.fn(),
  serviceRpc: vi.fn(),
  serviceFrom: vi.fn(),
  stripeCreate: vi.fn(),
  stripeRetrieve: vi.fn(),
  stripeExpire: vi.fn(),
  stripeConstructEvent: vi.fn(),
  processQueuedEventRefunds: vi.fn(),
  scheduleReceiptDelivery: vi.fn(),
  createGuestSession: vi.fn(),
}));

vi.mock("@/lib/checkout/guest-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/checkout/guest-session")>()),
  reserveGuestRateLimit: mocks.reserveGuestRateLimit,
  createGuestSession: mocks.createGuestSession,
}));

vi.mock("@/lib/supabase/service", () => ({
  createServiceClient: vi.fn(() => ({
    rpc: mocks.serviceRpc,
    from: mocks.serviceFrom,
  })),
}));

vi.mock("@/lib/stripe", () => ({
  stripe: {
    checkout: {
      sessions: {
        create: mocks.stripeCreate,
        retrieve: mocks.stripeRetrieve,
        expire: mocks.stripeExpire,
      },
    },
    webhooks: {
      constructEvent: mocks.stripeConstructEvent,
    },
  },
}));

vi.mock("@/lib/refunds/process-queued-event-refunds", () => ({
  processQueuedEventRefunds: mocks.processQueuedEventRefunds,
}));

vi.mock("@/lib/email/events", () => ({
  scheduleReceiptDelivery: mocks.scheduleReceiptDelivery,
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "stripe-signature": "t=1,v1=sig" })),
}));

import {
  CHECKOUT_IDEMPOTENCY_STORAGE_KEY,
  EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY,
  clearAllCheckoutIdempotencyKeys,
  clearClientIdempotencyKey,
  getOrCreateClientIdempotencyKey,
  rotateClientIdempotencyKey,
} from "@/lib/checkout/client-idempotency";
import { reserveSlidingWindowRateLimit } from "@/lib/rate-limit/sliding-window";
import { verifyTurnstileChallenge } from "@/lib/security/turnstile";
import { ToyyibPayProvider, formatToyyibPayExpiry } from "@/lib/payments/toyyibpay";
import { startCheckoutPayment } from "@/lib/checkout/start-payment";
import { POST as stripeWebhookPost } from "@/app/api/stripe/webhook/route";
import { POST as guestSessionPost } from "@/app/api/guest/session/route";

describe("Concurrency hardening unit suites", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    // startCheckoutPayment names the order on the Stripe page.
    mocks.serviceFrom.mockImplementation(() => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { display_id: "ORD-1" }, error: null }) };
      return chain;
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("client-idempotency helper", () => {
    it("reuses key for identical fingerprint, rotates explicitly on 409, and clears all checkout keys", () => {
      const store = new Map<string, string>();
      vi.stubGlobal("window", {
        sessionStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => { store.set(k, v); },
          removeItem: (k: string) => { store.delete(k); },
        },
      });

      const first = getOrCreateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, "fp-a");
      const second = getOrCreateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, "fp-a");
      expect(second).toBe(first);

      const rotated = rotateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, "fp-a");
      expect(rotated).not.toBe(first);
      expect(getOrCreateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, "fp-a")).toBe(rotated);

      getOrCreateClientIdempotencyKey(EVENT_RESERVE_IDEMPOTENCY_STORAGE_KEY, "fp-ev");
      clearAllCheckoutIdempotencyKeys();
      expect(store.size).toBe(0);

      const afterClear = getOrCreateClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, "fp-a");
      expect(afterClear).not.toBe(rotated);
      clearClientIdempotencyKey(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
      expect(store.has(CHECKOUT_IDEMPOTENCY_STORAGE_KEY)).toBe(false);
    });
  });

  describe("reserveSlidingWindowRateLimit", () => {
    it("falls back to PostgreSQL reserveGuestRateLimit when Upstash env vars are absent", async () => {
      mocks.reserveGuestRateLimit.mockResolvedValueOnce(true);
      const allowed = await reserveSlidingWindowRateLimit("checkout-user:u1", 25, 900);
      expect(allowed).toBe(true);
      expect(mocks.reserveGuestRateLimit).toHaveBeenCalledWith("checkout-user:u1", 25, 900);
    });

    it("executes atomic Lua EVAL on Upstash Redis REST and enforces count <= maximum", async () => {
      vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.upstash.test");
      vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "upstash-secret");
      let capturedBody = "";
      global.fetch = vi.fn().mockImplementationOnce(async (_url, init) => {
        capturedBody = String(init?.body ?? "");
        return new Response(JSON.stringify({ result: 3 }), { status: 200 });
      }) as typeof fetch;

      const allowed = await reserveSlidingWindowRateLimit("checkout-user:u1", 2, 900);
      expect(allowed).toBe(false);
      expect(JSON.parse(capturedBody)[0]).toBe("EVAL");
      expect(mocks.reserveGuestRateLimit).not.toHaveBeenCalled();
    });
  });

  describe("verifyTurnstileChallenge", () => {
    it("passes through when TURNSTILE_SECRET_KEY is absent or TURNSTILE_ENFORCE_TRANSACTIONS is not true", async () => {
      const noSecret = await verifyTurnstileChallenge(new Request("http://localhost/api/checkout/prepare"));
      expect(noSecret).toEqual({ ok: true });

      vi.stubEnv("TURNSTILE_SECRET_KEY", "turnstile-secret");
      const notEnforced = await verifyTurnstileChallenge(new Request("http://localhost/api/checkout/prepare"));
      expect(notEnforced).toEqual({ ok: true });
    });

    it("fails closed with 403 when TURNSTILE_SECRET_KEY and TURNSTILE_ENFORCE_TRANSACTIONS=true are set", async () => {
      vi.stubEnv("TURNSTILE_SECRET_KEY", "turnstile-secret");
      vi.stubEnv("TURNSTILE_ENFORCE_TRANSACTIONS", "true");
      const missing = await verifyTurnstileChallenge(new Request("http://localhost/api/checkout/prepare"));
      expect(missing).toMatchObject({ ok: false, code: "BOT_CHALLENGE_REQUIRED", status: 403 });

      global.fetch = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false }), { status: 200 }),
      ) as typeof fetch;
      const rejected = await verifyTurnstileChallenge(
        new Request("http://localhost/api/checkout/prepare", { headers: { "x-turnstile-token": "bad-token" } }),
      );
      expect(rejected).toMatchObject({ ok: false, code: "BOT_CHALLENGE_FAILED", status: 403 });
    });
  });

  describe("ToyyibPayProvider billExpiryDate", () => {
    it("formats midnight MYT as 00:xx:xx (never 24:xx:xx) and anchors to checkout expiresAt", async () => {
      // 2026-12-12T16:05:00Z === 2026-12-13 00:05:00 MYT (UTC+8)
      expect(formatToyyibPayExpiry(new Date("2026-12-12T16:05:00.000Z"))).toBe("13-12-2026 00:05:00");

      vi.stubEnv("TOYYIBPAY_ENV", "sandbox");
      vi.stubEnv("TOYYIBPAY_USER_SECRET_KEY", "secret-key");
      vi.stubEnv("TOYYIBPAY_CATEGORY_CODE", "cat123");

      let capturedBody = "";
      global.fetch = vi.fn().mockImplementationOnce(async (_url, init) => {
        capturedBody = String(init?.body ?? "");
        return new Response(JSON.stringify([{ BillCode: "AbCd1234" }]), { status: 200 });
      }) as typeof fetch;

      const futureMidnightMytUtc = new Date(Date.now() + 24 * 60 * 60 * 1000);
      futureMidnightMytUtc.setUTCHours(16, 5, 0, 0);
      const expectedFormatted = formatToyyibPayExpiry(futureMidnightMytUtc);

      const provider = new ToyyibPayProvider();
      await provider.createPayment({
        checkoutSessionId: "77777777-7777-4777-8777-777777777777",
        orderId: "88888888-8888-4888-8888-888888888888",
        amountSen: 5000,
        currency: "MYR",
        customer: { name: "Test Buyer", email: "buyer@example.com", phone: "+60123456789" },
        returnUrl: "https://mylawatan.example/customer/orders/88888888-8888-4888-8888-888888888888",
        callbackUrl: "https://mylawatan.example/api/payments/toyyibpay/callback",
        expiresAt: futureMidnightMytUtc.toISOString(),
      });

      const params = new URLSearchParams(capturedBody);
      expect(params.get("billExpiryDate")).toBe(expectedFormatted);
      expect(params.get("billExpiryDate")).toContain(" 00:05:00");
    });
  });

  describe("startCheckoutPayment Stripe state machine", () => {
    const CHECKOUT_ID = "77777777-7777-4777-8777-777777777777";
    const ORDER_ID = "88888888-8888-4888-8888-888888888888";
    const baseArgs = () => ({
      db: {} as Parameters<typeof startCheckoutPayment>[0]["db"],
      user: {
        subject: { kind: "account" as const, userId: "99999999-9999-4999-8999-999999999999" },
        contact: { email: "buyer@example.com", phone: null, name: "Buyer" },
      },
      request: new Request("http://localhost/api/checkout/prepare"),
      prepared: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: "pending_payment" },
      total: 50,
      plan: {
        paymentMethod: "stripe_card",
        walletSplit: false,
        walletReservation: false,
        isToyyibPay: false,
        simulatorProvider: null,
        checkoutProvider: "stripe" as const,
      },
    });

    it("reuses an already-created open Stripe session without creating a duplicate", async () => {
      vi.stubEnv("APP_URL", "http://localhost:3000");
      mocks.serviceRpc.mockResolvedValueOnce({
        data: {
          state: "created",
          checkout_session_id: CHECKOUT_ID,
          order_id: ORDER_ID,
          currency: "MYR",
          amount_sen: 5000,
          provider_payment_id: "cs_test_existing",
        },
        error: null,
      });
      mocks.stripeRetrieve.mockResolvedValueOnce({
        id: "cs_test_existing",
        status: "open",
        payment_status: "unpaid",
        url: "https://checkout.stripe.test/cs_test_existing",
      });

      const res = await startCheckoutPayment(baseArgs());
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        data: { stripeUrl: "https://checkout.stripe.test/cs_test_existing" },
      });
      expect(mocks.stripeCreate).not.toHaveBeenCalled();
    });

    it("answers a retried, already-paid wallet checkout without touching the wallet again", async () => {
      const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "checkout_terminal_conflict" } });
      const res = await startCheckoutPayment({
        ...baseArgs(),
        db: { rpc } as unknown as Parameters<typeof startCheckoutPayment>[0]["db"],
        prepared: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: "paid" },
        plan: { paymentMethod: "wallet", walletSplit: false, walletReservation: true, isToyyibPay: false, simulatorProvider: null, checkoutProvider: "platform_wallet" },
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ data: { order_id: ORDER_ID, status: "paid" } });
      expect(rpc).not.toHaveBeenCalled();
      expect(mocks.serviceRpc).not.toHaveBeenCalledWith("finalize_checkout", expect.anything());
    });

    it("passes DB-persisted provider_expires_at to Stripe and expires orphan session on checkout_terminal_conflict", async () => {
      vi.stubEnv("APP_URL", "http://localhost:3000");
      const persistedExpiry = Math.floor(Date.now() / 1000) + 35 * 60;
      mocks.serviceRpc
        .mockResolvedValueOnce({
          data: {
            state: "ready",
            checkout_session_id: CHECKOUT_ID,
            order_id: ORDER_ID,
            currency: "MYR",
            amount_sen: 5000,
            provider_payment_id: null,
            provider_expires_at: persistedExpiry,
          },
          error: null,
        })
        .mockResolvedValueOnce({
          data: null,
          error: { message: "checkout_terminal_conflict" },
        });
      mocks.stripeCreate.mockResolvedValueOnce({
        id: "cs_test_orphan_1",
        url: "https://checkout.stripe.test/cs_test_orphan_1",
      });
      mocks.stripeExpire.mockResolvedValueOnce({ id: "cs_test_orphan_1", status: "expired" });

      const res = await startCheckoutPayment(baseArgs());
      expect(res.status).toBe(503);
      expect(mocks.stripeCreate).toHaveBeenCalledWith(
        expect.objectContaining({ expires_at: persistedExpiry }),
        expect.objectContaining({ idempotencyKey: `stripe-checkout:${CHECKOUT_ID}` }),
      );
      expect(mocks.stripeExpire).toHaveBeenCalledWith("cs_test_orphan_1");
    });

    it.each([
      ["stripe", "stripe_card", 1.99],
      ["toyyibpay", "bank_transfer", 0.99],
    ] as const)("releases the order and says the amount is too small for %s", async (checkoutProvider, paymentMethod, total) => {
      mocks.serviceRpc.mockResolvedValueOnce({ data: { status: "failed" }, error: null });
      const res = await startCheckoutPayment({
        ...baseArgs(),
        total,
        plan: { ...baseArgs().plan, paymentMethod, checkoutProvider, isToyyibPay: checkoutProvider === "toyyibpay" },
      });
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toMatchObject({ error: { code: "PAYMENT_AMOUNT_TOO_LOW" } });
      expect(mocks.serviceRpc).toHaveBeenCalledExactlyOnceWith(
        "finalize_checkout",
        expect.objectContaining({ p_checkout_session_id: CHECKOUT_ID, p_outcome: "failed" }),
      );
      expect(mocks.stripeCreate).not.toHaveBeenCalled();
    });

    it("never applies the minimum to an order that is already paid", async () => {
      const res = await startCheckoutPayment({
        ...baseArgs(),
        prepared: { checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, status: "paid" },
        total: 1,
      });
      expect(res.status).toBe(200);
      expect(mocks.serviceRpc).not.toHaveBeenCalledWith("finalize_checkout", expect.anything());
    });

    it("gives Stripe's own minimum refusal the same code", async () => {
      vi.stubEnv("APP_URL", "http://localhost:3000");
      mocks.serviceRpc
        .mockResolvedValueOnce({
          data: { state: "ready", checkout_session_id: CHECKOUT_ID, order_id: ORDER_ID, currency: "MYR", amount_sen: 5000 },
          error: null,
        })
        .mockResolvedValueOnce({ data: { status: "failed" }, error: null });
      mocks.stripeCreate.mockRejectedValueOnce({ code: "amount_too_small", type: "StripeInvalidRequestError", statusCode: 400 });

      const res = await startCheckoutPayment(baseArgs());
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toMatchObject({ error: { code: "PAYMENT_AMOUNT_TOO_LOW" } });
      expect(mocks.serviceRpc).toHaveBeenLastCalledWith("finalize_checkout", expect.objectContaining({ p_outcome: "failed" }));
    });

    it("does not contact Stripe under another name when the order number cannot be read", async () => {
      vi.stubEnv("APP_URL", "http://localhost:3000");
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: { message: "timeout" } }) };
      mocks.serviceFrom.mockImplementation(() => chain);

      const res = await startCheckoutPayment(baseArgs());
      expect(res.status).toBe(503);
      expect(mocks.serviceRpc).not.toHaveBeenCalled();
      expect(mocks.stripeCreate).not.toHaveBeenCalled();
    });

    it("returns 409 STRIPE_CREATE_INDETERMINATE when another worker is actively creating", async () => {
      vi.stubEnv("APP_URL", "http://localhost:3000");
      mocks.serviceRpc.mockResolvedValueOnce({
        data: { state: "indeterminate" },
        error: null,
      });

      const res = await startCheckoutPayment(baseArgs());
      expect(res.status).toBe(409);
      await expect(res.json()).resolves.toMatchObject({
        error: { code: "STRIPE_CREATE_INDETERMINATE" },
      });
      expect(mocks.stripeCreate).not.toHaveBeenCalled();
    });
  });

  describe("Stripe webhook expired settlement & immediate auto-refund drain", () => {
    it("routes checkout.session.expired order events to settle_stripe_expired_session", async () => {
      vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
      mocks.stripeConstructEvent.mockReturnValueOnce({
        id: "evt_exp_1",
        type: "checkout.session.expired",
        data: {
          object: {
            id: "cs_test_exp_1",
            metadata: {
              payment_kind: "order",
              checkout_session_id: "77777777-7777-4777-8777-777777777777",
              order_id: "88888888-8888-4888-8888-888888888888",
            },
          },
        },
      });
      mocks.serviceRpc.mockResolvedValueOnce({
        data: { status: "expired", idempotent: false },
        error: null,
      });

      const res = await stripeWebhookPost(
        new Request("http://localhost/api/stripe/webhook", {
          method: "POST",
          headers: { "stripe-signature": "t=1,v1=sig" },
          body: JSON.stringify({ id: "evt_exp_1" }),
        }),
      );
      expect(res.status).toBe(200);
      expect(mocks.serviceRpc).toHaveBeenCalledWith(
        "settle_stripe_expired_session",
        expect.objectContaining({
          p_checkout_session_id: "77777777-7777-4777-8777-777777777777",
          p_provider_payment_id: "cs_test_exp_1",
          p_provider_event_id: "evt_exp_1",
        }),
      );
    });

    it("triggers immediate processQueuedEventRefunds when late payment lands in payment_exception", async () => {
      vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
      mocks.stripeConstructEvent.mockReturnValueOnce({
        id: "evt_late_1",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_late_1",
            payment_status: "paid",
            amount_total: 5000,
            currency: "myr",
            metadata: {
              payment_kind: "order",
              checkout_session_id: "77777777-7777-4777-8777-777777777777",
              order_id: "88888888-8888-4888-8888-888888888888",
            },
          },
        },
      });
      mocks.serviceRpc
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { status: "payment_exception" }, error: null });
      mocks.processQueuedEventRefunds.mockResolvedValueOnce({ processed: 1 });

      const res = await stripeWebhookPost(
        new Request("http://localhost/api/stripe/webhook", {
          method: "POST",
          headers: { "stripe-signature": "t=1,v1=sig" },
          body: JSON.stringify({ id: "evt_late_1" }),
        }),
      );
      expect(res.status).toBe(200);
      expect(mocks.processQueuedEventRefunds).toHaveBeenCalledWith(expect.anything(), 5);
    });
  });

  describe("POST /api/guest/session hardened rate limit", () => {
    it("enforces 5 sessions per 900s window via sliding-window rate limiter", async () => {
      mocks.reserveGuestRateLimit.mockResolvedValueOnce(false);
      vi.stubEnv("VERCEL", "1"); // a platform whose visitor address can be trusted
      const res = await guestSessionPost(
        new Request("http://localhost/api/guest/session", {
          method: "POST",
          headers: { origin: "http://localhost", "x-vercel-forwarded-for": "203.0.113.10" },
        }),
      );
      expect(res.status).toBe(429);
      expect(mocks.reserveGuestRateLimit).toHaveBeenCalledWith(expect.stringContaining("session:"), 5, 900);
      expect(mocks.createGuestSession).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
    });
  });
});
