import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import type { OutletPageBlock, OutletPageDocument, OutletRendererOutlet, OutletRendererProduct } from "@/components/outlet/outlet-block-types";
import type { VendorLocationRow } from "@/components/customer/vendor-location-list";

vi.mock("react-i18next", () => {
  const t = (key: string, options?: Record<string, unknown>) => key === "common:format.label" ? `${options?.text}:` : key;
  return { useTranslation: () => ({ t, i18n: { resolvedLanguage: "en", language: "en" } }) };
});
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/content-translations/client-batcher", () => ({ requestContentTranslation: () => new Promise(() => {}) }));
// Loading these modules creates a Supabase client; no provider is mounted here.
vi.mock("@/backend/domains/catalogue", () => ({}));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => { throw new Error("no customer provider in a preview"); } }));
vi.mock("@/components/providers/cart", () => ({ useCart: () => { throw new Error("no customer provider in a preview"); } }));
vi.mock("@/components/customer/merchant-vouchers", () => ({ MerchantVouchers: ({ vouchers }: { vouchers: { name: string }[] }) => <div data-claim="">{vouchers.map((voucher) => voucher.name)}</div> }));
vi.mock("@/components/customer/vendor-reviews-list", () => ({ VendorReviewsList: (props: { reviewsUrl: string; returnTo: string; totalReviews: number }) => <div data-reviews={props.reviewsUrl} data-return={props.returnTo} data-total={props.totalReviews} /> }));

import { OutletPageRenderer } from "@/components/outlet/outlet-page-renderer";

const block = (type: OutletPageBlock["type"], extra: Partial<OutletPageBlock> = {}): OutletPageBlock => ({ id: type, type, x: 0, y: 0, w: 6, h: 2, ...extra });
const doc = (extra: Partial<OutletPageDocument> = {}): OutletPageDocument => ({
  version: 1, hero: { id: "hero", type: "hero", title: "Hero", body: "" }, blocks: [], gallery: [], brandColour: "#0f172a", fontFamily: "sans-serif", featuredIds: [], seoTitle: "", seoDescription: "", ...extra,
});
const day = { open: "09:00", close: "18:00" };
const hours = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: { closed: true } };
const outlet: OutletRendererOutlet = { id: "o1", name: "Kopi House — Muar", vendorId: "v1", vendorName: "Kopi House" };
const product: OutletRendererProduct = { id: "p1", name: "Local Tea", base_price: 15, outlet_id: "o1" };
const row = (id: string): VendorLocationRow => ({ id, name: `Outlet ${id}`, vendorName: "Kopi House", city: "Muar", state: "Johor", imageUrl: null, operatingHours: null, href: `/customer/outlets/${id}` });
type Props = React.ComponentProps<typeof OutletPageRenderer>;
const shop: NonNullable<Props["shop"]> = { claimableVouchers: [], rating: null, reviews: [], reviewBuckets: [], otherOutlets: [] };
const html = (props: Partial<Props> = {}) => renderToStaticMarkup(<OutletPageRenderer document={doc()} outlet={outlet} products={[product]} mode="public" {...props} />);
const faq = block("faq", { faqItems: [
  { id: "1", question: "Do I book?", answer: "Yes, online." },
  { id: "2", question: "Parking?", answer: "On the street." },
  { id: "3", question: " ", answer: "No question" },
  { id: "4", question: "No answer", answer: "" },
] });
const photos = [{ url: "/a.jpg", alt: "Counter" }, { url: "/b.jpg" }];

describe("outlet shop page", () => {
  it("shows complete FAQ items only, under the gallery", () => {
    const markup = html({ published: true, document: doc({ blocks: [faq], gallery: photos }) });
    expect(markup.match(/<details/g)).toHaveLength(2);
    expect(markup).toContain("Yes, online.");
    expect(markup).not.toContain("No question");
    expect(markup).not.toContain("No answer");
    expect(markup).toContain("ui.shop.gallery");
    expect(markup).toContain('alt="Counter"');
    expect(markup.indexOf('id="gallery"')).toBeLessThan(markup.indexOf('id="faq"'));
  });

  it("leaves out the gallery and its tab when there are no photos", () => {
    const markup = html({ shop });
    expect(markup).not.toContain("ui.shop.gallery");
    expect(markup).toContain("ui.shop.faq");
    expect(markup).not.toContain('href="#gallery"');
  });

  it("answers from the outlet's data until the manager publishes a FAQ", () => {
    const document = doc({ blocks: [faq], gallery: photos });
    const automatic = html({ shop, document });
    expect(automatic).toContain("ui.outletFaq.orderQuestion");
    expect(automatic).toContain("ui.outletFaq.bookingAnswer.none");
    expect(automatic).not.toContain("Do I book?");
    const published = html({ shop, document, published: true });
    expect(published).toContain("Do I book?");
    expect(published).not.toContain("ui.outletFaq.");
  });

  it("answers booking and opening hours only from what the outlet has", () => {
    const booked = { ...product, id: "p2", requires_booking: true };
    expect(html({ shop, products: [product, booked] })).toContain("ui.outletFaq.bookingAnswer.some");
    expect(html({ shop, products: [booked] })).toContain("ui.outletFaq.bookingAnswer.all");
    expect(html({ shop, products: [] })).not.toContain("ui.outletFaq.bookingQuestion");
    expect(html({ shop, products: [{ ...product, product_type: "digital" }] })).not.toContain("ui.outletFaq.pickupQuestion");
    expect(html({ shop })).not.toContain("ui.outletFaq.hoursQuestion");
    expect(html({ shop, outlet: { ...outlet, operating_hours: {} } })).not.toContain("ui.outletFaq.hoursQuestion");
    const answer = (operating_hours: unknown) => /ui\.outletFaq\.hoursQuestion[\s\S]*?<p[^>]*>([^<]*)<\/p>/.exec(html({ shop, outlet: { ...outlet, operating_hours } }))?.[1];
    expect(answer({ ...hours, sun: day })).toBe("ui.outletFaq.everyDay");
    expect(answer(hours)?.split("\n")).toHaveLength(7);
    expect(answer(hours)).toContain("ui.labels.days.sun: ui.operatingHours.closed");
  });

  it("lists the coming one-off days under the weekly hours", () => {
    const date = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const markup = html({ shop, outlet: { ...outlet, operating_hours: { ...hours, [date]: { closed: true } } } });
    expect(markup.match(/data-special-day="([^"]+)"/)?.[1]).toBe(date);
    expect(html({ shop, outlet: { ...outlet, operating_hours: hours } })).not.toContain("data-special-day");
  });

  it("previews photos without anything to press", () => {
    const markup = html({ document: doc({ gallery: photos }) });
    expect(markup).toContain('alt="Counter"');
    expect(markup).not.toContain("<button");
    expect(html({ shop, document: doc({ gallery: photos }) })).toContain("ui.shop.enlargePhoto");
  });

  it("shows the manager's other blocks only when the page is published", () => {
    const document = doc({ blocks: [block("intro", { title: "Welcome to this outlet", body: "Hello" }), block("contact", { title: "Find us here" }), faq] });
    const draft = html({ document });
    expect(draft).not.toContain("Welcome to this outlet");
    expect(draft).not.toContain("Do I book?");
    const published = html({ document, published: true });
    expect(published).toContain("Welcome to this outlet");
    expect(published).not.toContain("Find us here");
    expect(html({ published: true, document: doc({ blocks: [block("amenities", { title: "What we have" })] }) })).toContain("What we have");
  });

  it("shows contact and good-to-know rows only with data, and directions only with an address", () => {
    const bare = html({ outlet: { ...outlet, city: "Muar", state: "Johor" } });
    for (const text of ["ui.shop.facts.phone", "ui.shop.facts.email", "ui.shop.facts.goodFor", "ui.shop.facts.goodToKnow", "ui.shop.facts.hours", "ui.shop.facts.rating", "ui.actions.getDirections"]) expect(bare).not.toContain(text);
    expect(bare).toContain("Muar, ");
    const full = html({ outlet: { ...outlet, address: "1 Jalan Maharani", phone: "+6012", email: "a@b.my", pet_friendly: true, badgeSlugs: ["hidden_gem"], operating_hours: hours } });
    const labels = ["address", "hours", "phone", "email", "goodFor", "goodToKnow"].map((key) => full.indexOf(`ui.shop.facts.${key}`));
    expect(labels).toEqual([...labels].sort((left, right) => left - right));
    expect(labels[0]).toBeGreaterThan(0);
    expect(full).toContain("ui.actions.getDirections");
    const address = (street: string) => html({ outlet: { ...outlet, address: street, city: "Muar", state: "Johor" } });
    expect(address("1 Jalan Maharani")).toContain("1 Jalan Maharani, Muar, ");
    expect(address("1 Jalan Maharani, Muar")).not.toContain("Muar, Muar");
    expect(full).toContain('href="tel:+6012"');
    expect(full).toContain("ui.outlet.petFriendly");
    expect(full).not.toContain("ui.labels.wheelchairAccessible");
  });

  it("previews without customer providers, buttons, search, reviews or other outlets", () => {
    const markup = html({ outlet: { ...outlet, operating_hours: hours, address: "1 Jalan Maharani" }, products: Array.from({ length: 9 }, (_, index) => ({ ...product, id: `p${index}`, name: `Tea ${index}` })) });
    expect(markup).toContain("Tea 7");
    expect(markup).not.toContain("Tea 8");
    expect(markup.slice(0, markup.indexOf("ui.shop.faq"))).not.toContain("<details");
    for (const text of ["<button", "data-reviews", "data-claim", 'id="outlets"', 'type="search"']) expect(markup).not.toContain(text);
  });

  it("orders the tabs Products, Gallery, FAQ, Reviews and keeps other outlets out of them", () => {
    const markup = html({ shop: { ...shop, otherOutlets: [row("o2")] }, document: doc({ gallery: photos }) });
    expect([...markup.matchAll(/href="#([^"]+)"/g)].map((match) => match[1])).toEqual(["products", "gallery", "faq", "reviews"]);
    for (const id of ["products", "gallery", "faq", "reviews", "outlets"]) expect(markup).toContain(`id="${id}"`);
  });

  it("adds chat, rating, vouchers, reviews and other outlets on the public page", () => {
    const markup = html({ shop: {
      ...shop, actions: <span>Chat here</span>, rating: { value: 4.4, count: 5 }, otherOutlets: [row("o2")],
      claimableVouchers: [{ id: "c1", code: "C", name: "Claim me" }],
    }, vouchers: [{ id: "x", code: "X", name: "Only for blocks" }] });
    for (const text of ["Chat here", "ui.shop.reviewCount", "Claim me", 'data-reviews="/api/outlets/o1/reviews"', 'data-return="/customer/outlets/o1"', 'data-total="5"', 'id="outlets"', 'href="#reviews"']) expect(markup).toContain(text);
    expect(markup).not.toContain("Only for blocks");
    const single = html({ shop });
    expect(single).toContain("ui.shop.noReviews");
    expect(single).not.toContain('id="outlets"');
  });
});

describe("outlet hours", () => {
  let document: TestDocument;
  let createRoot: typeof import("react-dom/client").createRoot;
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });
  afterEach(() => vi.useRealTimers());

  it.each([["2026-12-25T04:00:00Z", "ui.operatingHours.openNow"], ["2026-12-25T14:00:00Z", "ui.operatingHours.closedNow"]])("at %s shows %s after mount and lists seven days", async (now, status) => {
    vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
    const container = document.createElement("div");
    const root = createRoot(container as unknown as HTMLElement);
    await act(async () => root.render(<OutletPageRenderer document={doc()} outlet={{ ...outlet, operating_hours: hours }} mode="public" shop={shop} />));
    // Once in the badge, once in the hours row.
    expect(container.textContent.split(status)).toHaveLength(3);
    for (const key of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) expect(container.textContent).toContain(`ui.labels.days.${key}`);
    await act(async () => root.unmount());
  });
});

describe("hotels through the renderer", () => {
  const hotel: OutletRendererOutlet = { ...outlet, wheelchair_accessible: false, stay: { checkIn: "2026-12-26", checkOut: "2026-12-27", nights: 1, rooms: 1, adults: 1, checkInTime: "15:00", checkOutTime: null, policies: null, about: null, amenities: [{ code: "breakfast", label: "Breakfast", icon: "coffee" }], rating: 0, reviews: 0 } };
  const intro = block("intro", { title: "Our story", body: "Hello" });
  const page = (props: Partial<Props>) => html({ outlet: hotel, products: [{ ...product, category_slug: "accommodation" }], ...props });

  it("shows managers' blocks only when published, without those the page already covers", () => {
    const document = doc({ blocks: [intro, block("contact", { title: "Find us here" }), block("hours", { title: "Our hours" }), faq] });
    expect(page({ document })).not.toContain("Our story");
    const published = page({ document, published: true });
    expect(published).toContain("Our story");
    for (const text of ["Find us here", "Our hours"]) expect(published).not.toContain(text);
  });

  it("answers from the hotel's data until the manager publishes a FAQ", () => {
    const automatic = page({ document: doc({ blocks: [faq] }) });
    for (const key of ["bookRoomQuestion", "checkInAnswer", "breakfastQuestion", "ui.outletFaq.no"]) expect(automatic).toContain(key);
    expect(automatic).not.toContain("parkingQuestion");
    const published = page({ document: doc({ blocks: [faq] }), published: true });
    expect(published).toContain("Do I book?");
    expect(published).not.toContain("ui.outletFaq.");
  });
});
