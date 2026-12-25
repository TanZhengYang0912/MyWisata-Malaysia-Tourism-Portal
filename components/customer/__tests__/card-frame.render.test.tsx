import { translateCommon } from "@/tests/stubs/common-translation";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { VendorProductCardData } from "@/lib/customer/vendor-page";

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key.startsWith("common:")) return translateCommon(key, options);
      return options?.count === undefined ? key : `${key}:${options.count}`;
    },
  }),
}));
vi.mock("@/components/providers/wishlist", () => ({
  useOptionalWishlist: () => ({}),
  useWishlist: () => ({ savedIds: new Set<string>(), savedOutletIds: new Set<string>(), toggleSaved: vi.fn(), toggleSavedOutlet: vi.fn() }),
}));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => true }));
vi.mock("@/components/customer/product-save-button", () => ({ ProductSaveButton: () => <button type="button" data-save>Save</button> }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: ({ shareType }: { shareType: string }) => <button type="button" data-share={shareType}>Share</button> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children?: (value: { text: string; control: null }) => React.ReactNode }) => children ? children({ text: sourceText, control: null }) : <span>{sourceText}</span> }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR}</span> }));

import { CardFrame } from "@/components/customer/card-frame";
import { ProductCard } from "@/components/customer/product-card";
import { VendorCard } from "@/components/customer/vendor-card";
import { OutletCard } from "@/components/customer/outlet-card";
import { PlaceActivityCard } from "@/components/customer/place-activity-card";
import { toVendorCatalogueCard } from "@/lib/customer/product-catalogue";
import { SeeMoreLink } from "@/components/customer/see-more-link";

const product: VendorProductCardData = {
  id: "p1", vendorId: "v1", name: "Mossy Forest Guided Walk", description: null, productType: "activity",
  imageUrl: null, fromPrice: 80, requiresBooking: true, rating: 4.8, reviews: 12,
  soldAt: [{ id: "o1", name: "Outlet 1", price: 80, city: "Brinchang", state: "Pahang", operatingHours: null }],
};

/** The stretched link holds only the title; save and share sit outside it, so they never navigate. */
function linkOf(markup: string) {
  const links = markup.match(/<a [^>]*>[\s\S]*?<\/a>/g) ?? [];
  expect(links).toHaveLength(1);
  return links[0];
}

/** The text a customer sees, tags removed. */
const textOf = (markup: string) => markup.replace(/<[^>]*>/g, "");

describe("CardFrame", () => {
  it("is the upright card by default: square photo, navy two-line title that reserves its height, and no hairline", () => {
    const markup = renderToStaticMarkup(<CardFrame href="/customer/x" imageUrl="https://example.test/p1.jpg" imageAlt="A" title="A long name" footer="RM5" />);
    expect(markup).toContain('data-card-frame="tile"');
    expect(markup).toMatch(/<div class="[^"]*rounded-\[8px\][^"]*aspect-square/);
    const heading = markup.match(/<h3 [^>]*>/)?.[0] ?? "";
    for (const name of ["line-clamp-2", "h-12", "text-base", "font-semibold", "text-primary", "[overflow-wrap:anywhere]"]) expect(heading).toContain(name);
    expect(heading).not.toContain("font-[family-name:var(--font-display)]");
    expect(heading).toContain('title="A long name"');
    expect(markup).not.toContain("border-t");
    expect(linkOf(markup)).toContain('data-card-link=""');
    expect(linkOf(markup)).toContain("after:absolute after:inset-0");
    const article = markup.match(/<article [^>]*>/)?.[0] ?? "";
    for (const box of ["border-border", "bg-card", "scale-[1.04]"]) expect(article).not.toContain(box);
    expect(markup.match(/<img [^>]*>/)?.[0]).toContain("group-hover/card:scale-[1.04]");
  });

  it("puts meta above the title, then the line, then the footer", () => {
    const markup = renderToStaticMarkup(<CardFrame imageAlt="A" meta="Penang" title="Name" line="Vendor · Place" footer="RM5" />);
    const order = ["Penang", "Name", "Vendor · Place", "RM5"].map((text) => markup.indexOf(`>${text}<`));
    expect(order.every((position) => position > 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(markup).toMatch(/<p class="[^"]*truncate[^"]*">Vendor · Place<\/p>/);
  });

  it("lays a place out wide: photo 45% and 4:3, a 20px two-line title from md, contents centred", () => {
    const markup = renderToStaticMarkup(<CardFrame layout="place" imageAlt="A" title="Name" description="Story" footer="Free" />);
    expect(markup).toContain('data-card-frame="place"');
    expect(markup).toContain("md:grid-cols-[45%_minmax(0,1fr)] md:items-center");
    expect(markup).toContain("aspect-[4/3]");
    const heading = markup.match(/<h3 [^>]*>/)?.[0] ?? "";
    for (const name of ["line-clamp-2", "md:text-xl", "text-primary"]) expect(heading).toContain(name);
    expect(heading).not.toContain("h-12");
    expect(markup).toContain("Story");
    expect(markup).not.toContain("border-t");
  });
});

describe("ProductCard on the shared CardFrame", () => {
  it("serves Supabase photos through /_next/image and other hosts as-is", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghijklmnop.supabase.co");
    const supabasePhoto = "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/product-images/x.jpg";
    const resized = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: supabasePhoto }} returnTo="/customer/vendor/v1" />).match(/<img [^>]*>/)?.[0] ?? "";
    expect(resized).toContain("/_next/image?url=");
    expect(resized).not.toContain("/render/image/");
    expect(resized).toContain("srcSet=");
    const otherProject = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: "https://otherprojectabcdef.supabase.co/storage/v1/object/public/product-images/x.jpg" }} returnTo="/customer/vendor/v1" />).match(/<img [^>]*>/)?.[0] ?? "";
    expect(otherProject).toContain("/_next/image?url=");
    vi.unstubAllEnvs();
    const external = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: "https://example.test/x.jpg" }} returnTo="/customer/vendor/v1" />).match(/<img [^>]*>/)?.[0] ?? "";
    expect(external).toContain('src="https://example.test/x.jpg"');
    expect(external).not.toContain("/_next/image");
  });

  it("links the whole card through the title, with save and share above the link", () => {
    const markup = renderToStaticMarkup(<ProductCard vendorListing={product} vendorName="Highlands Guides" returnTo="/customer/vendor/v1" />);
    const link = linkOf(markup);
    expect(link).toContain('data-card-link=""');
    expect(link).toContain("after:absolute after:inset-0");
    expect(link).not.toContain("data-save");
    expect(link).not.toContain("data-share");
    expect(markup).toContain("data-save");
    expect(markup).toContain('data-share="product"');
    expect(markup).toContain("z-20");
  });

  it("names the seller and the place on one line, with no category word and no icon", () => {
    const escape = { ...toVendorCatalogueCard({ ...product, soldAt: [{ ...product.soldAt[0], city: "Teluk Bahang", state: "Penang" }] }), vendorName: "ESCAPE Penang" };
    const markup = renderToStaticMarkup(<ProductCard listing={escape} returnTo="/customer/explore" />);
    expect(textOf(markup)).toContain("ESCAPE Penang · Teluk Bahang, Penang");
    expect(markup).not.toContain("categories.activity");
    for (const icon of ["lucide-map", "lucide-store"]) expect(markup).not.toContain(icon);
    expect(markup).toContain("outletId=o1");

    const several = renderToStaticMarkup(<ProductCard listing={{ ...escape, vendorName: "Ghee Hiang", singleOutlet: undefined, sales: { outletCount: 3, fromPrice: 14.5 } }} returnTo="/customer/explore" />);
    expect(textOf(several)).toContain("Ghee Hiang · ui.vendor.locationCount:3");
    expect(textOf(several)).toContain("ui.vendor.from RM14.5");
  });

  it("leaves the separator out when only the seller or only the place is known", () => {
    const listing = toVendorCatalogueCard(product);
    expect(textOf(renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer" />))).not.toContain("·");
    expect(textOf(renderToStaticMarkup(<ProductCard listing={{ ...listing, vendorName: "Highlands Guides", singleOutlet: undefined }} returnTo="/customer" />))).not.toContain("·");
  });

  it("puts the price before the rating, and the rating only when there are reviews", () => {
    const listing = toVendorCatalogueCard(product);
    const markup = renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer" />);
    expect(markup.indexOf("RM80")).toBeGreaterThan(-1);
    expect(markup.indexOf("RM80")).toBeLessThan(markup.indexOf("4.8 (12)"));
    for (const patch of [{ rating: 0, reviews: 0 }, { ratingKnown: false }]) {
      const unrated = renderToStaticMarkup(<ProductCard listing={{ ...listing, ...patch }} returnTo="/customer" />);
      expect(unrated).not.toContain("lucide-star");
      expect(unrated).not.toContain("ui.activity.noReviewsYet");
    }
    expect(renderToStaticMarkup(<ProductCard listing={{ ...listing, sales: { outletCount: 1, fromPrice: 0 } }} returnTo="/customer" />)).toContain("ui.placeActivity.free");
  });

  it("on a shop's own page shows neither seller nor place, and one save button without share", () => {
    const markup = renderToStaticMarkup(<ProductCard showSeller={false} listing={{ ...toVendorCatalogueCard(product), vendorName: "Highlands Guides" }} returnTo="/customer/vendor/v1" />);
    expect(markup).not.toContain("Highlands Guides");
    expect(markup).not.toContain("Brinchang");
    expect(markup.match(/data-save/g)).toHaveLength(1);
    expect(markup).not.toContain("data-share");
    expect(markup).toContain("RM80");
  });

  it("tags only a ranked product", () => {
    const listing = toVendorCatalogueCard(product);
    expect(renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer" />)).not.toContain("ui.shop.top");
    expect(renderToStaticMarkup(<ProductCard rank={1} listing={listing} returnTo="/customer" />)).toContain("ui.shop.top");
  });

  it("says From only when several outlets sell it, and never per person", () => {
    const single = renderToStaticMarkup(<ProductCard vendorListing={product} returnTo="/customer" />);
    const multi = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, soldAt: [...product.soldAt, { ...product.soldAt[0], id: "o2", price: 60 }] }} returnTo="/customer" />);
    expect(single).not.toContain("ui.vendor.from");
    expect(multi).toContain("ui.vendor.from");
    expect(multi).toContain("RM60");
    expect(multi).toContain("ui.vendor.locationCount:2");
    expect(multi).not.toContain("outletId=");
    for (const markup of [single, multi]) expect(markup).not.toContain("ui.labels.person");
  });

  it("offers no Book or Buy action and no Sponsored or Featured label", () => {
    const listing = { ...toVendorCatalogueCard(product), sponsored: true, featured: true };
    const markup = renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer/explore" />);
    for (const key of ["ui.actions.bookNow", "ui.actions.buyNow", "ui.actions.viewDetails", "ui.labels.sponsored", "ui.labels.featured"]) {
      expect(markup).not.toContain(key);
    }
  });

  it("shows a hotel's place and room types, its price per night, and saves and shares the outlet", () => {
    const hotel = {
      id: "h1", name: "Room", image: null, category: "Stay", categorySlug: "accommodation", price: 200, rating: 0, reviews: 0,
      outlet: { id: "out-h", name: "Hill Hotel", vendorName: "Hill Group", city: "Ipoh", state: "Perak" },
      property: { roomTypeCount: 3, fromPrice: 180 },
    } as never;
    const markup = renderToStaticMarkup(<ProductCard activity={hotel} />);
    expect(markup).toContain("Hill Hotel");
    expect(markup).toContain("RM180");
    expect(markup).toContain("/ ui.labels.night");
    expect(textOf(markup)).toContain("Ipoh, Perak · ui.property.roomTypes:3");
    expect(textOf(markup)).toContain("ui.vendor.from RM180");
    expect(markup).toContain('data-share="outlet"');
    expect(markup).toContain("/customer/outlets/out-h");
    expect(markup).not.toContain("Hill Group");
    expect(markup).not.toContain("lucide-star");
  });

  it("hides unavailable ratings without claiming that the product has no reviews", () => {
    const listing = { ...toVendorCatalogueCard(product), rating: 0, reviews: 0, ratingKnown: false };
    const markup = renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer" />);
    expect(markup).not.toContain("photo-rating-badge");
    expect(markup).not.toContain("ui.activity.noReviewsYet");
  });
});


describe("VendorCard and OutletCard", () => {
  const vendor = { id: "v1", name: "Kopi Kedai Lama", coverUrl: null, logoUrl: null, outlets: [{ id: "o1", name: "Main", city: "George Town", state: "Penang" }, { id: "o2", name: "Second", city: "Ipoh", state: "Perak" }] };

  it("shows the category with the number of locations, then the open status, with share and no save", () => {
    const markup = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, openNow: true }} categories={["food"]} />);
    expect(markup).toContain('data-vendor-card="v1"');
    expect(textOf(markup)).toContain("categories.food · ui.vendor.locationCount:2");
    expect(markup).toContain("ui.operatingHours.openNow");
    expect(markup).toContain('data-share="vendor"');
    expect(markup).not.toContain("data-save");
    expect(markup).toContain("/customer/vendors/v1");
    expect(markup).not.toContain("lucide-map");
  });

  it("shows the logo without a cover, else the initials, and neither over a cover", () => {
    expect(textOf(renderToStaticMarkup(<VendorCard vendor={vendor} />))).toContain("KK");
    const withCover = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, coverUrl: "vendor-images/kopi/cover.jpg" }} />);
    expect(withCover.match(/<img /g)).toHaveLength(1);
    expect(textOf(withCover)).not.toContain("KK");
  });

  it("puts info in place of the open status, keeps the badge, and never says 0 locations", () => {
    const withOutlets = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, openNow: true }} badge="Partner" info="At Night Market" />);
    expect(withOutlets).toContain("Partner");
    expect(withOutlets).toContain("At Night Market");
    expect(withOutlets).toContain("ui.vendor.locationCount:2");
    expect(withOutlets).not.toContain("ui.operatingHours");
    const eventVendor = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, outlets: [] }} info="At Night Market" />);
    expect(eventVendor).toContain("At Night Market");
    expect(eventVendor).not.toContain("ui.vendor.locationCount");
    expect(eventVendor).not.toContain("ui.search.localPartner");
  });

  it("shows a vendor's rating only when it has reviews", () => {
    expect(renderToStaticMarkup(<VendorCard vendor={{ ...vendor, rating: { value: 4.5, count: 8 } }} />)).toContain("4.5 (8)");
    expect(renderToStaticMarkup(<VendorCard vendor={{ ...vendor, rating: null }} />)).not.toContain("lucide-star");
  });

  it("serves a Supabase logo through Next's /_next/image optimizer", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghijklmnop.supabase.co");
    const logoUrl = "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/vendor-images/entities/vendor/v1/logo.png";
    const markup = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, logoUrl }} />);
    vi.unstubAllEnvs();
    expect(markup).toContain("/_next/image?url=");
    expect(markup).not.toContain("/storage/v1/render/image/public/");
  });

  it("leaves out the rating and open state when they are unknown", () => {
    const markup = renderToStaticMarkup(<VendorCard vendor={vendor} />);
    expect(markup).not.toContain("photo-rating-badge");
    expect(markup).not.toContain("ui.operatingHours");
  });

  const outlet = { id: "o1", name: "Hameediyah — Lebuh Campbell", vendorName: "Hameediyah", city: "George Town", state: "Penang", rating: { value: 4.4, count: 5 }, openNow: true };

  it("OutletCard: short name with the full name as tooltip, city, status before rating, and no share on shop pages", () => {
    const markup = renderToStaticMarkup(<OutletCard outlet={outlet} href="/customer/shop/o1" />);
    expect(markup).toContain('data-outlet-card="o1"');
    expect(linkOf(markup)).toMatch(/>Lebuh Campbell<\/a>/);
    expect(markup).toContain('title="Hameediyah — Lebuh Campbell"');
    expect(markup).toContain(">George Town</p>");
    expect(markup).toContain("text-emerald-700");
    expect(markup.indexOf("ui.operatingHours.openNow")).toBeGreaterThan(-1);
    expect(markup.indexOf("ui.operatingHours.openNow")).toBeLessThan(markup.indexOf("4.4 (5)"));
    expect(markup).not.toContain("data-share");
    const closed = renderToStaticMarkup(<OutletCard outlet={{ ...outlet, openNow: false, rating: null }} href="/customer/shop/o1" />);
    expect(closed).toContain("ui.operatingHours.closedNow");
    expect(closed).toContain("text-red-700");
    expect(closed).not.toContain("lucide-star");
    expect(renderToStaticMarkup(<OutletCard outlet={{ ...outlet, openNow: undefined }} href="/customer/shop/o1" />)).not.toContain("ui.operatingHours");
  });

  it("OutletCard: showVendor puts the vendor before the city and offers share, without repeating an outlet named like its vendor", () => {
    const markup = renderToStaticMarkup(<OutletCard showVendor outlet={outlet} href="/customer/shop/o1" />);
    expect(markup).toContain(">Hameediyah · George Town</p>");
    expect(markup).toContain('data-share="outlet"');
    const same = renderToStaticMarkup(<OutletCard showVendor outlet={{ ...outlet, name: "Hameediyah" }} href="/customer/shop/o1" />);
    expect(same).toContain(">George Town</p>");
  });
});

describe("PlaceActivityCard", () => {
  it("uses the place layout with the full description, and is not a link without an href", () => {
    const markup = renderToStaticMarkup(<PlaceActivityCard imageUrl={null} imageAlt="Trail" imageFallback={null} tag="Free entry" meta="Official visitor information" title="Public Forest Walking Trail" description="A self-guided forest walk." footer="Free entry" />);
    expect(markup).toContain('data-card-frame="place"');
    expect(markup).toContain("A self-guided forest walk.");
    expect(markup).not.toMatch(/<span class="line-clamp-2">/);
    expect(markup).not.toContain("<a ");
    expect(markup).not.toContain("hover:scale-[1.04]");
  });
  it("leaves the description out entirely when there is none, even with translation", () => {
    for (const description of [undefined, "", "   "]) {
      const markup = renderToStaticMarkup(<PlaceActivityCard href="/customer/place/a" imageUrl={null} imageAlt="A" imageFallback={null} title="A Famosa" description={description} translation={{ entityType: "place", entityId: "p", titleField: "name", descriptionField: "intro" }} footer="Free Entry" />);
      expect(markup).not.toMatch(/<div class="mt-0\.5 text-\[13px\]/);
    }
  });
});

it("gives See More the same yellow hover and press feedback as the paging arrows", () => {
  const markup = renderToStaticMarkup(<SeeMoreLink href="/customer/explore" />);
  expect(markup).toContain("hover:text-accent");
  expect(markup).toContain("active:text-accent");
});

it("drops the See more arrow", () => {
  expect(renderToStaticMarkup(<SeeMoreLink href="/customer/explore" />)).not.toContain("lucide-arrow-right");
});

it("places titleControl on its own row beneath the heading so translation controls never squeeze the title", () => {
  const markup = renderToStaticMarkup(
    <CardFrame
      href="/customer/activity/a1"
      imageUrl={null}
      imageAlt="Alor Setar Tower"
      title="Alor Setar Tower"
      titleControl={<><span>Machine translated</span><button type="button">Show original</button></>}
    />,
  );
  const headingEnd = markup.indexOf("</h3>");
  const controlIndex = markup.indexOf("Machine translated");
  expect(headingEnd).toBeGreaterThan(-1);
  expect(controlIndex).toBeGreaterThan(headingEnd);
  expect(markup).toContain("relative z-20 mt-1 flex w-fit max-w-full flex-wrap");
});

it("grows a title underline on hover only for cards that link, with no motion when reduced", () => {
  const linked = linkOf(renderToStaticMarkup(<ProductCard vendorListing={product} returnTo="/customer/vendor/v1" />));
  expect(linked).toContain("hover:bg-[length:100%_2px]");
  expect(linked).toContain("motion-reduce:transition-none");
  const unlinked = renderToStaticMarkup(<PlaceActivityCard imageUrl={null} imageAlt="Trail" imageFallback={null} title="Trail" footer="Free entry" />);
  expect(unlinked).not.toContain("hover:bg-[length:100%_2px]");
});
