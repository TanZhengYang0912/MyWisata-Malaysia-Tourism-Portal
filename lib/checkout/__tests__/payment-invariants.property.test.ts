import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  serviceRpc: vi.fn(),
  serviceFrom: vi.fn(),
  stripeCreate: vi.fn(),
  stripeRetrieve: vi.fn(),
  stripeExpire: vi.fn(),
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
  },
}));

vi.mock("@/lib/email/events", () => ({
  scheduleReceiptDelivery: vi.fn(),
}));

import { isToyyibPayProduction } from "@/lib/payments/toyyibpay";
import {
  activeCheckoutOrderId,
  getCheckoutErrorCode,
  getCheckoutErrorMessage,
  getCheckoutErrorRecovery,
} from "@/lib/checkout/errors";
import { planCheckoutPayment, startCheckoutPayment } from "@/lib/checkout/start-payment";
import { forAll, intBetween, pick } from "@/tests/helpers/property";

const ORIGINAL_ENV = { ...process.env };

function accountUser(email = "buyer@example.com", phone = "+60123456789"): User {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    app_metadata: {},
    user_metadata: { full_name: "Test Buyer" },
    aud: "authenticated",
    created_at: "2026-01-01T00:00:00Z",
    email,
    phone,
  } as User;
}

describe("payment and checkout property invariants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    // startCheckoutPayment names the order on the Stripe page.
    mocks.serviceFrom.mockImplementation(() => {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { display_id: "ORD-1" }, error: null }) };
      return chain;
    });
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("property: across 200 env permutations, isToyyibPayProduction holds iff creds, env='production', and exact production base URL all hold", async () => {
    await forAll(0x50796201, 200, (rng) => {
      const secret = pick(rng, ["", "secret-123"]);
      const category = pick(rng, ["", "cat-123"]);
      const env = pick(rng, ["", "sandbox", "development", "production", "PRODUCTION", "staging"]);
      const baseUrl = pick(rng, [
        "",
        "https://dev.toyyibpay.com",
        "https://dev.toyyibpay.com/",
        "https://toyyibpay.com",
        "https://toyyibpay.com/",
        "https://evil.example.com",
      ]);

      process.env.TOYYIBPAY_USER_SECRET_KEY = secret;
      process.env.TOYYIBPAY_CATEGORY_CODE = category;
      process.env.TOYYIBPAY_ENV = env;
      process.env.TOYYIBPAY_BASE_URL = baseUrl;

      const normalizedEnv = env.trim().toLowerCase() || "sandbox";
      const normalizedUrl = baseUrl.trim().replace(/\/$/, "");
      const expected = Boolean(secret && category && normalizedEnv === "production" && normalizedUrl === "https://toyyibpay.com");

      expect(isToyyibPayProduction()).toBe(expected);
    });
  });

  it("property: across 250 random error payloads and SQL detail strings, error normalization never leaks raw SQL and activeCheckoutOrderId accepts strictly RFC UUIDs", async () => {
    await forAll(0x50796202, 250, (rng) => {
      const sqlLeak = pick(rng, [
        "violates check constraint on payments_total_check",
        "ERROR: duplicate key value",
        "SELECT * FROM users WHERE secret = 'abc'",
        "random failure 123",
      ]);

      const arbitraryCode = getCheckoutErrorCode({ message: sqlLeak });
      const arbitraryMsg = getCheckoutErrorMessage({ message: sqlLeak });
      expect(arbitraryCode).toBe("CHECKOUT_FAILED");
      expect(arbitraryMsg).not.toContain("payments_total_check");
      expect(arbitraryMsg).not.toContain("SELECT");
      expect(arbitraryMsg).not.toContain("secret");

      const knownAlias = pick(rng, [
        "TOYYIBPAY_PREPARE_FAILED",
        "PAID_METHOD_REQUIRES_POSITIVE_TOTAL",
        "WALLET_INSUFFICIENT",
        "VOUCHER_CLAIM_MISMATCH",
        "ACTIVE_CHECKOUT_EXISTS",
      ] as const);
      const mapped = getCheckoutErrorCode(knownAlias);
      expect(mapped).not.toBe("CHECKOUT_FAILED");
      expect(getCheckoutErrorRecovery(mapped)).toBeTruthy();

      const validUuid = `${intBetween(rng, 10000000, 99999999)}-1111-4111-8111-111111111111`;
      const badUuid = pick(rng, ["not-a-uuid", "1234", "../../etc/passwd", "11111111-1111-4111-8111-11111111111"]);
      expect(activeCheckoutOrderId(JSON.stringify({ order_id: validUuid }))).toBe(validUuid);
      expect(activeCheckoutOrderId(JSON.stringify({ order_id: badUuid }))).toBeUndefined();
      expect(activeCheckoutOrderId("{broken-json")).toBeUndefined();
    });
  });

  it("property: across 200 random buyer/method/provider combinations, planCheckoutPayment enforces guest wallet denial, simulator toggle, and ToyyibPay contact prerequisites", async () => {
    await forAll(0x50796203, 200, (rng) => {
      const isGuest = rng() < 0.5;
      const email = pick(rng, ["", "  ", "guest@example.com"]);
      const phone = pick(rng, ["", "  ", "+60123456789"]);
      const paymentMethod = pick(rng, ["stripe_card", "ewallet", "bank_transfer", "wallet", "wallet_split"] as const);
      const paymentProvider = pick(rng, [undefined, "stripe", "toyyibpay", "tng_ewallet_simulator", "fpx_simulator"]);
      process.env.ALLOW_PAYMENT_SIMULATORS = rng() < 0.5 ? "true" : "false";

      const buyer = isGuest
        ? {
            subject: { kind: "guest" as const, guestSubjectId: "22222222-2222-4222-8222-222222222222" },
            contact: { email, phone: phone || null, name: "Guest" },
          }
        : accountUser(email, phone);

      const planned = planCheckoutPayment(paymentMethod, paymentProvider, buyer);
      if (isGuest && (paymentMethod === "wallet" || paymentMethod === "wallet_split")) {
        expect(planned.ok).toBe(false);
        if (!planned.ok) expect(planned.response.status).toBe(403);
        return;
      }

      if (planned.ok) {
        expect(planned.plan.walletSplit).toBe(paymentMethod === "wallet_split");
        expect(planned.plan.walletReservation).toBe(paymentMethod === "wallet" || paymentMethod === "wallet_split");
        if (planned.plan.isToyyibPay) {
          expect(email.trim().length).toBeGreaterThan(0);
          expect(phone.trim().length).toBeGreaterThan(0);
        }
        if (planned.plan.simulatorProvider) {
          expect(process.env.ALLOW_PAYMENT_SIMULATORS).toBe("true");
        }
      }
    });
  });

  it("property: across 150 random wallet/split checkout totals and setup failures, split conservation holds and deterministic pre-provider failures release holds", async () => {
    await forAll(0x50796204, 150, async (rng) => {
      vi.clearAllMocks();
      process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
      delete process.env.TOYYIBPAY_USER_SECRET_KEY;
      delete process.env.TOYYIBPAY_CATEGORY_CODE;

      const totalSen = intBetween(rng, 100, 50_000);
      const total = totalSen / 100;
      const walletAvailableSen = intBetween(rng, 0, totalSen * 2);
      const isWalletSplit = rng() < 0.5;
      const useToyyibPayFailSetup = isWalletSplit && rng() < 0.5;
      const walletCover = Math.min(walletAvailableSen, totalSen);
      const remainder = totalSen - walletCover;

      const dbRpc = vi.fn(async () => ({
        data: {
          wallet_amount_sen: walletCover,
          external_amount_sen: remainder,
          status: "reserved",
        },
        error: null,
      }));
      const finalizedCalls: Array<{ sessionId: string; outcome: string }> = [];
      mocks.serviceRpc.mockImplementation(async (fn: string, params: Record<string, unknown>) => {
        if (fn === "finalize_checkout") {
          finalizedCalls.push({
            sessionId: String(params.p_checkout_session_id),
            outcome: String(params.p_outcome),
          });
          return { data: { status: "failed" }, error: null };
        }
        if (fn === "begin_stripe_checkout") {
          return {
            data: {
              state: "ready",
              checkout_session_id: "33333333-3333-4333-8333-333333333333",
              order_id: "44444444-4444-4444-8444-444444444444",
              currency: "MYR",
              amount_sen: remainder,
              provider_expires_at: Math.floor(Date.now() / 1000) + 1800,
            },
            error: null,
          };
        }
        if (fn === "complete_stripe_checkout") {
          return {
            data: { state: "created", provider_payment_id: "cs_test_123" },
            error: null,
          };
        }
        return { data: null, error: null };
      });
      mocks.stripeCreate.mockResolvedValue({
        id: "cs_test_123",
        url: "https://checkout.stripe.com/c/pay/cs_test_123",
      });

      const db = { rpc: dbRpc } as unknown as SupabaseClient;
      const req = new Request("http://localhost:3000/api/checkout/prepare", { method: "POST" });
      const res = await startCheckoutPayment({
        db,
        user: accountUser(),
        request: req,
        prepared: {
          checkout_session_id: "33333333-3333-4333-8333-333333333333",
          order_id: "44444444-4444-4444-8444-444444444444",
          status: "pending_payment",
        },
        total,
        plan: {
          paymentMethod: isWalletSplit ? "wallet_split" : "wallet",
          walletSplit: isWalletSplit,
          walletReservation: true,
          isToyyibPay: useToyyibPayFailSetup,
          simulatorProvider: null,
          checkoutProvider: isWalletSplit ? "stripe" : "platform_wallet",
        },
      });
      const body = await res.json();

      if (!isWalletSplit && remainder !== 0) {
        expect(res.status).toBe(409);
        expect(body.error.code).toBe("WALLET_INSUFFICIENT");
        expect(finalizedCalls).toEqual([{ sessionId: "33333333-3333-4333-8333-333333333333", outcome: "failed" }]);
      } else if (isWalletSplit && remainder > 0 && remainder < 200) {
        // Below Stripe's RM2.00 minimum must release the wallet reservation immediately instead of stranding funds.
        expect(res.status).toBe(422);
        expect(body.error.code).toBe("PAYMENT_AMOUNT_TOO_LOW");
        expect(finalizedCalls).toEqual([{ sessionId: "33333333-3333-4333-8333-333333333333", outcome: "failed" }]);
      } else if (useToyyibPayFailSetup) {
        // Pre-provider config failure must release the reservation hold instead of stranding funds.
        expect(res.status).toBe(503);
        expect(body.error.code).toBe("TOYYIBPAY_UNAVAILABLE");
        expect(finalizedCalls).toEqual([{ sessionId: "33333333-3333-4333-8333-333333333333", outcome: "failed" }]);
      } else {
        expect(res.status).toBe(200);
        expect(body.data.walletAmountSen + body.data.externalAmountSen).toBe(totalSen);
        expect(body.data.walletAmountSen).toBe(walletCover);
        expect(body.data.externalAmountSen).toBe(remainder);
        expect(finalizedCalls).toEqual([]);
      }
    });
  });
});
