import React, { act, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/app/i18n/locales/en/customer.json";
import { TestEvent, findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import { cartTotals } from "@/backend/core/helpers";
import type { Activity, Voucher } from "@/backend/core/types";
import { PLATFORM_SLOT } from "@/lib/customer/cart-vouchers";

const mocks = vi.hoisted(() => ({ list: vi.fn(), byCodes: vi.fn() }));
vi.mock("@/backend/domains/catalogue", () => ({
  getVouchers: mocks.list, getVouchersByCodes: mocks.byCodes,
  mapWithConcurrencyTwo: async <T, R>(list: T[], run: (item: T) => Promise<R>) => Promise.all(list.map(run)),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) => {
    const text = key.split(".").reduce<unknown>((value, part) => (value as Record<string, unknown> | undefined)?.[part], en);
    return typeof text === "string" ? Object.entries(values ?? {}).reduce((result, [name, value]) => result.replaceAll(`{{${name}}}`, String(value)), text) : key;
  };
  return { useTranslation: () => ({ t, i18n: { resolvedLanguage: "en" } }) };
});
vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) =>
      open ? <section><button data-close onClick={() => onOpenChange(false)}>x</button>{children}</section> : null,
    DialogContent: Box, DialogHeader: Box, DialogTitle: Box, DialogDescription: Box,
  };
});

import { CartVoucherDialog } from "../cart-voucher-dialog";
import { CartVoucherRow } from "../cart-voucher-row";
import { useCartVouchers } from "../use-cart-vouchers";

const product = (id: string, vendorId: string, price: number) => ({ id, vendorId, outletId: `${id}-outlet`, price, variants: [], name: id }) as unknown as Activity;
const activities = [product("a", "vendor-a", 100), product("b", "vendor-b", 50)];
const voucher = (code: string, rest: Partial<Voucher> = {}): Voucher => ({
  id: code, code, type: "fixed", value: 10, minSpend: 0, usageCap: 10, usageCount: 0, expiresAt: "2030-01-31", ...rest,
});
const A10 = voucher("A10", { vendorId: "vendor-a" });
const A15 = voucher("A15", { vendorId: "vendor-a", value: 15 });
const A500 = voucher("A500", { vendorId: "vendor-a", value: 90, minSpend: 500 });
const B5 = voucher("B5", { vendorId: "vendor-b", value: 5 });
const PLAT = voucher("PLAT", { value: 20, platformCap: 20, minSpend: 100 });
const all = [A10, A15, A500, B5, PLAT];

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let result: ReturnType<typeof useCartVouchers>;
let answers: Record<string, string>;
let respond: (code: string) => Promise<Response>;
const fetcher = vi.fn();
const replaceState = vi.fn();
/** The choice as the cart provider holds it. */
const onCodesChange = vi.fn();
let codes: string[];
const settle = async () => { for (let index = 0; index < 12; index += 1) await Promise.resolve(); };

function Cart({ ticked, customerId, codes: startCodes, onState }: { ticked: string[]; customerId?: string; codes: string[]; onState: (state: typeof result) => void }) {
  const [chosenCodes, setChosenCodes] = useState(startCodes);
  const lines = ticked.map((id) => ({ activityId: id, variantId: "", qty: 1 }));
  const vouchers = useCartVouchers({
    customerId, vendorIds: ["vendor-a", "vendor-b"], codes: chosenCodes,
    onCodesChange: (next) => { onCodesChange(next); setChosenCodes(next); },
    items: lines.map((line) => ({ productId: line.activityId, outletId: `${line.activityId}-outlet`, quantity: 1, unitPrice: line.activityId === "a" ? 100 : 50 })),
    price: (list) => cartTotals(lines, activities, list, new Date("2026-07-10T00:00:00Z")),
  });
  const [slot, setSlot] = useState<string | null>(null);
  React.useEffect(() => { onState(vouchers); codes = chosenCodes; });
  return <>
    {["vendor-a", "vendor-b", PLATFORM_SLOT].filter(vouchers.hasVouchers).map((id) => <CartVoucherRow key={id} slot={id} name={id} choices={vouchers.choices(id)}
      applied={vouchers.appliedIn(id)} hasItems={id === PLATFORM_SLOT ? ticked.length > 0 : ticked.includes(id.at(-1)!)} scopeLabel={() => "scope"}
      onOpen={() => { setSlot(id); vouchers.open(id); }} />)}
    <CartVoucherDialog open={slot !== null} onOpenChange={(open) => { if (!open) { setSlot(null); vouchers.close(); } }} title="Vouchers"
      choices={slot ? vouchers.choices(slot) : []} appliedId={slot ? vouchers.appliedIn(slot)?.voucher.id : undefined} scopeLabel={() => "scope"}
      onApply={(choice) => vouchers.apply(slot!, choice)} onApplyCode={(code) => vouchers.applyCode(slot!, code)} />
  </>;
}
const render = (props: { ticked?: string[]; customerId?: string; codes?: string[] } = {}) => act(async () => {
  root.render(<Cart ticked={props.ticked ?? ["a", "b"]} codes={props.codes ?? []} customerId={"customerId" in props ? props.customerId : "customer-1"} onState={(state) => { result = state; }} />);
  await settle();
});
const usable = () => result.totals.vouchers.filter((entry) => !entry.problem).map((entry) => entry.voucher.code);
const button = (match: (element: TestElement) => boolean) => findOne(container, (element) => element.tagName === "BUTTON" && match(element));
const row = (slot: string) => button((element) => element.getAttribute("data-slot") === `voucher-${slot}`);
const option = (id: string) => button((element) => element.getAttribute("data-voucher") === id);
const press = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); await settle(); });
const isOpen = () => findElements(container, (element) => element.tagName === "SECTION").length === 1;
const checks = () => fetcher.mock.calls.map(([, options]) => JSON.parse(String(options.body)) as { code: string; intent: string; vendorDiscount: number });
const typeCode = async (code: string) => {
  const input = findOne(container, (element) => element.tagName === "INPUT");
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, code);
  await act(async () => { input.dispatchEvent(new TestEvent("input", { bubbles: true })); await settle(); });
  await act(async () => { findOne(container, (element) => element.tagName === "FORM").dispatchEvent(new TestEvent("submit", { bubbles: true })); await settle(); });
};

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => {
  vi.clearAllMocks();
  answers = {};
  respond = async (code) => Response.json({ data: answers[code] ? { valid: false, reasonCode: answers[code] } : { valid: true } });
  mocks.list.mockResolvedValue(all);
  mocks.byCodes.mockImplementation(async (codes: string[]) => all.filter((entry) => codes.includes(entry.code)));
  fetcher.mockImplementation((_url: string, options: RequestInit) => respond(JSON.parse(String(options.body)).code));
  vi.stubGlobal("fetch", fetcher);
  Object.assign(window, { location: { search: "", pathname: "/customer/cart" }, history: { replaceState } });
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

describe("cart vouchers", () => {
  it("keeps one voucher per vendor and one platform voucher", async () => {
    await render();
    for (const [slot, entry] of [["vendor-a", A10], ["vendor-b", B5], [PLATFORM_SLOT, PLAT], ["vendor-a", A15]] as const) {
      await act(async () => { expect(await result.apply(slot, entry)).toBeNull(); });
    }
    expect(usable().sort()).toEqual(["A15", "B5", "PLAT"]);
    expect(result.totals).toMatchObject({ subtotal: 150, discount: 40, total: 110 });
    expect(checks().at(-2)).toMatchObject({ code: "PLAT", intent: "apply", vendorDiscount: 15 });
    expect(onCodesChange).toHaveBeenLastCalledWith(["A15", "PLAT", "B5"]);

    await act(async () => { await result.apply("vendor-b", null); });
    expect(usable().sort()).toEqual(["A15", "PLAT"]);
    expect(onCodesChange).toHaveBeenLastCalledWith(["A15", "PLAT"]);
    expect(mocks.byCodes).not.toHaveBeenCalled();
  });

  it("loads vouchers once for the vendors in the cart", async () => {
    await render();
    await render({ ticked: ["a"] });
    await render({ ticked: [] });
    await render();
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.list).toHaveBeenCalledWith(["vendor-a", "vendor-b"], expect.any(AbortSignal));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("checks only the opened list, and only what could be used", async () => {
    await render();
    await press(row("vendor-a"));
    expect(checks().map(({ code, intent }) => [code, intent])).toEqual([["A15", "view"], ["A10", "view"]]);
  });

  it("greys out what the server refuses and says why", async () => {
    answers = { A15: "customerLimit" };
    await render();
    expect(row("vendor-a").textContent).toContain("Save up to RM15.00");
    await press(row("vendor-a"));
    expect(option("A15").getAttribute("disabled")).not.toBeNull();
    expect(option("A15").textContent).toContain("You have used this voucher");
    expect(option("A500").textContent).toContain("Add RM400.00 more");
    expect(row("vendor-a").textContent).toContain("Save up to RM10.00");
  });

  it("stops counting an applied voucher the server refuses", async () => {
    await render();
    await act(async () => { await result.apply("vendor-a", A15); });
    answers = { A15: "usedUp" };
    await press(row("vendor-a"));
    expect(result.totals.discount).toBe(0);
    expect(usable()).toEqual([]);
    expect(row("vendor-a").textContent).toContain("Fully redeemed");
  });

  it("applies on one tap and closes", async () => {
    await render();
    await press(row("vendor-a"));
    await press(option("A10"));
    expect(isOpen()).toBe(false);
    expect(row("vendor-a").textContent).toContain("RM10.00 off");
    expect(row("vendor-a").textContent).toContain("−RM10.00");

    await press(row("vendor-a"));
    expect(option("A10").getAttribute("aria-current")).toBe("true");
    const sent = fetcher.mock.calls.length;
    await press(option("A10"));
    expect(isOpen()).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(sent);

    await press(row("vendor-a"));
    await press(option(""));
    expect(result.applied).toEqual([]);
  });

  it("stays open with a message when the check fails", async () => {
    await render();
    await press(row("vendor-a"));
    respond = async () => new Response("{}", { status: 503 });
    await press(option("A10"));
    expect(isOpen()).toBe(true);
    expect(container.textContent).toContain("We couldn't check this voucher. Try again.");
    expect(result.applied).toEqual([]);
  });

  it("keeps an applied voucher that stops qualifying", async () => {
    await render();
    await act(async () => { await result.apply(PLATFORM_SLOT, PLAT); });
    await render({ ticked: ["b"] });
    expect(row(PLATFORM_SLOT).textContent).toContain("Add RM50.00 more");
    expect(usable()).toEqual([]);
    expect(result.totals.total).toBe(50);
    await render();
    expect(usable()).toEqual(["PLAT"]);
  });

  it("disables a row while none of its items are ticked", async () => {
    await render({ ticked: ["b"] });
    expect(row("vendor-a").getAttribute("disabled")).not.toBeNull();
    expect(row("vendor-a").textContent).toContain("Select items to use a voucher");
  });

  it.each([
    ["PLAT", "This code is a platform voucher."],
    ["B5", "This code is for another vendor."],
    ["NOPE", "Voucher code not found."],
    ["A500", "Add RM400.00 more"],
  ])("refuses the code %s in vendor A's list", async (code, message) => {
    await render();
    await press(row("vendor-a"));
    await typeCode(code);
    expect(findOne(container, (element) => element.getAttribute("role") === "alert").textContent).toBe(message);
    expect(result.applied).toEqual([]);
  });

  it("applies a typed code in its own list", async () => {
    await render();
    await press(row("vendor-a"));
    await typeCode(" a10 ");
    expect(isOpen()).toBe(false);
    expect(usable()).toEqual(["A10"]);
  });

  it("shows the vouchers chosen earlier", async () => {
    answers = { PLAT: "customerLimit" };
    await render({ codes: ["A10", "PLAT", "GONE"] });
    expect(checks().map(({ code, intent }) => [code, intent])).toEqual([["A10", "view"], ["PLAT", "view"]]);
    expect(usable()).toEqual(["A10"]);
    expect(result.dropped).toEqual(["GONE"]);
    expect(row(PLATFORM_SLOT).textContent).toContain("You have used this voucher");
    // Being refused, or unknown, is said; only the customer takes a voucher out.
    expect(codes).toEqual(["A10", "PLAT", "GONE"]);
    expect(onCodesChange).not.toHaveBeenCalled();
  });

  it("checks only the linked voucher as applied", async () => {
    Object.assign(window, { location: { search: "?claim=claim-1&from=hub", pathname: "/customer/cart" } });
    await render({ codes: ["A10", "PLAT"] });
    expect(checks().map(({ code, intent }) => [code, intent])).toEqual([["A10", "apply"], ["PLAT", "view"]]);
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/customer/cart?from=hub");
    expect(codes).toEqual(["A10", "PLAT"]);
  });

  it("keeps a voucher applied while the earlier ones are still loading", async () => {
    let answer!: (vouchers: Voucher[]) => void;
    mocks.byCodes.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    mocks.list.mockResolvedValue([A15]);
    await render({ codes: ["A10", "PLAT"] });
    await act(async () => { expect(await result.apply("vendor-a", A15)).toBeNull(); });
    await act(async () => { answer([A10, PLAT]); await settle(); });
    expect(usable()).toEqual(["A15", "PLAT"]);
    // A10 gave its place to the newer choice, so it is not reported as missing either.
    expect(codes).toEqual(["A15", "PLAT"]);
    expect(result.dropped).toEqual([]);
    expect(mocks.byCodes).toHaveBeenCalledExactlyOnceWith(["A10", "PLAT"]);
  });

  it("lets the newest of two vouchers for the same vendor win", async () => {
    await render({ codes: ["A15", "A10", "B5"] });
    expect(usable()).toEqual(["A15", "B5"]);
    expect(codes).toEqual(["A15", "B5"]);
  });

  it("removes nothing when the lookup fails or products cannot be read", async () => {
    mocks.byCodes.mockRejectedValue(new Error("offline"));
    mocks.list.mockResolvedValue([A15, B5]);
    await render({ codes: ["A10", "PLAT"] });
    expect(result.dropped).toEqual(["A10", "PLAT"]);
    await act(async () => { await result.apply("vendor-b", B5); });
    expect(codes).toEqual(["B5", "A10", "PLAT"]);
    await act(async () => root.unmount());

    mocks.byCodes.mockResolvedValue([A10]);
    onCodesChange.mockClear();
    root = createRoot(container as unknown as Element);
    await render({ codes: ["A10", "GONE"], ticked: [] });
    expect(result.dropped).toEqual([]);
    expect(onCodesChange).not.toHaveBeenCalled();
  });

  it("drops a code it has reported once the customer chooses again", async () => {
    await render({ codes: ["GONE", "PLAT"] });
    expect(result.dropped).toEqual(["GONE"]);
    await act(async () => { await result.apply("vendor-a", A10); });
    expect(codes).toEqual(["A10", "PLAT"]);
    expect(result.dropped).toEqual([]);
  });

  it("ignores an answer that arrives after the list was closed", async () => {
    await render();
    await press(row("vendor-a"));
    let answer!: (response: Response) => void;
    respond = () => new Promise((resolve) => { answer = resolve; });
    await press(option("A10"));
    await press(button((element) => element.getAttribute("data-close") !== null));
    await act(async () => { answer(Response.json({ data: { valid: true } })); await settle(); });
    expect(result.applied).toEqual([]);
  });

  it("forgets everything when the customer changes and asks nothing for a guest", async () => {
    await render();
    await act(async () => { await result.apply("vendor-a", A10); });
    await render({ customerId: undefined });
    expect(result.applied).toEqual([]);
    expect(result.totals.discount).toBe(0);
    expect(result.hasVouchers("vendor-a")).toBe(false);
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });
});
