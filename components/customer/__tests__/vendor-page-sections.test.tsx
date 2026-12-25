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
vi.mock("@/components/shared/share-button", () => ({ ShareButton: () => <button type="button">Share</button> }));

import { VendorLocationList } from "@/components/customer/vendor-location-list";
import { VendorSectionNav } from "@/components/customer/vendor-section-nav";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
async function render(element: React.ReactElement) { await act(async () => { root.render(element); }); }
async function click(element: TestElement) { await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); }); }
const nextPage = () => findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "accessibility.nextPage");

const location = (index: number) => ({ id: `o${index}`, name: `Outlet ${index}`, vendorName: "Kopi Co", city: "Ipoh", state: "Perak", imageUrl: null, operatingHours: null as { mon: { open: string; close: string } } | null, href: `/customer/outlets/o${index}` });

describe("vendor page sections", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-02T02:00:00Z"));
  });
  afterAll(() => vi.useRealTimers());
  beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container as unknown as Element); });
  afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });

  it("pages the outlet tiles four at a time, with a pager only above four", async () => {
    await render(<VendorLocationList locations={Array.from({ length: 6 }, (_, index) => location(index))} />);
    const cards = () => findElements(container, (element) => element.hasAttribute("data-outlet-card"));
    expect(cards()).toHaveLength(4);
    expect(cards()[0].getAttribute("data-card-frame")).toBe("tile");
    await click(nextPage());
    expect(cards()).toHaveLength(2);
    expect(findElements(container, (element) => element.tagName === "A").map((link) => link.getAttribute("href"))).toContain("/customer/outlets/o5");
    await render(<VendorLocationList locations={Array.from({ length: 4 }, (_, index) => location(index))} />);
    expect(cards()).toHaveLength(4);
    expect(findElements(container, (element) => element.getAttribute("data-slot") === "pagination")).toHaveLength(0);
  });

  it("names the outlet with its city and Open now, and leaves the status out without hours", async () => {
    const open = { ...location(1), operatingHours: { mon: { open: "09:00", close: "17:00" } } };
    await render(<VendorLocationList locations={[open, location(2)]} />);
    const [first, second] = findElements(container, (element) => element.hasAttribute("data-outlet-card"));
    expect(first.textContent).toContain("Outlet 1");
    expect(first.textContent).toContain("Ipoh");
    expect(first.textContent).toContain("ui.operatingHours.openNow");
    expect(second.textContent).not.toContain("ui.operatingHours");
    expect(container.textContent).not.toContain("ui.vendor.directions");
  });

  it("lists only the sections it is given, and hides with fewer than two", () => {
    const markup = renderToStaticMarkup(<VendorSectionNav items={[{ id: "about", label: "About" }, { id: "reviews", label: "Reviews (2)" }]} />);
    expect(markup.match(/<a /g)).toHaveLength(2);
    expect(markup).toContain('href="#reviews"');
    // Tabs share the row evenly.
    expect(markup.match(/flex-1[^"]*text-center/g)).toHaveLength(2);
    expect(renderToStaticMarkup(<VendorSectionNav items={[{ id: "about", label: "About" }]} />)).toBe("");
  });
});
