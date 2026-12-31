import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findOne,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
  type TestNode,
} from "@/components/shared/__tests__/render-test-dom";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const OP_ID = "22222222-2222-4222-8222-222222222222";
const DEST_ID = "33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  gate: Object.assign(vi.fn(() => true), { handleResponse: vi.fn(async () => false) }),
  getMyActiveWithdrawals: vi.fn(async () => []),
  getMyWithdrawalById: vi.fn(async () => null),
}));

const stableT = (key: string) => key;
const stableI18n = { language: "en" };

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: stableT, i18n: stableI18n }),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children?: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
const stableUser = { id: USER_ID };
const stableCapabilities = {
  walletTopUp: { allowed: true },
  withdrawal: { allowed: true },
};

vi.mock("@/components/providers/auth", () => ({
  useAuth: () => ({
    currentUser: stableUser,
    loading: false,
    capabilities: stableCapabilities,
  }),
}));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({
  useCustomerCapabilityGate: () => mocks.gate,
}));
vi.mock("@/backend/domains/commerce", () => ({
  getMyActiveWithdrawals: mocks.getMyActiveWithdrawals,
  getMyWithdrawalById: mocks.getMyWithdrawalById,
}));
vi.mock("@/components/customer/customer-page-shell", () => ({
  CustomerField: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  CustomerPageShell: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  CustomerPageTitle: ({ title }: { title?: React.ReactNode }) => <h1>{title}</h1>,
}));
vi.mock("@/components/customer/wallet/payout-readiness", () => ({
  PayoutReadiness: () => null,
}));
vi.mock("@/components/customer/wallet/withdrawal-list", () => ({
  WithdrawalList: () => null,
  WithdrawalHistory: () => null,
}));
vi.mock("@/components/customer/wallet/customer-transaction-history", () => ({
  CustomerTransactionHistory: () => null,
}));

function setInputValue(el: TestElement, value: string) {
  const input = el as TestElement & { value: string };
  input.value = value;
  const propsKey = Object.keys(el).find((key) => key.startsWith("__reactProps$"));
  if (propsKey) {
    const props = (el as unknown as Record<string, { onChange?: (e: { target: { value: string }; currentTarget: { value: string } }) => void }>)[propsKey];
    props.onChange?.({ target: { value }, currentTarget: { value } });
    return;
  }
  el.dispatchEvent(new TestEvent("input", { bubbles: true }));
}

function submitForm(el: TestElement) {
  const propsKey = Object.keys(el).find((key) => key.startsWith("__reactProps$"));
  if (propsKey) {
    const props = (el as unknown as Record<string, { onSubmit?: (e: { preventDefault: () => void }) => void }>)[propsKey];
    props.onSubmit?.({ preventDefault: () => {} });
    return;
  }
  el.dispatchEvent(new TestEvent("submit", { bubbles: true }));
}

function clickButton(el: TestElement) {
  const propsKey = Object.keys(el).find((key) => key.startsWith("__reactProps$"));
  if (propsKey) {
    const props = (el as unknown as Record<string, { onClick?: () => void }>)[propsKey];
    props.onClick?.();
    return;
  }
  el.dispatchEvent(new TestEvent("click", { bubbles: true }));
}

function baseSummaryResponse(overrides: Record<string, unknown> = {}) {
  return Response.json({
    data: {
      topupSen: 10_000,
      earningsSen: 20_000,
      pendingEarningsSen: 0,
      reservedEarningsSen: 0,
      withdrawnEarningsSen: 0,
      minimumWithdrawalSen: 5_000,
      dualApprovalThresholdSen: 50_000,
      canWithdraw: true,
      blockerCode: null,
      nextAction: "withdraw",
      destinationSummary: {
        id: DEST_ID,
        type: "bank_account",
        provider: "stripe_connect",
        displayLabel: "Bank ••1234",
        status: "verified",
      },
      lastProviderCheckAt: null,
      ...overrides,
    },
    error: null,
  });
}

function baseDestinationsResponse() {
  return Response.json({
    data: {
      destinations: [{
        id: DEST_ID,
        type: "bank_account",
        provider: "stripe_connect",
        displayLabel: "Bank ••1234",
        status: "verified",
        isDefault: true,
        cooldownUntil: null,
        updatedAt: null,
      }],
      capabilities: {
        bank_account: { enabled: true, provider: "stripe_connect" },
        e_wallet: { enabled: false, provider: "tng_direct_credit" },
      },
      tngIdentity: null,
    },
    error: null,
  });
}

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("wallet chaotic user interaction guards", () => {
  let doc: TestDocument;
  let createRoot: typeof import("react-dom/client").createRoot;
  let WalletPage: React.ComponentType;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot> | null = null;
  let originalFetch: typeof globalThis.fetch;
  let originalSessionStorage: Storage | undefined;

  beforeAll(async () => {
    doc = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
    ({ default: WalletPage } = await import("../page"));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    originalFetch = globalThis.fetch;
    globalThis.fetch = mocks.fetch as typeof globalThis.fetch;
    originalSessionStorage = globalThis.sessionStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
        removeItem: (key: string) => { store.delete(key); },
        clear: () => { store.clear(); },
      },
    });
    if (typeof window !== "undefined") {
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: globalThis.sessionStorage,
      });
      if (!window.crypto) {
        Object.defineProperty(window, "crypto", {
          configurable: true,
          value: globalThis.crypto,
        });
      }
    }
    mocks.getMyActiveWithdrawals.mockResolvedValue([]);
    mocks.getMyWithdrawalById.mockResolvedValue(null);
    mocks.gate.mockReturnValue(true);
    mocks.gate.handleResponse.mockResolvedValue(false);
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url === "/api/wallet/destinations") return baseDestinationsResponse();
      if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
      if (url === "/api/wallet/topups/active") return Response.json({ operation: null });
      return Response.json({ ok: true });
    });
    container = doc.createElement("div");
    doc.body.appendChild(container as unknown as TestNode);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    doc.body.removeChild(container as unknown as TestNode);
    globalThis.fetch = originalFetch;
    if (originalSessionStorage) {
      Object.defineProperty(globalThis, "sessionStorage", {
        configurable: true,
        value: originalSessionStorage,
      });
      if (typeof window !== "undefined") {
        Object.defineProperty(window, "sessionStorage", {
          configurable: true,
          value: originalSessionStorage,
        });
      }
    }
  });

  async function renderWallet() {
    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(<WalletPage />);
    });
    await flush();
  }

  it("blocks rapid double-taps on top-up submit with a synchronous ref lock", async () => {
    let resolveCheckout: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return Promise.resolve(baseDestinationsResponse());
      if (url.startsWith("/api/wallet/summary")) return Promise.resolve(baseSummaryResponse());
      if (url === "/api/wallet/topups/active") return Promise.resolve(Response.json({ operation: null }));
      if (url === "/api/stripe/create-checkout" && init?.method === "POST") {
        return new Promise<Response>((resolve) => { resolveCheckout = resolve; });
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await renderWallet();
    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();

    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    await act(async () => { setInputValue(amountInput, "50"); });
    await flush();

    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => {
      submitForm(form);
      submitForm(form);
      submitForm(form);
    });
    await flush();

    const checkoutCalls = mocks.fetch.mock.calls.filter(([url]) => url === "/api/stripe/create-checkout");
    expect(checkoutCalls).toHaveLength(1);

    await act(async () => {
      resolveCheckout?.(Response.json({ state: "checking", operationId: OP_ID, amountSen: 5000 }, { status: 202 }));
    });
    await flush();
  });

  it("rejects 3-decimal top-up amounts client-side without calling the API", async () => {
    await renderWallet();
    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();

    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    await act(async () => { setInputValue(amountInput, "50.123"); });
    await flush();

    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => { submitForm(form); });
    await flush();

    expect(mocks.fetch.mock.calls.filter(([url]) => url === "/api/stripe/create-checkout")).toHaveLength(0);
    expect(container.textContent).toContain("ui.wallet.validAmount");
  });

  it("immediately reconciles top-up status when create-checkout throws a network error", async () => {
    let statusChecks = 0;
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return baseDestinationsResponse();
      if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
      if (url === "/api/wallet/topups/active") return Response.json({ operation: null });
      if (url === "/api/stripe/create-checkout" && init?.method === "POST") {
        throw new TypeError("Failed to fetch");
      }
      if (url.startsWith("/api/wallet/topups/")) {
        statusChecks += 1;
        return Response.json({ state: "checking", operationId: OP_ID, amountSen: 5000 });
      }
      return Response.json({ ok: true });
    });

    await renderWallet();
    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();

    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    await act(async () => { setInputValue(amountInput, "50"); });
    await flush();

    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => { submitForm(form); });
    await flush();

    expect(statusChecks).toBeGreaterThanOrEqual(1);
    expect(container.textContent).toContain("ui.wallet.walletTopUpChecking");
  });

  it("blocks rapid double-taps on cancel top-up and refreshes balance if already credited", async () => {
    let summaryCalls = 0;
    let resolveCancel: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return Promise.resolve(baseDestinationsResponse());
      if (url.startsWith("/api/wallet/summary")) {
        summaryCalls += 1;
        return Promise.resolve(baseSummaryResponse());
      }
      if (url === "/api/wallet/topups/active") {
        return Promise.resolve(Response.json({
          operation: { state: "open", operationId: OP_ID, amountSen: 5000, checkoutUrl: "https://checkout.stripe.test/s" },
        }));
      }
      if (url === `/api/wallet/topups/${OP_ID}` && init?.method === "POST") {
        return new Promise<Response>((resolve) => { resolveCancel = resolve; });
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await renderWallet();
    const initialSummaryCalls = summaryCalls;
    const cancelBtn = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.cancel");
    await act(async () => {
      clickButton(cancelBtn);
      clickButton(cancelBtn);
      clickButton(cancelBtn);
    });
    await flush();

    const cancelCalls = mocks.fetch.mock.calls.filter(([url, init]) => url === `/api/wallet/topups/${OP_ID}` && init?.method === "POST");
    expect(cancelCalls).toHaveLength(1);

    await act(async () => {
      resolveCancel?.(Response.json({ state: "credited", operationId: OP_ID, amountSen: 5000 }));
    });
    await flush();

    expect(summaryCalls).toBeGreaterThan(initialSummaryCalls);
    const refreshedSummaryUrls = mocks.fetch.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith("/api/wallet/summary"));
    expect(refreshedSummaryUrls.at(-1)).toBe(`/api/wallet/summary?destinationId=${DEST_ID}`);
  });

  it("discards a stale top-up poll response that resolves after cancel", async () => {
    let resolveStalePoll: ((res: Response) => void) | undefined;
    let pollCalls = 0;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return Promise.resolve(baseDestinationsResponse());
      if (url.startsWith("/api/wallet/summary")) return Promise.resolve(baseSummaryResponse());
      if (url === "/api/wallet/topups/active") {
        return Promise.resolve(Response.json({
          operation: { state: "checking", operationId: OP_ID, amountSen: 5000 },
        }));
      }
      if (url === `/api/wallet/topups/${OP_ID}` && (!init || init.method !== "POST")) {
        pollCalls += 1;
        return new Promise<Response>((resolve) => { resolveStalePoll = resolve; });
      }
      if (url === `/api/wallet/topups/${OP_ID}` && init?.method === "POST") {
        return Promise.resolve(Response.json({ state: "cancelled", operationId: OP_ID, amountSen: 5000 }));
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await renderWallet();
    const checkBtn = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.walletTopUpCheck");
    const cancelBtn = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.cancel");
    await act(async () => { clickButton(checkBtn); });
    await flush();
    expect(pollCalls).toBe(1);

    await act(async () => { clickButton(cancelBtn); });
    await flush();
    expect(container.textContent).toContain("ui.wallet.walletTopUpCancelled");

    await act(async () => {
      resolveStalePoll?.(Response.json({ state: "open", operationId: OP_ID, amountSen: 5000, checkoutUrl: "https://checkout.stripe.test/stale" }));
    });
    await flush();
    expect(container.textContent).toContain("ui.wallet.walletTopUpCancelled");
    expect(container.textContent).not.toContain("ui.wallet.walletTopUpOpen");
  });

  it("queues reconciliation for the exact operation_id when create-checkout fails during an active poll", async () => {
    let resolveActivePoll: ((res: Response) => void) | undefined;
    let submittedOpId = "";
    const checkedUrls: string[] = [];
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return Promise.resolve(baseDestinationsResponse());
      if (url.startsWith("/api/wallet/summary")) return Promise.resolve(baseSummaryResponse());
      if (url === "/api/wallet/topups/active") {
        return Promise.resolve(Response.json({
          operation: { state: "checking", operationId: OP_ID, amountSen: 5000 },
        }));
      }
      if (url === `/api/wallet/topups/${OP_ID}` && (!init || init.method !== "POST")) {
        checkedUrls.push(url);
        return new Promise<Response>((resolve) => { resolveActivePoll = resolve; });
      }
      if (url.startsWith("/api/wallet/topups/") && (!init || init.method !== "POST")) {
        checkedUrls.push(url);
        return Promise.resolve(Response.json({ state: "checking", operationId: submittedOpId, amountSen: 8000 }));
      }
      if (url === "/api/stripe/create-checkout" && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body)) as { operation_id: string };
        submittedOpId = parsed.operation_id;
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await renderWallet();
    const checkBtn = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.walletTopUpCheck");
    await act(async () => { clickButton(checkBtn); });
    await flush();

    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();
    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    await act(async () => { setInputValue(amountInput, "80"); });
    await flush();
    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => { submitForm(form); });
    await flush();

    await act(async () => {
      resolveActivePoll?.(Response.json({ state: "checking", operationId: OP_ID, amountSen: 5000 }));
    });
    await flush();

    expect(submittedOpId).not.toBe("");
    expect(checkedUrls).toContain(`/api/wallet/topups/${submittedOpId}`);
  });

  it("unpauses top-up polling when cancel returns checking", async () => {
    vi.useFakeTimers();
    try {
      let pollCount = 0;
      mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === "/api/wallet/destinations") return baseDestinationsResponse();
        if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
        if (url === "/api/wallet/topups/active") {
          return Response.json({ operation: { state: "checking", operationId: OP_ID, amountSen: 5000 } });
        }
        if (url === `/api/wallet/topups/${OP_ID}` && init?.method === "POST") {
          return Response.json({ state: "checking", operationId: OP_ID, amountSen: 5000 });
        }
        if (url === `/api/wallet/topups/${OP_ID}`) {
          pollCount += 1;
          return Response.json({ state: "checking", operationId: OP_ID, amountSen: 5000 }, { status: pollCount === 1 ? 503 : 200 });
        }
        return Response.json({ ok: true });
      });

      await renderWallet();
      const checkBtn = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.walletTopUpCheck");
      await act(async () => { clickButton(checkBtn); });
      await flush();
      expect(pollCount).toBe(1);

      // Pause stays active until cancel returns checking
      await act(async () => { vi.advanceTimersByTime(5_000); });
      await flush();
      expect(pollCount).toBe(1);

      const cancelBtn = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.cancel");
      await act(async () => { clickButton(cancelBtn); });
      await flush();

      await act(async () => { vi.advanceTimersByTime(4_100); });
      await flush();
      expect(pollCount).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles sessionStorage write failures gracefully during top-up and surfaces 409 activeOperation", async () => {
    const throwingStorage = {
      getItem: () => null,
      setItem: () => { throw new Error("QuotaExceededError"); },
      removeItem: () => { throw new Error("QuotaExceededError"); },
      clear: () => {},
    };
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: throwingStorage });
    if (typeof window !== "undefined") {
      Object.defineProperty(window, "sessionStorage", { configurable: true, value: throwingStorage });
    }

    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return baseDestinationsResponse();
      if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
      if (url === "/api/wallet/topups/active") return Response.json({ operation: null });
      if (url === "/api/stripe/create-checkout" && init?.method === "POST") {
        return Response.json({
          error: "Active top-up exists",
          activeOperation: { state: "open", operationId: OP_ID, amountSen: 5000, checkoutUrl: "https://checkout.stripe.test/existing" },
        }, { status: 409 });
      }
      return Response.json({ ok: true });
    });

    await renderWallet();
    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();

    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    await act(async () => { setInputValue(amountInput, "50"); });
    await flush();

    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => { submitForm(form); });
    await flush();

    expect(container.textContent).toContain("Active top-up exists");
    expect(container.textContent).toContain("ui.wallet.walletTopUpResume");
  });

  it("returns to an unpaid Checkout and reuses its exact operation instead of creating another one", async () => {
    window.sessionStorage.setItem(
      `my-lawatan:wallet-topup:${USER_ID}`,
      JSON.stringify({ operationId: OP_ID, amountSen: 5000 }),
    );
    const submittedOperationIds: string[] = [];
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return baseDestinationsResponse();
      if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
      if (url === `/api/wallet/topups/${OP_ID}` && (!init?.method || init.method === "GET")) {
        return Response.json({ state: "open", operationId: OP_ID, amountSen: 5000, checkoutUrl: "https://checkout.stripe.test/existing" });
      }
      if (url === "/api/stripe/create-checkout" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { operation_id: string; amount_rm: number };
        submittedOperationIds.push(body.operation_id);
        return Response.json({ state: "open", operationId: OP_ID, amountSen: 5000, checkoutUrl: "https://checkout.stripe.test/existing" });
      }
      return Response.json({ ok: true });
    });

    await renderWallet();
    expect(container.textContent).toContain("ui.wallet.walletTopUpOpen");
    expect(mocks.fetch.mock.calls.filter(([url]) => url === "/api/stripe/create-checkout")).toHaveLength(0);

    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();
    const amountInput = findOne(container, (el) => el.getAttribute("id") === "customer-wallet-topup-amount");
    await act(async () => { setInputValue(amountInput, "50"); });
    await flush();
    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => { submitForm(form); });
    await flush();

    expect(submittedOperationIds).toEqual([OP_ID]);
    expect(container.textContent).toContain("ui.wallet.walletTopUpResume");
  });

  it("associates customer top-up and withdrawal amount labels with their inputs", async () => {
    await renderWallet();
    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();
    expect(findOne(container, (el) => el.tagName === "LABEL" && el.getAttribute("for") === "customer-wallet-topup-amount")).toBeTruthy();

    const closeTopUp = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.wallet.cancel");
    await act(async () => { clickButton(closeTopUp); });
    const withdrawToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.withdraw") === true);
    await act(async () => { clickButton(withdrawToggle); });
    await flush();
    expect(findOne(container, (el) => el.tagName === "LABEL" && el.getAttribute("for") === "customer-wallet-withdrawal-amount")).toBeTruthy();
    expect(findOne(container, (el) => el.tagName === "LABEL" && el.getAttribute("for") === "customer-wallet-withdrawal-destination")).toBeTruthy();
  });

  it("rejects malformed top-up amounts client-side without calling create-checkout", async () => {
    await renderWallet();
    const topUpToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.topUp") === true);
    await act(async () => { clickButton(topUpToggle); });
    await flush();

    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    const form = findOne(container, (el) => el.tagName === "FORM");

    for (const invalid of ["0", "-50", "1e2", "050", "50."]) {
      await act(async () => { setInputValue(amountInput, invalid); });
      await flush();
      await act(async () => { submitForm(form); });
      await flush();
      expect(container.textContent).toContain("ui.wallet.validAmount");
    }

    expect(mocks.fetch.mock.calls.filter(([url]) => url === "/api/stripe/create-checkout")).toHaveLength(0);
  });

  it("reuses the exact same requestId when retrying a withdrawal after an unknown 500 response", async () => {
    vi.useFakeTimers();
    try {
      const seenRequestIds: string[] = [];
      let callNumber = 0;
      mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === "/api/wallet/destinations") return baseDestinationsResponse();
        if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
        if (url === "/api/wallet/topups/active") return Response.json({ operation: null });
        if (url === "/api/wallet/withdrawals" && init?.method === "POST") {
          callNumber += 1;
          const body = JSON.parse(String(init.body)) as { requestId: string };
          seenRequestIds.push(body.requestId);
          if (callNumber === 1) {
            return Response.json({ error: { message: "Temporary error" } }, { status: 500 });
          }
          return Response.json({ data: { request_id: body.requestId }, error: null }, { status: 201 });
        }
        return Response.json({ ok: true });
      });

      await renderWallet();
      const withdrawToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.withdraw") === true);
      await act(async () => { clickButton(withdrawToggle); });
      await flush();
      const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
      await act(async () => { setInputValue(amountInput, "60"); });
      await flush();
      const form = findOne(container, (el) => el.tagName === "FORM");
      await act(async () => { submitForm(form); });
      await flush();

      // Let sequential bounded reconciliation delays (0, 1500, 3000) finish
      await act(async () => { await vi.advanceTimersByTimeAsync(1_600); });
      await flush();
      await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
      await flush();

      expect(container.textContent).toContain("ui.wallet.retrySameWithdrawal");

      await act(async () => { submitForm(form); });
      await flush();

      expect(seenRequestIds).toHaveLength(2);
      expect(seenRequestIds[1]).toBe(seenRequestIds[0]);
      expect(container.textContent).toContain("ui.wallet.withdrawalSubmitted");
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers from bfcache pageshow by refreshing wallet and top-up state", async () => {
    const pageShowListeners: Array<(event: PageTransitionEvent) => void> = [];
    const originalAdd = window.addEventListener;
    const originalRemove = window.removeEventListener;
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === "pageshow" && typeof listener === "function") {
        pageShowListeners.push(listener as (event: PageTransitionEvent) => void);
      }
      return originalAdd.call(window, type, listener);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
      return originalRemove.call(window, type, listener);
    }) as typeof window.removeEventListener;

    try {
      let activeChecks = 0;
      let destinationLoads = 0;
      mocks.fetch.mockImplementation(async (url: string) => {
        if (url === "/api/wallet/destinations") {
          destinationLoads += 1;
          return baseDestinationsResponse();
        }
        if (url.startsWith("/api/wallet/summary")) return baseSummaryResponse();
        if (url === "/api/wallet/topups/active") {
          activeChecks += 1;
          return Response.json({ operation: null });
        }
        return Response.json({ ok: true });
      });

      await renderWallet();
      const initialActiveChecks = activeChecks;
      const initialDestinationLoads = destinationLoads;

      expect(pageShowListeners.length).toBeGreaterThan(0);
      await act(async () => {
        for (const listener of pageShowListeners) {
          listener({ persisted: true } as PageTransitionEvent);
        }
      });
      await flush();

      expect(activeChecks).toBeGreaterThan(initialActiveChecks);
      expect(destinationLoads).toBeGreaterThan(initialDestinationLoads);
    } finally {
      window.addEventListener = originalAdd;
      window.removeEventListener = originalRemove;
    }
  });

  it("blocks rapid double-taps on withdraw submit and rejects 3-decimal amounts client-side", async () => {
    let resolveWithdraw: ((res: Response) => void) | undefined;
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/wallet/destinations") return Promise.resolve(baseDestinationsResponse());
      if (url.startsWith("/api/wallet/summary")) return Promise.resolve(baseSummaryResponse());
      if (url === "/api/wallet/topups/active") return Promise.resolve(Response.json({ operation: null }));
      if (url === "/api/wallet/withdrawals" && init?.method === "POST") {
        return new Promise<Response>((resolve) => { resolveWithdraw = resolve; });
      }
      return Promise.resolve(Response.json({ ok: true }));
    });

    await renderWallet();
    const withdrawToggle = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent?.includes("ui.wallet.withdraw") === true);
    await act(async () => { clickButton(withdrawToggle); });
    await flush();

    const amountInput = findOne(container, (el) => el.tagName === "INPUT" && el.type === "number");
    await act(async () => { setInputValue(amountInput, "60.555"); });
    await flush();

    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => { submitForm(form); });
    await flush();
    expect(mocks.fetch.mock.calls.filter(([url]) => url === "/api/wallet/withdrawals")).toHaveLength(0);
    expect(container.textContent).toContain("ui.wallet.validAmount");

    await act(async () => { setInputValue(amountInput, "60"); });
    await flush();
    await act(async () => {
      submitForm(form);
      submitForm(form);
      submitForm(form);
    });
    await flush();

    const withdrawCalls = mocks.fetch.mock.calls.filter(([url]) => url === "/api/wallet/withdrawals");
    expect(withdrawCalls).toHaveLength(1);

    await act(async () => {
      resolveWithdraw?.(Response.json({ data: { request_id: OP_ID }, error: null }, { status: 201 }));
    });
    await flush();
  });
});
