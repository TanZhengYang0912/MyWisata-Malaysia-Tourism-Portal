import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const t = (key: string, options?: Record<string, unknown>) => {
  if (key === "ui.reviews.ratingBucketLabel") return `${options?.rating} stars (${options?.reviewCount})`;
  if (key === "common:format.aside") return `(${options?.text})`;
  if (key === "common:format.total") return `${options?.text} (${options?.total})`;
  return key;
};
const translation = { t, i18n: { resolvedLanguage: "en" } };
vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText }: { sourceText: string }) => <>{sourceText}</> }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => true }));
vi.mock("@/components/customer/sort-select", () => ({
  SortSelect: ({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: readonly { value: string; label: string }[] }) => (
    <div data-sort={value}>{options.map((option) => <button key={option.value} type="button" onClick={() => onChange(option.value)}>{option.label}</button>)}</div>
  ),
}));

import { ActivityReviews } from "@/components/customer/activity-reviews";
import { VendorReviewsList, type VendorReviewItem } from "@/components/customer/vendor-reviews-list";

const review = (name: string, rating = 5): VendorReviewItem => ({
  id: name, rating, body: `Body ${name}`, authorName: name, createdAt: "2026-10-01T00:00:00Z", verifiedPurchase: true,
  productId: "p1", productName: "Lamp", outletId: "o1", outletName: "Main",
});
const buckets = [{ rating: 5, count: 7 }, { rating: 4, count: 3 }];

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;
let requests: { url: URL; answer: (name: string, extra?: Record<string, unknown>) => Promise<void>; fail: () => Promise<void> }[];

const render = (element: React.ReactElement) => act(async () => { root?.render(element); });
const button = (label: string) => findOne(container, (element) => element.tagName === "BUTTON" && (element.textContent === label || element.getAttribute("aria-label") === label));
const hasButton = (label: string) => findElements(container, (element) => element.tagName === "BUTTON" && (element.textContent === label || element.getAttribute("aria-label") === label)).length > 0;
const click = (label: string) => act(async () => { button(label).click(); });
const params = (index: number) => Object.fromEntries(requests[index].url.searchParams);

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  requests = [];
  vi.stubGlobal("fetch", vi.fn((input: string) => new Promise((resolve) => {
    const respond = (ok: boolean, body: unknown) => act(async () => { resolve({ ok, json: async () => body }); });
    requests.push({
      url: new URL(input, "http://localhost"),
      answer: (name, extra) => respond(true, { data: { items: [review(name)], page: 1, rating: 4.7, total: 10, totalPages: 2, ratingBuckets: buckets, viewer: null, ...extra } }),
      fail: () => respond(false, { error: { message: "Server is down" } }),
    });
  })));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
});

const vendorList = (props: Partial<React.ComponentProps<typeof VendorReviewsList>> = {}) => (
  <VendorReviewsList reviews={[review("First")]} ratingBuckets={buckets} totalReviews={10} rating={4.7} reviewsUrl="/api/outlets/o1/reviews" returnTo="/customer/outlets/o1" {...props} />
);

describe("VendorReviewsList", () => {
  it("shows its own title with the rating and count, and links products back to the given page", async () => {
    await render(vendorList());
    const heading = findOne(container, (element) => element.tagName === "H2");
    expect(heading.textContent).toContain("ui.reviews.title");
    expect(heading.textContent).toContain("4.7 (10)");
    expect(findOne(container, (element) => element.tagName === "A").getAttribute("href")).toContain(`returnTo=${encodeURIComponent("/customer/outlets/o1")}`);
    expect(requests).toHaveLength(0);
  });

  it("shows each rating filter as number, yellow star, count, under its full name", async () => {
    await render(vendorList());
    const filter = button("4 stars (3)");
    const [star] = findElements(filter, (element) => element.tagName.toLowerCase() === "svg");
    expect(star.getAttribute("class")).toContain("fill-accent text-accent");
    expect(star.getAttribute("aria-hidden")).toBe("true");
    expect(filter.childNodes.indexOf(star)).toBe(1);
    expect(filter.textContent).toBe("4(3)");
  });

  it("asks for page 1 of the chosen rating in the chosen order", async () => {
    await render(vendorList());
    await click("4 stars (3)");
    await requests[0].answer("Four");
    await click("ui.reviews.sort.highest");
    expect(requests[1].url.pathname).toBe("/api/outlets/o1/reviews");
    expect(params(1)).toEqual({ page: "1", pageSize: "6", rating: "4", sort: "highest" });
    await requests[1].answer("Sorted");
    expect(container.textContent).toContain("Body Sorted");
  });

  it("keeps the query of a reviews address and can leave out the product link and outlet", async () => {
    await render(vendorList({ reviewsUrl: "/api/outlets/o1/reviews?category=accommodation", hideProductLink: true }));
    expect(container.textContent).toContain("Lamp");
    expect(container.textContent).not.toContain("Main");
    expect(findElements(container, (element) => element.tagName === "A")).toHaveLength(0);
    await click("ui.reviews.sort.highest");
    expect(requests[0].url.pathname).toBe("/api/outlets/o1/reviews");
    expect(params(0)).toEqual({ category: "accommodation", page: "1", pageSize: "6", sort: "highest" });
  });

  it("does not blame a rating filter when the counted reviews cannot be listed", async () => {
    await render(vendorList({ reviews: [], ratingBuckets: [{ rating: 5, count: 1 }], totalReviews: 1, rating: 5 }));
    expect(container.textContent).toContain("ui.reviews.noWrittenReviews");
    expect(container.textContent).not.toContain("ui.reviews.noReviewsForRating");
    expect(findElements(container, (element) => element.tagName === "NAV")).toHaveLength(0);
  });

  it("sends nothing when the current sort or rating is chosen again", async () => {
    await render(vendorList());
    await click("ui.reviews.sort.newest");
    await click("ui.reviews.allRatings (10)");
    expect(requests).toHaveLength(0);
  });

  it("keeps the last choice when an earlier request answers later", async () => {
    await render(vendorList());
    await click("ui.reviews.sort.highest");
    await click("ui.reviews.sort.lowest");
    await requests[1].answer("Lowest");
    await requests[0].answer("Highest");
    expect(container.textContent).toContain("Body Lowest");
    expect(container.textContent).not.toContain("Body Highest");
  });

  it("stays in the loading state while only an outdated request has failed", async () => {
    await render(vendorList());
    await click("ui.reviews.sort.highest");
    await click("ui.reviews.sort.lowest");
    await requests[0].fail();
    expect(container.textContent).toContain("ui.reviews.loading");
    expect(container.textContent).not.toContain("Server is down");
  });

  it("keeps the filters and sort after a failure and retries the same choice", async () => {
    await render(vendorList());
    await click("ui.reviews.sort.lowest");
    await requests[0].fail();
    expect(container.textContent).toContain("Server is down");
    expect(hasButton("4 stars (3)")).toBe(true);
    expect(findOne(container, (element) => element.hasAttribute("data-sort")).getAttribute("data-sort")).toBe("lowest");
    await click("ui.actions.retry");
    expect(params(1)).toEqual(params(0));
    await requests[1].answer("Again");
    expect(container.textContent).toContain("Body Again");
  });

  it("shows only the sort for one kind of rating, and neither for one review", async () => {
    await render(vendorList({ ratingBuckets: [{ rating: 5, count: 10 }] }));
    expect(hasButton("ui.reviews.sort.newest")).toBe(true);
    expect(hasButton("5 stars (10)")).toBe(false);
    await act(async () => root?.unmount());
    root = createRoot(container as unknown as HTMLElement);
    await render(vendorList({ ratingBuckets: [{ rating: 5, count: 1 }], totalReviews: 1 }));
    expect(hasButton("ui.reviews.sort.newest")).toBe(false);
  });

  it("renders the frame with one line when there are no reviews", async () => {
    await render(vendorList({ reviews: [], ratingBuckets: [], totalReviews: 0, rating: null }));
    expect(container.textContent).toBe("ui.reviews.titleui.shop.noReviews");
  });
});

describe("ActivityReviews", () => {
  const activityReviews = (props: Partial<React.ComponentProps<typeof ActivityReviews>> = {}) => (
    <ActivityReviews productId="p1" outletId="o1" rating={4.7} totalReviews={10} initialReviews={[review("Preview")]} {...props} />
  );

  it("sorts through the product's reviews and returns to the preview without a request", async () => {
    await render(activityReviews());
    await requests[0].answer("Preview");
    await click("ui.reviews.sort.highest");
    expect(params(1)).toEqual({ page: "1", pageSize: "5", outletId: "o1", sort: "highest" });
    await click("ui.reviews.sort.newest");
    expect(requests).toHaveLength(2);
    await requests[1].answer("Highest");
    expect(container.textContent).toContain("Body Preview");
    expect(container.textContent).not.toContain("Body Highest");
    expect(container.textContent).not.toContain("ui.reviews.loading");
  });

  it("drops a late answer for the previous outlet", async () => {
    await render(activityReviews());
    await requests[0].answer("Preview");
    await click("ui.reviews.sort.highest");
    await render(activityReviews({ outletId: "o2", totalReviews: 4 }));
    await requests[2].answer("Second outlet", { total: 4 });
    await requests[1].answer("First outlet");
    expect(container.textContent).toContain("Body Second outlet");
    expect(container.textContent).not.toContain("Body First outlet");
    expect(findOne(container, (element) => element.hasAttribute("data-sort")).getAttribute("data-sort")).toBe("newest");
  });

  it("has no review button or form for any viewer", async () => {
    for (const [state, canReview] of [["signed_out", false], ["eligible", true], ["not_purchased", false], ["already_reviewed", false]] as const) {
      await act(async () => root?.unmount());
      root = createRoot(container as unknown as HTMLElement);
      requests = [];
      await render(activityReviews());
      await requests[0].answer("Preview", { viewer: { state, canReview, orderItemId: canReview ? "i1" : null } });
      expect(container.textContent).toContain("Body Preview");
      expect(container.textContent).not.toContain("ui.reviews.writeReview");
      expect(findElements(container, (element) => element.tagName === "FORM")).toHaveLength(0);
    }
  });
});
