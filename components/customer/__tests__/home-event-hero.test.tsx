import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { PromotionCampaignPublic } from "@/lib/promotion-campaigns/types";

vi.mock("next/image", () => ({ default: () => null, getImageProps: ({ src }: { src: string }) => ({ props: { src } }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));

const campaign = (id: string, slug: string, title: string): PromotionCampaignPublic => ({
  id, slug, title, summary: "", description: "", posterUrl: null, operatingHours: null,
  startsAt: "2026-10-01T00:00:00+08:00", endsAt: "2026-12-31T23:59:59+08:00", visibility: "live",
  locations: [{ id: `${id}-l1`, name: "Central Market Annexe", address: null, lat: null, lng: null, startsOn: "2026-10-10", endsOn: "2026-12-31", opensAt: "10:00", closesAt: "22:00" }],
  vendors: [],
});
const fiesta = campaign("c1", "demo-popup-fiesta", "Pop-up Fiesta");
const heritage = campaign("c2", "heritage-walk-kl", "Heritage Walk KL");

describe("HomeEventHero", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;

  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  const render = async (campaigns: PromotionCampaignPublic[]) => {
    const { HomeEventHero } = await import("@/components/customer/home-event-hero");
    await act(async () => { root.render(<HomeEventHero campaigns={campaigns} />); });
  };
  const heading = () => findOne(container, (element) => element.tagName === "H1").textContent;
  const pickers = () => findElements(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-pressed") !== null);
  const button = (label: string) => findElements(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === label);
  const link = (text: string) => findOne(container, (element) => element.tagName === "A" && (element.textContent ?? "").startsWith(text));
  const fire = async (element: TestElement, type: string) => { await act(async () => { element.dispatchEvent(new TestEvent(type, { bubbles: true })); }); };
  const progress = () => findOne(container, (element) => element.getAttribute("data-hero-progress") !== null);

  it("edges start in night blue and stay there when the photo colour cannot be read", async () => {
    // The test DOM has no Image or canvas, so sampling returns null: the fallback stays and nothing throws.
    await render([{ ...fiesta, posterUrl: "https://example.test/fiesta.jpg" }, heritage]);
    const section = findOne(container, (element) => element.tagName === "SECTION");
    expect(section.style["--hero-edge"]).toBe("14 22 48");
    const viewEvent = link("ui.home.eventHero.viewEvent").getAttribute("class") ?? "";
    expect(viewEvent).toContain("shadow-[inset_0_-4px_0_var(--accent)]");
    expect(viewEvent).toContain("focus-visible:ring-accent");
    expect(viewEvent).not.toContain("rounded-full");
  });

  it("renders the first campaign title, its View event link and one picker per campaign", async () => {
    await render([fiesta, heritage]);
    expect(heading()).toBe("Pop-up Fiesta");
    expect(link("ui.home.eventHero.viewEvent").getAttribute("href")).toBe("/customer/events/demo-popup-fiesta");
    expect(pickers()).toHaveLength(2);
    expect(pickers()[0].getAttribute("aria-pressed")).toBe("true");
  });

  it("advances to the next campaign when the progress bar ends", async () => {
    await render([fiesta, heritage]);
    await fire(progress(), "animationend");
    expect(heading()).toBe("Heritage Walk KL");
    expect(link("ui.home.eventHero.viewEvent").getAttribute("href")).toBe("/customer/events/heritage-walk-kl");
  });

  it("pause stops advancing and picking keeps it paused", async () => {
    await render([fiesta, heritage]);
    await fire(button("ui.home.eventHero.pause")[0], "click");
    await fire(progress(), "animationend");
    expect(heading()).toBe("Pop-up Fiesta");
    expect(button("ui.home.eventHero.play")).toHaveLength(1);
    await fire(pickers()[1], "click");
    expect(heading()).toBe("Heritage Walk KL");
    expect(button("ui.home.eventHero.play")).toHaveLength(1);
  });

  it("shows at most four campaigns", async () => {
    await render(Array.from({ length: 6 }, (_, index) => campaign(`c${index}`, `event-${index}`, `Event ${index}`)));
    expect(pickers()).toHaveLength(4);
  });

  it("single campaign shows no pickers or pause button", async () => {
    await render([fiesta]);
    expect(pickers()).toHaveLength(0);
    expect(button("ui.home.eventHero.pause")).toHaveLength(0);
  });

  it("All events links to Explore List", async () => {
    await render([fiesta, heritage]);
    expect(link("ui.promotionCampaigns.allEvents").getAttribute("href")).toBe("/customer/explore?tab=experiences");
  });
});
