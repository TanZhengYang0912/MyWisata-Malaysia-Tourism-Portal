import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { DiscoveryResult } from "@/backend/core/types";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";
import { SHOW_FEATURED_HIGHLIGHTS } from "@/app/customer/customer-home-client";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock("@/components/providers/saved-destinations", () => ({ useSavedDestinations: () => ({ savedStates: new Set<string>(), toggleSaved: vi.fn() }) }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => true }));
vi.mock("@/components/customer/activity-card", () => ({ ActivityCard: () => null }));
vi.mock("@/components/customer/product-card", () => ({
  ProductCard: ({ listing, onSponsoredClick }: { listing: { id: string }; onSponsoredClick?: () => void }) => <a data-testid={`card-${listing.id}`} href="#" onClick={onSponsoredClick}>{listing.id}</a>,
}));
vi.mock("@/components/customer/save-toggle-button", () => ({ SaveToggleButton: () => null }));
vi.mock("@/components/customer/promotion-campaign-spotlight", () => ({ PromotionCampaignSpotlight: () => <div data-campaign-spotlight="" /> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));
vi.mock("@/components/customer/home-destination-worm-indicator", () => ({ HomeDestinationWormIndicator: () => null }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const item = (id: string, placementId?: string) => ({
  id, name: id, price: 10, rating: 0, reviews: 0, requiresBooking: false, image: null, description: null,
  outlet: { id: `o-${id}`, vendorId: "v", city: "Ipoh", state: "Perak", verified: true, open: true },
  salesSummary: { outletCount: 1, fromPrice: 10 },
  sponsorship: placementId ? { placementId, label: "Sponsored" as const } : null,
}) as unknown as DiscoveryResult;

describe("Home Featured Highlights sponsored analytics", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));

  beforeAll(async () => {
    document = installTestDom();
    // The hero looks for the customer header, which this test does not render.
    Object.assign(document, { querySelector: () => null });
    ({ createRoot } = await import("react-dom/client"));
  });
  beforeEach(() => {
    // The carousel counts a page as seen once it has stayed put for 300ms.
    vi.useFakeTimers();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  const events = () => fetchMock.mock.calls.map((call) => {
    const [url, init] = call as unknown as [string, RequestInit];
    return [url, JSON.parse(String(init.body)).eventType];
  });

  it.skipIf(SHOW_FEATURED_HIGHLIGHTS)("renders nothing and records no sponsored impressions while Featured Highlights is hidden", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[item("paid", "pl-1"), item("plain")]} />); });
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(container.textContent).not.toContain("ui.home.featuredHighlights");
    expect(events()).toEqual([]);
  });

  // The analytics below only apply while the shelf is shown; they run again once it is re-enabled.
  it.skipIf(!SHOW_FEATURED_HIGHLIGHTS)("records one impression per placement across re-renders and a click on a sponsored card only", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    const items = [item("paid", "pl-1"), item("plain")];
    await act(async () => { root.render(<CustomerHomeClient highlightItems={items} />); });
    await act(async () => { vi.advanceTimersByTime(300); });
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[...items]} />); });
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(events()).toEqual([["/api/sponsored-placements/pl-1/events", "impression"]]);

    await act(async () => { findOne(container, (element) => element.getAttribute("data-testid") === "card-plain").dispatchEvent(new TestEvent("click", { bubbles: true })); });
    await act(async () => { findOne(container, (element) => element.getAttribute("data-testid") === "card-paid").dispatchEvent(new TestEvent("click", { bubbles: true })); });
    expect(events()).toEqual([
      ["/api/sponsored-placements/pl-1/events", "impression"],
      ["/api/sponsored-placements/pl-1/events", "click"],
    ]);
  });

  it.skipIf(!SHOW_FEATURED_HIGHLIGHTS)("records impressions only once the first page has stayed put for 300ms, and only for that page", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    // Without matchMedia (no desktop query) a page holds 2 cards, so pl-3 sits on page 2.
    const items = [item("a", "pl-1"), item("b", "pl-2"), item("c", "pl-3")];
    await act(async () => { root.render(<CustomerHomeClient highlightItems={items} />); });
    await act(async () => { vi.advanceTimersByTime(299); });
    expect(events()).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(events()).toEqual([
      ["/api/sponsored-placements/pl-1/events", "impression"],
      ["/api/sponsored-placements/pl-2/events", "impression"],
    ]);
  });

  const fiesta = {
    id: "c1", slug: "demo-popup-fiesta", title: "Pop-up Fiesta", summary: "", description: "", posterUrl: null, operatingHours: null,
    startsAt: "2026-10-01T00:00:00+08:00", endsAt: "2026-12-31T23:59:59+08:00", visibility: "live", locations: [], vendors: [],
  } as PromotionCampaignPublic;
  const spotlight = () => findElements(container, (element) => element.getAttribute("data-campaign-spotlight") !== null);
  const hero = () => findElements(container, (element) => element.getAttribute("aria-roledescription") === "ui.accessibility.carousel");

  it("zero campaigns shows the campaign empty card, not the hero", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[]} campaigns={[]} />); });
    expect(spotlight()).toHaveLength(1);
    expect(hero()).toHaveLength(0);
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[]} campaigns={[{ slot: 1, campaign: fiesta, card: null }]} />); });
    expect(spotlight()).toHaveLength(0);
    expect(hero()).toHaveLength(1);
    // The hero holds the page's one h1, visually hidden; the event title is its h2.
    expect(findElements(container, (element) => element.tagName === "H1").map((element) => element.textContent)).toEqual(["ui.home.placesToGo"]);
  });

  it("renders no vendor sections", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[]} campaigns={[{ slot: 1, campaign: fiesta, card: null }]} />); });
    const text = container.textContent ?? "";
    for (const heading of ["ui.home.eventFeaturedPartners", "ui.home.nearbyPartners", "ui.home.featuredPartners"]) expect(text).not.toContain(heading);
    expect(findElements(container, (element) => (element.getAttribute("href") ?? "").startsWith("/customer/vendors"))).toHaveLength(0);
  });
});
