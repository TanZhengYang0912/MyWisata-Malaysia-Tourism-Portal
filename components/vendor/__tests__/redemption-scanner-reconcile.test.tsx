import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.stubGlobal("fetch", mocks.fetch);
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: Record<string, unknown>) => (
    <a href={String(href ?? "")} {...props}>{children as React.ReactNode}</a>
  ),
}));
vi.mock("@zxing/browser", () => ({
  BrowserMultiFormatReader: class {
    static releaseAllStreams() {}
  },
}));
vi.mock("@zxing/library", () => ({
  BarcodeFormat: { QR_CODE: "QR_CODE", CODE_128: "CODE_128" },
  DecodeHintType: { POSSIBLE_FORMATS: "POSSIBLE_FORMATS" },
}));
vi.mock("@/components/ui/tabs", async () => {
  const ReactMod = await import("react");
  const TabsContext = ReactMod.createContext<{ value: string; onValueChange: (v: string) => void }>({
    value: "scanner",
    onValueChange: () => {},
  });
  return {
    Tabs: ({ value, onValueChange, children, className }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode; className?: string }) => (
      <TabsContext.Provider value={{ value, onValueChange }}>
        <div className={className}>{children}</div>
      </TabsContext.Provider>
    ),
    TabsList: ({ children, className }: { children: React.ReactNode; className?: string }) => (
      <div role="tablist" className={className}>{children}</div>
    ),
    TabsTrigger: ({ value, children, className }: { value: string; children: React.ReactNode; className?: string }) => {
      const ctx = ReactMod.useContext(TabsContext);
      return (
        <button type="button" role="tab" data-state={ctx.value === value ? "active" : "inactive"} className={className} onClick={() => ctx.onValueChange(value)}>
          {children}
        </button>
      );
    },
    TabsContent: ({ value, children, className }: { value: string; children: React.ReactNode; className?: string }) => {
      const ctx = ReactMod.useContext(TabsContext);
      if (ctx.value !== value) return null;
      return <div role="tabpanel" className={className}>{children}</div>;
    },
  };
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: "en" },
    t: (key: string, opts?: Record<string, unknown> | string) => {
      if (typeof opts === "string") return key;
      if (opts && "count" in opts) return `${key}:${opts.count}`;
      if (opts && "used" in opts && "total" in opts && "remaining" in opts) {
        return `${key}:${opts.used}/${opts.total}:${opts.remaining}`;
      }
      return key;
    },
  }),
}));

import { RedemptionScanner } from "@/components/vendor/redemption-scanner";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function findButtonByText(text: string): TestElement {
  const buttons = findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes(text));
  if (buttons.length === 0) {
    throw new Error(`Button containing "${text}" not found. Available buttons: ${findElements(container, (el) => el.tagName.toLowerCase() === "button").map((b) => b.textContent).join(" | ")}`);
  }
  return buttons[0];
}

function findManualInput(): TestElement {
  const inputs = findElements(container, (el) => el.tagName.toLowerCase() === "input" && el.getAttribute("placeholder") === "ui.scanner.manualPlaceholder");
  if (inputs.length === 0) throw new Error("Manual input not found");
  return inputs[0];
}

function setInputValue(input: TestElement, value: string) {
  (input as unknown as { value: string }).value = value;
  const reactPropsKey = Object.keys(input).find((k) => k.startsWith("__reactProps$"));
  if (reactPropsKey) {
    const props = (input as unknown as Record<string, { onChange?: (event: { target: TestElement; currentTarget: TestElement }) => void }>)[reactPropsKey];
    props?.onChange?.({ target: input, currentTarget: input });
  }
}

function toggleCheckbox(id: string) {
  const boxes = findElements(container, (el) => el.tagName.toLowerCase() === "input" && el.getAttribute("id") === id);
  if (boxes.length === 0) throw new Error(`Checkbox "${id}" not found`);
  const box = boxes[0];
  const reactPropsKey = Object.keys(box).find((k) => k.startsWith("__reactProps$"));
  if (reactPropsKey) {
    const props = (box as unknown as Record<string, { onChange?: () => void }>)[reactPropsKey];
    props?.onChange?.();
  }
}

async function resolveManualCode(code: string) {
  await act(async () => {
    findButtonByText("ui.scanner.manualTab").click();
  });
  await flush();

  await act(async () => {
    setInputValue(findManualInput(), code);
  });
  await act(async () => {
    findButtonByText("ui.scanner.checkCode").click();
  });
  await flush();
}

describe("RedemptionScanner uncertain check-in reconciliation", () => {
  beforeAll(async () => {
    document = installTestDom();
    const g = globalThis as unknown as { window: { location?: { search: string } } };
    if (!g.window.location) {
      g.window.location = { search: "" };
    }
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    mocks.fetch.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    if (root) {
      act(() => root?.unmount());
      root = undefined;
    }
    document.body.removeChild(container);
  });

  it("treats customer_pass ticket check-in as succeeded when response is lost but resolve confirms incremented entries_used", async () => {
    let resolveCalls = 0;
    let checkinCalls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        const entriesUsed = resolveCalls === 1 ? 0 : 1;
        return {
          ok: true,
          json: async () => ({
            data: {
              kind: "customer_pass",
              customerId: "c1",
              customerName: "Amina",
              stationName: "Main Gate",
              pickupDate: null,
              items: [
                {
                  key: "ticket:b1",
                  kind: "ticket",
                  bookingId: "b1",
                  passToken: "tok-1",
                  productName: "Heritage Park Entry",
                  pass: { policy: "multi_entry", entry_limit: 2, entries_used: entriesUsed, remaining: 2 - entriesUsed },
                },
              ],
            },
          }),
        };
      }
      if (url.includes("/bookings/b1/checkin")) {
        checkinCalls += 1;
        throw new TypeError("Failed to fetch");
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("PASS-QR-1");

    await act(async () => {
      findButtonByText("ui.scanner.confirmCustomerPass:1").click();
    });
    await flush();

    expect(checkinCalls).toBe(1);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.customerPassConfirmed:1");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirmCustomerPass"))).toHaveLength(0);
  });

  it("treats standalone ticket check-in as succeeded when response is lost and resolve returns TICKET_FULLY_REDEEMED", async () => {
    let resolveCalls = 0;
    let checkinCalls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        if (resolveCalls === 1) {
          return {
            ok: true,
            json: async () => ({
              data: {
                kind: "ticket",
                bookingId: "b1",
                passToken: "tok-1",
                outletId: "o1",
                outletName: "Main Gate",
                vendorName: "Museum",
                status: "confirmed",
                productName: "Day Pass",
                quantity: 1,
                pass: { policy: "single_entry", entry_limit: 1, entries_used: 0, remaining: 1 },
              },
            }),
          };
        }
        return {
          ok: false,
          status: 409,
          json: async () => ({ error: { code: "TICKET_FULLY_REDEEMED", message: "Already redeemed" } }),
        };
      }
      if (url.includes("/bookings/b1/checkin")) {
        checkinCalls += 1;
        throw new TypeError("NetworkError when attempting to fetch resource.");
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("TICKET-QR-1");

    await act(async () => {
      findButtonByText("ui.scanner.confirm").click();
    });
    await flush();

    expect(checkinCalls).toBe(1);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.ticketAcceptedCount:1/1:0");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirm"))).toHaveLength(0);
  });

  it("clears selection and displays uncertainOutcomeVerify when both checkin and reconciliation fail", async () => {
    let resolveCalls = 0;
    let checkinCalls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        if (resolveCalls === 1) {
          return {
            ok: true,
            json: async () => ({
              data: {
                kind: "ticket",
                bookingId: "b1",
                passToken: "tok-1",
                outletId: "o1",
                outletName: "Main Gate",
                vendorName: "Museum",
                status: "confirmed",
                productName: "Day Pass",
                quantity: 1,
                pass: { policy: "single_entry", entry_limit: 1, entries_used: 0, remaining: 1 },
              },
            }),
          };
        }
        throw new TypeError("Offline");
      }
      if (url.includes("/bookings/b1/checkin")) {
        checkinCalls += 1;
        return { ok: false, status: 504, json: async () => ({ error: { message: "Gateway Timeout" } }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("TICKET-QR-1");

    await act(async () => {
      findButtonByText("ui.scanner.confirm").click();
    });
    await flush();

    expect(checkinCalls).toBe(1);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.uncertainOutcomeVerify");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirm"))).toHaveLength(0);
  });

  it("keeps customer_pass ticket check-in uncertain and clears selection when reconciliation sees unchanged entries_used (delayed commit)", async () => {
    let resolveCalls = 0;
    let checkinCalls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        // Original transaction has not committed yet, so entries_used is still 0.
        return {
          ok: true,
          json: async () => ({
            data: {
              kind: "customer_pass",
              customerId: "c1",
              customerName: "Amina",
              stationName: "Main Gate",
              pickupDate: null,
              items: [
                {
                  key: "ticket:b1",
                  kind: "ticket",
                  bookingId: "b1",
                  passToken: "tok-1",
                  productName: "Heritage Park Entry",
                  pass: { policy: "multi_entry", entry_limit: 3, entries_used: 0, remaining: 3 },
                },
              ],
            },
          }),
        };
      }
      if (url.includes("/bookings/b1/checkin")) {
        checkinCalls += 1;
        throw new TypeError("Failed to fetch");
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("PASS-DELAYED-1");

    await act(async () => {
      findButtonByText("ui.scanner.confirmCustomerPass:1").click();
    });
    await flush();

    expect(checkinCalls).toBe(1);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.uncertainOutcomeVerify");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirmCustomerPass"))).toHaveLength(0);
  });

  it("keeps standalone ticket check-in uncertain and blocks immediate retry when reconciliation sees unchanged entries_used (delayed commit)", async () => {
    let resolveCalls = 0;
    let checkinCalls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        return {
          ok: true,
          json: async () => ({
            data: {
              kind: "ticket",
              bookingId: "b2",
              passToken: "tok-2",
              outletId: "o1",
              outletName: "Main Gate",
              vendorName: "Museum",
              status: "confirmed",
              productName: "Family Pass",
              quantity: 2,
              pass: { policy: "multi_entry", entry_limit: 2, entries_used: 0, remaining: 2 },
            },
          }),
        };
      }
      if (url.includes("/bookings/b2/checkin")) {
        checkinCalls += 1;
        return { ok: false, status: 504, json: async () => ({ error: { message: "Gateway Timeout" } }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("TICKET-DELAYED-2");

    await act(async () => {
      findButtonByText("ui.scanner.confirm").click();
    });
    await flush();

    expect(checkinCalls).toBe(1);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.uncertainOutcomeVerify");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirm"))).toHaveLength(0);
  });

  it("treats malformed JSON on a 200 OK ticket check-in response as uncertain and blocks immediate retry when usage has not yet updated", async () => {
    let resolveCalls = 0;
    let checkinCalls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        return {
          ok: true,
          json: async () => ({
            data: {
              kind: "ticket",
              bookingId: "b3",
              passToken: "tok-3",
              outletId: "o1",
              outletName: "Main Gate",
              vendorName: "Museum",
              status: "confirmed",
              productName: "Gallery Entry",
              quantity: 2,
              pass: { policy: "multi_entry", entry_limit: 2, entries_used: 0, remaining: 2 },
            },
          }),
        };
      }
      if (url.includes("/bookings/b3/checkin")) {
        checkinCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError("Unexpected end of JSON input");
          },
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("TICKET-MALFORMED-3");

    await act(async () => {
      findButtonByText("ui.scanner.confirm").click();
    });
    await flush();

    expect(checkinCalls).toBe(1);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.uncertainOutcomeVerify");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirm"))).toHaveLength(0);
  });

  it("surfaces uncertainOutcomeVerify even after an earlier ordinary failure in a partially selected customer_pass batch", async () => {
    let resolveCalls = 0;
    let voucherCalls = 0;
    let ticket1Calls = 0;
    let ticket2Calls = 0;
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes("/redemptions")) {
        return { ok: true, json: async () => ({ data: { stats: {}, items: [] } }) };
      }
      if (url.includes("/scanner/resolve")) {
        resolveCalls += 1;
        return {
          ok: true,
          json: async () => ({
            data: {
              kind: "customer_pass",
              customerId: "c2",
              customerName: "Farah",
              stationName: "Main Gate",
              pickupDate: null,
              items: [
                {
                  key: "voucher:v1",
                  kind: "voucher",
                  claimId: "cl1",
                  voucherId: "vo1",
                  voucherToken: "vtok-1",
                  code: "SAVE10",
                  name: "RM10 Off",
                  voucherType: "fixed",
                  discountValue: 10,
                  validUntil: null,
                },
                {
                  key: "ticket:b10",
                  kind: "ticket",
                  bookingId: "b10",
                  passToken: "tok-10",
                  productName: "River Cruise",
                  pass: { policy: "multi_entry", entry_limit: 2, entries_used: 0, remaining: 2 },
                },
                {
                  key: "ticket:b11",
                  kind: "ticket",
                  bookingId: "b11",
                  passToken: "tok-11",
                  productName: "Night Safari",
                  pass: { policy: "multi_entry", entry_limit: 2, entries_used: 0, remaining: 2 },
                },
              ],
            },
          }),
        };
      }
      if (url.includes("/scanner/redeem-voucher")) {
        voucherCalls += 1;
        return { ok: false, status: 400, json: async () => ({ error: { message: "Voucher expired" } }) };
      }
      if (url.includes("/bookings/b10/checkin")) {
        ticket1Calls += 1;
        throw new TypeError("Failed to fetch");
      }
      if (url.includes("/bookings/b11/checkin")) {
        ticket2Calls += 1;
        return { ok: true, json: async () => ({ data: {} }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      root?.render(<RedemptionScanner vendorId="v1" outlets={[{ id: "o1", name: "Main Gate" }]} />);
    });
    await flush();

    await resolveManualCode("PASS-BATCH-1");

    // Uncheck ticket:b11 so only voucher:v1 and ticket:b10 are submitted.
    await act(async () => {
      toggleCheckbox("pass-item-ticket-b11");
    });
    await flush();

    await act(async () => {
      findButtonByText("ui.scanner.confirmCustomerPass:2").click();
    });
    await flush();

    expect(voucherCalls).toBe(1);
    expect(ticket1Calls).toBe(1);
    expect(ticket2Calls).toBe(0);
    expect(resolveCalls).toBe(2);
    expect(container.textContent).toContain("ui.scanner.uncertainOutcomeVerify");
    expect(container.textContent).toContain("Voucher expired");
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("ui.scanner.confirmCustomerPass"))).toHaveLength(0);
  });
});
