import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/backend/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://wallet.test", "test-anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: request },
  }) };
});

import { getCustomerWalletTransactionPage, getMyWithdrawals, getMyActiveWithdrawals, getMyWithdrawalById } from "../commerce";
import { DEFAULT_CUSTOMER_HISTORY_FILTERS } from "@/lib/wallet/customer-transaction-filters";

function pageResponse(rows: object[], total = rows.length, status = 200) {
  return new Response(JSON.stringify(status >= 400 ? { message: "denied" } : rows), {
    status,
    headers: {
      "content-type": "application/json",
      ...(status < 400 ? { "content-range": rows.length ? `0-${rows.length - 1}/${total}` : `*/${total}` } : {}),
    },
  });
}

function walletRow(index: number) {
  return {
    id: `tx-${index}`,
    user_id: "alice",
    wallet_id: "wallet",
    order_id: null,
    withdrawal_id: null,
    type: "topup",
    amount_sen: 1234,
    bucket: "topup",
    direction: "credit",
    note: null,
    created_at: new Date(Date.UTC(2026, 7, 31) - index * 86_400_000).toISOString(),
  };
}

describe("customer wallet history database query", () => {
  beforeEach(() => {
    request.mockReset();
    request.mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/payments?")) return Promise.resolve(pageResponse([], 0));
      if (url.includes("/refunds?")) return Promise.resolve(pageResponse([], 0));
      return Promise.resolve(pageResponse(Array.from({ length: 126 }, (_, index) => walletRow(index)), 126));
    });
  });

  it("merges customer purchases (including wallet_split external portion) with wallet movements before combined pagination", async () => {
    request.mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/payments?")) {
        return Promise.resolve(pageResponse([
          {
            id: "pay-new",
            order_id: "order-new",
            method: "mock_card",
            amount: 220,
            created_at: "2026-09-02T03:00:00-02:00",
            orders: { user_id: "alice", status: "completed", payment_method: "mock_card" },
          },
          {
            id: "pay-split",
            order_id: "order-split",
            method: "wallet_split",
            amount: 80,
            created_at: "2026-09-02T03:30:00Z",
            orders: { user_id: "alice", status: "refunded", payment_method: "wallet_split" },
          },
        ], 2));
      }
      if (url.includes("/refunds?")) {
        return Promise.resolve(pageResponse([
          {
            id: "refund-1",
            order_id: "order-refunded",
            amount: 45,
            external_amount_sen: 4500,
            funding_snapshot_at: "2026-09-03T08:00:00Z",
            status: "processed",
            processed_at: "2026-09-03T08:00:00Z",
            created_at: "2026-09-03T07:00:00Z",
            orders: { user_id: "alice", payment_method: "mock_card" },
          },
          {
            id: "refund-split",
            order_id: "order-split",
            amount: 100,
            external_amount_sen: 8000,
            funding_snapshot_at: "2026-09-03T09:00:00Z",
            status: "processed",
            processed_at: "2026-09-03T09:00:00Z",
            created_at: "2026-09-03T08:30:00Z",
            orders: { user_id: "alice", payment_method: "wallet_split" },
          },
        ], 2));
      }
      return Promise.resolve(pageResponse([{
        ...walletRow(0),
        id: "tx-earning",
        type: "earnings",
        amount_sen: 660,
        bucket: "earnings",
        created_at: "2026-09-02T04:00:00Z",
      }], 1));
    });

    const result = await getCustomerWalletTransactionPage("alice", DEFAULT_CUSTOMER_HISTORY_FILTERS);
    const calls = request.mock.calls.map(([input]) => new URL(String(input)));
    const paymentParams = calls.find((url) => url.pathname.endsWith("/payments"))?.searchParams;

    expect(calls).toHaveLength(3);
    expect(paymentParams?.get("orders.user_id")).toBe("eq.alice");
    expect(paymentParams?.get("orders.status")).toBe("in.(paid,completed,refunded)");
    expect(paymentParams?.get("status")).toBe("in.(succeeded,refunded)");
    expect(paymentParams?.get("amount")).toBe("gt.0");
    expect(paymentParams?.get("orders.payment_method")).toBe("neq.wallet");
    expect(result.total).toBe(5);
    expect(result.transactions).toEqual([
      expect.objectContaining({
        id: "refund:refund-split",
        userId: "alice",
        walletId: null,
        orderId: "order-split",
        type: "refund",
        amount: 80,
        bucket: "external",
        direction: "credit",
      }),
      expect.objectContaining({
        id: "refund:refund-1",
        userId: "alice",
        walletId: null,
        orderId: "order-refunded",
        type: "refund",
        amount: 45,
        bucket: "external",
        direction: "credit",
      }),
      expect.objectContaining({
        id: "order:order-new",
        userId: "alice",
        walletId: null,
        orderId: "order-new",
        type: "spend",
        amount: 220,
        bucket: "external",
        direction: "debit",
      }),
      expect.objectContaining({ id: "tx-earning", type: "earnings", amount: 6.6 }),
      expect.objectContaining({
        id: "order:order-split",
        userId: "alice",
        walletId: null,
        orderId: "order-split",
        type: "spend",
        amount: 80,
        bucket: "external",
        direction: "debit",
      }),
    ]);
  });

  it("forwards an optional abort signal to every active history query", async () => {
    const controller = new AbortController();

    await getCustomerWalletTransactionPage("alice", DEFAULT_CUSTOMER_HISTORY_FILTERS, controller.signal);

    expect(request).toHaveBeenCalledTimes(3);
    for (const [, init] of request.mock.calls) expect(init.signal).toBe(controller.signal);
  });

  it("forwards an optional abort signal to the customer withdrawal query", async () => {
    request.mockResolvedValue(pageResponse([], 0));
    const controller = new AbortController();

    await getMyWithdrawals("alice", controller.signal);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it("queries only ledger and external refund sources for the Refunds filter", async () => {
    request.mockImplementation((input) => {
      const url = String(input);
      if (url.includes("/refunds?")) return Promise.resolve(pageResponse([], 0));
      return Promise.resolve(pageResponse([], 0));
    });

    await getCustomerWalletTransactionPage("alice", {
      ...DEFAULT_CUSTOMER_HISTORY_FILTERS,
      type: "refund",
    });
    const calls = request.mock.calls.map(([input]) => new URL(String(input)));
    const refundParams = calls.find((url) => url.pathname.endsWith("/refunds"))?.searchParams;

    expect(calls).toHaveLength(2);
    expect(calls.some((url) => url.pathname.endsWith("/payments"))).toBe(false);
    expect(refundParams?.get("status")).toBe("eq.processed");
    expect(refundParams?.get("orders.user_id")).toBe("eq.alice");
    expect(refundParams?.get("orders.payment_method")).toBe("neq.wallet");
    expect(refundParams?.get("or")).toBe("(external_amount_sen.gt.0,funding_snapshot_at.is.null)");
  });

  it("fetches enough rows from each source before slicing a later combined page", async () => {
    const result = await getCustomerWalletTransactionPage("alice", { ...DEFAULT_CUSTOMER_HISTORY_FILTERS, page: 6 });
    const calls = request.mock.calls.map(([input]) => new URL(String(input)));

    expect(calls).toHaveLength(3);
    calls.forEach((url, index) => {
      expect(url.searchParams.get(url.pathname.endsWith("/wallet_transactions") ? "user_id" : "orders.user_id")).toBe("eq.alice");
      expect(url.searchParams.get("offset")).toBe("0");
      expect(url.searchParams.get("limit")).toBe("150");
      expect(new Headers(request.mock.calls[index][1].headers).get("Prefer")).toContain("count=exact");
    });
    expect(result.total).toBe(126);
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0]).toMatchObject({ id: "tx-125", userId: "alice", amount: 12.34 });
  });

  it("combines ledger filters and skips the purchase source when it cannot match", async () => {
    await getCustomerWalletTransactionPage("bob", {
      ...DEFAULT_CUSTOMER_HISTORY_FILTERS,
      type: "withdrawals",
      direction: "debit",
      from: "2026-09-01",
      to: "2026-09-04",
    });
    expect(request).toHaveBeenCalledTimes(1);
    const params = new URL(String(request.mock.calls[0][0])).searchParams;
    expect(params.get("user_id")).toBe("eq.bob");
    expect(params.getAll("type")).toEqual(["neq.withdrawal_complete", "in.(withdrawal_reserve,withdrawal_cancel)"]);
    expect(params.get("direction")).toBe("eq.debit");
    expect(params.getAll("created_at")).toEqual(["gte.2026-08-31T16:00:00.000Z", "lt.2026-09-04T16:00:00.000Z"]);
  });

  it("rejects invalid input without querying and propagates backend errors", async () => {
    await expect(getCustomerWalletTransactionPage("", DEFAULT_CUSTOMER_HISTORY_FILTERS)).rejects.toThrow();
    await expect(getCustomerWalletTransactionPage("alice", { ...DEFAULT_CUSTOMER_HISTORY_FILTERS, from: "bad" })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValue(pageResponse([], 0, 403));
    await expect(getCustomerWalletTransactionPage("alice", DEFAULT_CUSTOMER_HISTORY_FILTERS)).rejects.toMatchObject({ message: "denied" });
  });
});

it("bounds active withdrawals and reconciles one exact owned request", async () => {
  request.mockReset().mockImplementation(async () => pageResponse([]));
  expect(await getMyActiveWithdrawals("alice")).toEqual([]);
  let url = new URL(String(request.mock.calls[0][0]));
  expect(url.searchParams.get("user_id")).toBe("eq.alice");
  expect(url.searchParams.get("limit")).toBe("10");
  expect(url.searchParams.get("status")).toContain("pending");
  expect(url.searchParams.get("order")).toBe("created_at.desc,id.desc");
  expect(await getMyWithdrawalById("alice", "request-1")).toBeNull();
  url = new URL(String(request.mock.calls[1][0]));
  expect(url.searchParams.get("id")).toBe("eq.request-1");
  expect(url.searchParams.get("user_id")).toBe("eq.alice");
});
