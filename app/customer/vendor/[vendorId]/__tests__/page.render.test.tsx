import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ page: {} as Record<string, unknown>, events: [] as unknown[] }));
const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${Object.values(options).join(" ")}` : key);

vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not-found"); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/lib/i18n/server", () => ({ getServerTranslation: async () => ({ t }), getRequestLocale: async () => "en" }));
vi.mock("@/lib/cache/catalogue-cache", () => ({ getCachedPublicVendorPage: async () => state.page, getCachedOutletRatings: async () => [] }));
vi.mock("@/lib/promotion-campaigns/public-cached", () => ({ getCachedPublicPromotionCampaignsResult: async () => ({ campaigns: [] }) }));
vi.mock("@/lib/promotion-campaigns/vendor-events", () => ({ vendorEvents: () => state.events }));
vi.mock("@/lib/content-translations/server", () => ({ readCachedPublicTranslationsFromSources: async () => new Map() }));
vi.mock("@/lib/supabase/service", () => {
  const query: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }) };
  for (const method of ["select", "eq", "is", "or", "order", "limit"]) query[method] = () => query;
  return { createServiceClient: () => ({ from: () => query }) };
});
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText }: { sourceText: string }) => <>{sourceText}</> }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: ({ layout }: { layout: string }) => <button data-part={`share-${layout}`} /> }));
vi.mock("@/components/customer/outlet-chat-button", () => ({ OutletChatButton: ({ outlets }: { outlets: { id: string }[] }) => <button data-part="chat" data-outlets={outlets.map((outlet) => outlet.id).join()} /> }));
vi.mock("@/components/customer/shop-products", () => ({
  ShopSearch: () => <div data-part="search" />,
  ShopProducts: ({ listings }: { listings: { name: string; vendorName?: string }[] }) => <section data-part="products">{listings.map((listing) => listing.name).join(",")}</section>,
}));
vi.mock("@/components/customer/shop-header", () => ({
  ShopHeader: ({ name, meta, about, facts, actions, tabs }: { name: React.ReactNode; meta: React.ReactNode; about: React.ReactNode; facts: { label: string; value: React.ReactNode }[]; actions: React.ReactNode; tabs: { id: string }[] }) => (
    <div data-part="header" data-tabs={tabs.map((tab) => tab.id).join()}><h1>{name}</h1>{meta}<i>{about}</i>{facts.map((fact) => <p key={fact.label}>{fact.label}={fact.value}</p>)}{actions}</div>
  ),
}));
vi.mock("@/components/customer/vendor-events", () => ({ VendorEvents: ({ events }: { events: unknown[] }) => <section data-part="events" data-count={events.length} /> }));
vi.mock("@/components/customer/merchant-vouchers", () => ({ MerchantVouchers: () => <section data-part="vouchers" /> }));
vi.mock("@/components/customer/vendor-location-list", () => ({ VendorLocationList: ({ locations }: { locations: unknown[] }) => <div data-part="outlets" data-count={locations.length} /> }));
vi.mock("@/components/customer/vendor-reviews-list", () => ({ VendorReviewsList: () => <div data-part="reviews" /> }));

import VendorBrandPage from "../page";

const outlet = (id: string) => ({ id, name: `Outlet ${id}`, city: "Ipoh", state: "Perak", address: null, lat: null, lng: null, operating_hours: null, outlet_pages: null });
const product = (id: string, name: string, patch = {}) => ({ id, name, product_type: "food", requires_booking: false, base_price: 5, cover_url: null, outlet_id: "a", tags: [], outlet_offers: [], ...patch });
const photo = (name: string) => ({ url: `https://e.test/${name}.jpg`, alt_text: null, media_type: "gallery", sort_order: 1 });

function setPage(patch: Record<string, unknown> = {}, vendor: Record<string, unknown> = {}) {
  state.page = {
    vendor: { id: "v1", name: "Kopi Co", slug: "kopi", description: "Since 1907.", logo_url: null, cover_url: null, business_type: "restaurant", created_at: "2026-07-31T17:00:00Z", featured_product_ids: ["p2"], kind: "shop", ...vendor },
    outlets: [outlet("a"), outlet("b")],
    products: [product("p1", "Apam"), product("p2", "Cendol"), product("p3", "Hidden", { outlet_id: null })],
    managedPlaces: [], vendorMedia: [photo("1"), photo("2"), photo("3")], outletMedia: [], metricRows: [],
    reviewPage: { items: [] }, reviewSummary: { total: 7, rating: 4.4, buckets: [] },
    ...patch,
  };
}
const render = async () => renderToStaticMarkup(await VendorBrandPage({ params: Promise.resolve({ vendorId: "v1" }) }));
const parts = (markup: string) => [...markup.matchAll(/data-part="([^"]+)"/g)].map((match) => match[1]);

beforeEach(() => { state.events = [{ id: "e1" }]; setPage(); });

describe("customer vendor page", () => {
  it("lists every part in order, with share and chat as the only actions", async () => {
    const markup = await render();
    expect(parts(markup)).toEqual(["share-menu", "search", "header", "chat", "events", "vouchers", "products", "outlets", "reviews"]);
    expect(markup).toContain('data-tabs="events,products,outlets,reviews"');
    expect(markup).toContain('data-outlets="a,b"');
    expect(markup).toContain('id="locations"');
    expect(markup.match(/<img /g)).toHaveLength(3);
    expect(markup.indexOf('id="gallery"')).toBeGreaterThan(markup.indexOf('data-part="outlets"'));
    expect(markup.indexOf('id="gallery"')).toBeLessThan(markup.indexOf('id="reviews"'));
  });

  it("puts featured products first and leaves out a product no public outlet sells", async () => {
    expect(await render()).toContain(">Cendol,Apam<");
  });

  it("shows the facts row by row, with the joined month in Malaysia time", async () => {
    const markup = await render();
    expect([...markup.matchAll(/<p>(.*?)<\/p>/g)].map((match) => match[1])).toEqual([
      "ui.shop.facts.products=2", "ui.shop.facts.rating=ui.shop.reviewCount 7 4.4", "ui.shop.facts.outlets=2", "ui.shop.facts.joined=Aug 2026",
    ]);
    expect(markup).toContain("Since 1907.");
  });

  it("links the outlet count of a single-outlet vendor and drops the Outlets tab and section", async () => {
    setPage({ outlets: [outlet("a")] });
    const markup = await render();
    expect(markup).toMatch(/ui\.shop\.facts\.outlets=<a href="\/customer\/outlets\/a"[^>]*>1<\/a>/);
    expect(parts(markup)).not.toContain("outlets");
    expect(markup).toContain('data-tabs="events,products,reviews"');
  });

  it("leaves out events, gallery and reviews when there are none", async () => {
    state.events = [];
    setPage({ vendorMedia: [], reviewSummary: { total: 0, rating: 0, buckets: [] } });
    const markup = await render();
    expect(markup).toContain('data-tabs="products,outlets"');
    expect(parts(markup)).not.toContain("events");
    expect(parts(markup)).not.toContain("reviews");
    expect(markup).not.toContain('id="gallery"');
    expect(markup).toContain("ui.shop.facts.rating=ui.shop.noReviews");
  });

  it("keeps Reviews beside Products for a shop with nothing else to show", async () => {
    state.events = [];
    setPage({ outlets: [], products: [], reviewSummary: { total: 0, rating: 0, buckets: [] } });
    const markup = await render();
    expect(markup).toContain('data-tabs="products,reviews"');
    expect(parts(markup)).not.toContain("search");
    expect(parts(markup)).not.toContain("chat");
  });

  it("gives an event vendor events and reviews only, even without an upcoming event", async () => {
    state.events = [];
    setPage({ outlets: [], products: [] }, { kind: "event" });
    const markup = await render();
    expect(parts(markup)).toEqual(["share-menu", "header", "events", "vouchers", "reviews"]);
    expect(markup).toContain('data-tabs="events,reviews"');
    expect(markup).toContain("ui.vendor.eventItems.eventPartner");
    expect(markup).not.toContain("ui.labels.verifiedVendor");
    expect(markup).not.toContain("ui.shop.facts.products");
    expect(markup).not.toContain("ui.shop.facts.outlets");
  });
});
