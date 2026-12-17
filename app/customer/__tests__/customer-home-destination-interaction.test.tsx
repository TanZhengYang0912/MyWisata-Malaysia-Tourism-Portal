import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import { destinationHref } from "@/lib/customer/malaysia-destinations";

const goToPage = vi.fn();
const pager = { page: 0, pageCount: 4, progress: 0, goToPage };

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/customer/use-home-destination-pager", () => ({ useHomeDestinationPager: () => pager }));
vi.mock("@/components/customer/activity-card", () => ({ ActivityCard: () => null }));
vi.mock("@/components/customer/product-card", () => ({ ProductCard: () => null }));
vi.mock("@/components/customer/promotion-campaign-spotlight", () => ({ PromotionCampaignSpotlight: () => null }));
vi.mock("@/components/customer/home-destination-worm-indicator", () => ({ HomeDestinationWormIndicator: () => null }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

describe("Home state row", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;
  const fetchMock = vi.fn();

  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });
  beforeEach(async () => {
    goToPage.mockClear();
    fetchMock.mockClear();
    pager.page = 0;
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[]} />); });
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  const fire = async (element: TestElement, type: string, init: Record<string, unknown> = {}) => {
    const event = Object.assign(new TestEvent(type, { bubbles: true }), init);
    await act(async () => { element.dispatchEvent(event); });
    return event;
  };
  const arrow = (label: string) => findOne(container, (element) => element.getAttribute("aria-label") === label);
  const stateLinks = () => findElements(container, (element) => element.tagName === "A" && (element.getAttribute("href") ?? "").startsWith("/customer/destination/"));

  it("links every visible state card to its state page", () => {
    const links = stateLinks();
    expect(links).toHaveLength(16);
    for (const link of links) expect(link.getAttribute("href")).toBe(destinationHref(link.textContent ?? ""));
    // No save heart on Home state cards (approved B2 Home, Q5).
    expect(findElements(container, (element) => element.tagName === "BUTTON" && (element.getAttribute("aria-label") ?? "").includes("save"))).toHaveLength(0);
  });

  it("puts states with events first and labels their event count", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    await act(async () => { root.render(<CustomerHomeClient key="events" highlightItems={[]} stateEventCounts={{ Johor: 2 }} />); });
    const [first] = stateLinks();
    expect(first.getAttribute("href")).toBe(destinationHref("Johor"));
    expect(first.getAttribute("aria-label")).toBe("ui.home.stateCardLabel");
    expect(first.textContent).toContain("ui.explore.postcard.eventCount");
    expect(stateLinks()[1].getAttribute("href")).toBe(destinationHref("Kuala Lumpur"));
    expect(stateLinks()[1].textContent).not.toContain("eventCount");
  });

  it("pages with the arrows and disables them at the ends", async () => {
    expect(arrow("accessibility.previousPage").getAttribute("disabled")).not.toBeNull();
    await fire(arrow("accessibility.nextPage"), "click");
    expect(goToPage).toHaveBeenCalledExactlyOnceWith(1);

    pager.page = 3;
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");
    await act(async () => { root.render(<CustomerHomeClient highlightItems={[]} />); });
    expect(arrow("accessibility.nextPage").getAttribute("disabled")).not.toBeNull();
    await fire(arrow("accessibility.previousPage"), "click");
    expect(goToPage).toHaveBeenLastCalledWith(2);
  });

  it("shows only states with data and keeps every state when none has data", async () => {
    const { CustomerHomeClient } = await import("@/app/customer/customer-home-client");

    await act(async () => { root.render(<CustomerHomeClient key="some" highlightItems={[]} destinationStates={["Sabah", "Johor"]} />); });
    expect(stateLinks().map((link) => link.textContent)).toEqual(["Sabah", "Johor"]);

    await act(async () => { root.render(<CustomerHomeClient key="none" highlightItems={[]} destinationStates={[]} />); });
    expect(stateLinks()).toHaveLength(16);
  });
});
