import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}|${Object.values(values).join("|")}` : key), i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));

// Malaysia time is UTC+8: 2026-10-12T04:00Z is 12:00 noon on 12 Oct.
const NOON = new Date("2026-10-12T04:00:00Z");

const campaign = (id: string, slug: string, title: string, location: Partial<PromotionCampaignPublic["locations"][number]> = {}): PromotionCampaignPublic => ({
  id, slug, title, summary: "", description: "", posterUrl: null, operatingHours: null,
  startsAt: "2026-10-01T00:00:00+08:00", endsAt: "2026-12-31T23:59:59+08:00", visibility: "live",
  locations: [{ id: `${id}-l1`, name: "Central Market Annexe", address: null, lat: 3.139, lng: 101.6869, startsOn: "2026-10-10", endsOn: "2026-12-31", opensAt: "10:00", closesAt: "22:00", ...location }],
  vendors: [],
});
const fiesta = campaign("c1", "demo-popup-fiesta", "Pop-up Fiesta");
const heritage = campaign("c2", "heritage-walk-kl", "Heritage Walk KL", { opensAt: "18:00", closesAt: "23:00" });
const later = campaign("c3", "night-bazaar", "Night Bazaar", { startsOn: "2026-11-01" });

describe("HomeEventHero", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;

  beforeAll(async () => {
    document = installTestDom();
    Object.assign(document, { querySelector: () => null });
    ({ createRoot } = await import("react-dom/client"));
  });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.useRealTimers();
  });

  const render = async (campaigns: PromotionCampaignPublic[]) => {
    const { HomeEventHero } = await import("@/components/customer/home-event-hero");
    await act(async () => { root.render(<HomeEventHero campaigns={campaigns} />); });
    // The clock is read just after mount.
    await act(async () => { vi.advanceTimersByTime(0); });
  };
  const title = () => findOne(container, (element) => element.tagName === "H2").textContent;
  const tiles = () => findElements(container, (element) => element.getAttribute("data-hero-tile") !== null);
  const cover = () => findOne(container, (element) => element.tagName === "A");
  const text = () => container.textContent ?? "";
  const click = async (element: TestElement) => {
    await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); });
    await act(async () => { vi.advanceTimersByTime(200); });
  };

  it("shows the first event, a hidden page h1, a cover link and one tile per campaign, at most four", async () => {
    await render([fiesta, heritage, later, campaign("c4", "d", "Four"), campaign("c5", "e", "Five")]);
    expect(findOne(container, (element) => element.tagName === "H1").textContent).toBe("ui.home.placesToGo");
    expect(title()).toBe("Pop-up Fiesta");
    expect(cover().getAttribute("href")).toBe("/customer/events/demo-popup-fiesta");
    expect(cover().getAttribute("aria-label")).toBe("ui.home.eventHero.openEvent|Pop-up Fiesta");
    expect(tiles()).toHaveLength(4);
    expect(tiles()[0].getAttribute("aria-current")).toBe("true");
  });

  it("changes the event only when a tile is picked, never on a timer", async () => {
    await render([fiesta, heritage]);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(title()).toBe("Pop-up Fiesta");
    await click(tiles()[1]);
    expect(title()).toBe("Heritage Walk KL");
    expect(tiles()[1].getAttribute("aria-current")).toBe("true");
    expect(tiles()[0].getAttribute("aria-current")).toBeNull();
    expect(cover().getAttribute("href")).toBe("/customer/events/heritage-walk-kl");
  });

  it("says Open today with its hours and a pulsing dot for an open stop, and names the stop and state", async () => {
    await render([fiesta]);
    expect(text()).toContain("ui.home.eventHero.openToday|");
    expect(findElements(container, (element) => element.getAttribute("data-live-pulse") !== null)).toHaveLength(1);
    expect(text()).toContain("Central Market Annexe, ");
  });

  it("shows a stop opening later today without the pulse, and a future stop as Opens", async () => {
    await render([heritage]);
    expect(text()).toContain("ui.home.eventHero.openToday|");
    expect(findElements(container, (element) => element.getAttribute("data-live-pulse") !== null)).toHaveLength(0);
    await act(async () => root.unmount());
    root = (await import("react-dom/client")).createRoot(container as unknown as Element);
    await render([later]);
    expect(text()).toContain("ui.home.eventHero.opensOn|");
    expect(text()).not.toContain("ui.home.eventHero.openToday");
  });

  it("shows no tiles or thumbnails for one event", async () => {
    await render([fiesta]);
    expect(tiles()).toHaveLength(0);
    expect(findElements(container, (element) => element.tagName === "BUTTON")).toHaveLength(0);
  });
});
