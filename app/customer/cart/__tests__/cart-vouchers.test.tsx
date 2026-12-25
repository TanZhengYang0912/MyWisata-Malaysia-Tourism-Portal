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
const settle = async () => { for (let index = 0; index < 12; index += 1) await Promise.resolve(); };

function Cart({ ticked, customerId, onState }: { ticked: string[]; customerId?: string; onState: (state: typeof result) => void }) {
  const lines = ticked.map((id) => ({ activityId: id, variantId: "", qty: 1 }));
  const vouchers = useCartVouchers({
    customerId, vendorIds: ["vendor-a", "vendor-b"],
    items: lines.map((line) => ({ productId: line.activityId, outletId: `${line.activityId}-outlet`, quantity: 1, unitPrice: line.activityId === "a" ? 100 : 50 })),
    price: (list) => cartTotals(lines, activities, list, new Date("2026-07-10T00:00:00Z")),
  });
  const [slot, setSlot] = useState<string | null>(null);
  React.useEffect(() => { onState(vouchers); });
  return <>
    {["vendor-a", "vendor-b", PLATFORM_SLOT].filter(vouchers.hasVouchers).map((id) => <CartVoucherRow key={id} slot={id} name={id} choices={vouchers.choices(id)}
      applied={vouchers.appliedIn(id)} hasItems={id === PLATFORM_SLOT ? ticked.length > 0 : ticked.includes(id.at(-1)!)} scopeLabel={() => "scope"}
      onOpen={() => { setSlot(id); vouchers.open(id); }} />)}
    <CartVoucherDialog open={slot !== null} onOpenChange={(open) => { if (!open) { setSlot(null); vouchers.close(); } }} title="Vouchers"
      choices={slot ? vouchers.choices(slot) : []} appliedId={slot ? vouchers.appliedIn(slot)?.voucher.id : undefined} scopeLabel={() => "scope"}
      onApply={(choice) => vouchers.apply(slot!, choice)} onApplyCode={(code) => vouchers.applyCode(slot!, code)} />
  </>;
}
const render = (props: { ticked?: string[]; customerId?: string } = {}) => act(async () => {
  root.render(<Cart ticked={props.ticked ?? ["a", "b"]} customerId={"customerId" in props ? props.customerId : "customer-1"} onState={(state) => { result = state; }} />);
  await settle();
});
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
    expect(result.usableCodes.sort()).toEqual(["A15", "B5", "PLAT"]);
    expect(result.totals).toMatchObject({ subtotal: 150, discount: 40, total: 110 });
    expect(checks().at(-2)).toMatchObject({ code: "PLAT", intent: "apply", vendorDiscount: 15 });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/customer/cart?voucher=B5&voucher=PLAT&voucher=A15");

    await act(async () => { await result.apply("vendor-b", null); });
    expect(result.usableCodes.sort()).toEqual(["A15", "PLAT"]);
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/customer/cart?voucher=PLAT&voucher=A15");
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
    expect(result.usableCodes).toEqual([]);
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
    expect(result.usableCodes).toEqual([]);
    expect(result.totals.total).toBe(50);
    await render();
    expect(result.usableCodes).toEqual(["PLAT"]);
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
    expect(result.usableCodes).toEqual(["A10"]);
  });

  it("restores vouchers from the address", async () => {
    Object.assign(window, { location: { search: "?voucher=A10&voucher=PLAT&voucher=GONE", pathname: "/customer/cart" } });
    answers = { PLAT: "customerLimit" };
    await render();
    expect(checks().map(({ code, intent }) => [code, intent])).toEqual([["A10", "view"], ["PLAT", "view"]]);
    expect(result.usableCodes).toEqual(["A10"]);
    expect(result.dropped).toEqual(["GONE"]);
    expect(row(PLATFORM_SLOT).textContent).toContain("You have used this voucher");
  });

  it("counts a voucher opened from the voucher page as applied", async () => {
    Object.assign(window, { location: { search: "?voucher=A10&claim=claim-1", pathname: "/customer/cart" } });
    await render();
    expect(checks()).toMatchObject([{ code: "A10", intent: "apply" }]);
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/customer/cart?voucher=A10");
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
