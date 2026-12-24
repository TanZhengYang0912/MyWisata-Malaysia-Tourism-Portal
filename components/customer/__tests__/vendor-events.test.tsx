import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { resolvedLanguage: "en" },
  }),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/image", () => ({ default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => <span data-photo={src} aria-label={alt} className={className} /> }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR}</span> }));

import { VendorEvents } from "@/components/customer/vendor-events";
import type { VendorEvent } from "@/lib/promotion-campaigns/vendor-events";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;

const product = (id: string, price = 10) => ({ id, name: `Item ${id}`, kind: "product" as const, price, imageUrl: null });
const stop = (id: string, startsOn: string, endsOn: string, products = [product(`${id}-1`)]) => ({
  location: { id, name: `Place ${id}`, address: null, lat: null, lng: null, startsOn, endsOn, opensAt: "10:00", closesAt: "18:00" },
  stallNumber: `S-${id}`, registrationId: `r-${id}`, products,
});
const event = (stops: VendorEvent["stops"], overrides: Partial<VendorEvent> = {}): VendorEvent => ({ id: "e1", slug: "fair kl", title: "Fair KL", posterUrl: "https://img.test/poster.jpg", stops, ...overrides });

const show = (events: VendorEvent[]) => act(async () => { root.render(<VendorEvents events={events} vendorId="v1" locale="en" />); });
const segments = () => findElements(container, (element) => element.tagName === "BUTTON" && element.hasAttribute("aria-pressed"));
const products = () => findElements(container, (element) => element.hasAttribute("data-event-product"));
const hrefs = () => findElements(container, (element) => element.tagName === "A").map((link) => link.getAttribute("href"));

describe("VendorEvents", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-02T04:00:00Z")); // noon in Malaysia
  });
  afterAll(() => vi.useRealTimers());
  beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container as unknown as Element); });
  afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });

  it("opens the first of several locations and swaps date, place, stall and products on the second", async () => {
    await show([event([stop("a", "2026-11-01", "2026-11-03"), stop("b", "2026-11-10", "2026-11-12", [product("b-1", 0)])])]);
    expect(findOne(container, (element) => element.tagName === "SECTION").getAttribute("id")).toBe("events");
    expect(segments().map((button) => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["Place a", "true"], ["Place b", "false"]]);
    expect(container.textContent).toContain('ui.vendor.eventItems.stall {"stall":"S-a"}');
    expect(container.textContent).toContain("Item a-1");
    expect(container.textContent).not.toContain("S-b");

    await act(async () => { segments()[1].dispatchEvent(new TestEvent("click", { bubbles: true })); });
    expect(segments().map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    expect(container.textContent).toContain("Nov 10, 2026");
    expect(container.textContent).toContain('ui.vendor.eventItems.stall {"stall":"S-b"}');
    expect(container.textContent).toContain("Item b-1");
    expect(container.textContent).toContain("ui.vendor.eventItems.free");
    expect(container.textContent).not.toContain("S-a");
    expect(container.textContent).not.toContain("Item a-1");
    expect(hrefs()).toContain("/customer/events/fair%20kl/v1?stop=b");
  });

  it("has no location buttons for one stop, and links the title and the products", async () => {
    await show([event([stop("a", "2026-11-01", "2026-11-03")])]);
    expect(segments()).toHaveLength(0);
    expect(hrefs()).toEqual(["/customer/events/fair%20kl", "/customer/events/fair%20kl/v1?stop=a"]);
  });

  it("shows four of five products and See more", async () => {
    await show([event([stop("a", "2026-11-01", "2026-11-03", ["1", "2", "3", "4", "5"].map((id) => product(id)))])]);
    expect(products()).toHaveLength(4);
    expect(container.textContent).toContain("ui.actions.seeMore");
    await show([event([stop("a", "2026-11-01", "2026-11-03", ["1", "2", "3", "4"].map((id) => product(id)))])]);
    expect(products()).toHaveLength(4);
    expect(container.textContent).not.toContain("ui.actions.seeMore");
  });

  it("shows only the details of a stall without products", async () => {
    await show([event([stop("a", "2026-11-01", "2026-11-03", [])])]);
    expect(products()).toHaveLength(0);
    expect(findElements(container, (element) => element.tagName === "UL")).toHaveLength(2); // the events and the details
    expect(container.textContent).toContain("Place a");
  });

  it("shows a placeholder when there is no poster", async () => {
    await show([event([stop("a", "2026-11-01", "2026-11-03", [])])]);
    expect(findElements(container, (element) => element.hasAttribute("data-photo-placeholder"))).toHaveLength(0);
    await show([event([stop("a", "2026-11-01", "2026-11-03", [])], { posterUrl: null })]);
    expect(findElements(container, (element) => element.hasAttribute("data-photo-placeholder"))).toHaveLength(1);
  });

  it("says Now on while the first stop runs and Upcoming before it, but not in the server HTML", async () => {
    const running = event([stop("a", "2026-11-01", "2026-11-03")]);
    await show([running]);
    expect(container.textContent).toContain("ui.shop.nowOn");
    await show([event([stop("a", "2026-11-05", "2026-11-06")])]);
    expect(container.textContent).toContain("ui.shop.upcoming");
    expect(container.textContent).not.toContain("ui.shop.nowOn");
    expect(renderToStaticMarkup(<VendorEvents events={[running]} vendorId="v1" locale="en" />)).not.toContain("ui.shop.nowOn");
  });

  it("claims neither once the only stop has closed for good", async () => {
    vi.setSystemTime(new Date("2026-11-02T11:00:00Z")); // 7 pm on the last day
    await show([event([stop("a", "2026-11-01", "2026-11-02")])]);
    expect(container.textContent).not.toContain("ui.shop.nowOn");
    expect(container.textContent).not.toContain("ui.shop.upcoming");
    vi.setSystemTime(new Date("2026-11-02T04:00:00Z"));
  });

  it("keeps the No upcoming event message when there is none", async () => {
    await show([]);
    expect(container.textContent).toContain("ui.vendor.eventItems.noUpcomingEvent");
  });
});
