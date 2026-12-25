import type { ReactNode } from "react";
import React, { act } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation, PromotionCampaignPublicVendor } from "@/lib/promotion-campaigns/types";

const navigation = vi.hoisted(() => ({ searchParams: new URLSearchParams(), push: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => key === "ui.promotionCampaigns.stopPhaseStatus"
      ? `Status: ${String(values?.phase ?? "")}`
      : `${key}${values ? ` ${Object.values(values).join(" ")}` : ""}`,
    i18n: { resolvedLanguage: "en" },
  }),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.searchParams,
  useRouter: () => ({ push: navigation.push }),
}));

vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null, loading: false }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

vi.mock("@/components/customer/customer-page-shell", () => ({
  CustomerPageHeader: ({ title, actions, className }: { title: ReactNode; actions?: ReactNode; className?: string }) => <header className={className}><h1>{title}</h1>{actions}</header>,
  CustomerPageShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ asChild, children, ...props }: { asChild?: boolean; children: ReactNode }) => asChild ? children : <button {...props}>{children}</button>,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

import { PromotionCampaignDetailClient } from "@/app/customer/events/[slug]/promotion-campaign-detail-client";

let document: TestDocument;
let container: TestElement;
let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;
const replaceState = vi.fn();

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolveTick) => setTimeout(resolveTick, 0));
}

async function render(campaign: PromotionCampaignPublic | null, initialError: "load" | "missing" | null = null) {
  await act(async () => {
    root?.render(<PromotionCampaignDetailClient slug={campaign?.slug ?? "demo"} initialCampaign={campaign} initialError={initialError} />);
    await flush();
  });
}

async function click(element: TestElement) {
  await act(async () => {
    element.dispatchEvent(new TestEvent("click", { bubbles: true }));
    await flush();
  });
}

const dayButtons = () => findElements(container, (element) => element.tagName === "BUTTON" && (element.getAttribute("aria-label") ?? "").startsWith("ui.promotionCampaigns.dayLabel"));
const pressedDay = () => dayButtons().find((button) => button.getAttribute("aria-pressed") === "true");
const dayFor = (label: string) => findOne(container, (element) => element.tagName === "BUTTON" && new RegExp(`${label}(\\D|$)`).test(element.getAttribute("aria-label") ?? ""));
const venueRows = () => findElements(container, (element) => element.tagName === "BUTTON" && (element.getAttribute("aria-controls") ?? "").startsWith("venue-"));
const expandedVenue = () => venueRows().find((row) => row.getAttribute("aria-expanded") === "true");
const venueFor = (name: string) => findOne(container, (element) => element.tagName === "BUTTON" && (element.getAttribute("aria-controls") ?? "").startsWith("venue-") && element.textContent.includes(name));
const stopList = () => findOne(container, (element) => element.tagName === "OL" && element.getAttribute("aria-label") === "ui.promotionCampaigns.stops");
const stopRows = () => findElements(stopList(), (element) => element.tagName === "LI" && element.getAttribute("data-state") !== null);
const stalls = () => {
  const grid = findElements(container, (element) => element.getAttribute("data-slot") === "event-stalls")[0];
  return grid ? grid.childNodes as TestElement[] : [];
};
const stallNames = () => stalls().map((stall) => findOne(stall, (element) => element.tagName === "A").textContent);

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
  const scope = window as unknown as Record<string, unknown>;
  scope.location = { href: "http://localhost/customer/events/demo-popup-fiesta" };
  scope.history = { replaceState };
  scope.matchMedia = () => ({ matches: false });
  scope.getComputedStyle = () => ({ getPropertyValue: () => "68px" });
  (globalThis as Record<string, unknown>).getComputedStyle = scope.getComputedStyle;
  (Object.getPrototypeOf(document.body) as Record<string, unknown>).scrollIntoView = () => {};
  (Object.getPrototypeOf(document.body) as Record<string, unknown>).scrollTo = () => {};
  // The test DOM has no selector engine; the date strip only uses it to centre the chosen day.
  (Object.getPrototypeOf(document.body) as Record<string, unknown>).querySelector = () => null;
  // 2026-10-20 noon in Malaysia: Bangsar has ended, Mont Kiara is running, Heritage is upcoming.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-20T12:00:00+08:00"));
});

afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  navigation.searchParams = new URLSearchParams();
  navigation.push.mockClear();
  replaceState.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = undefined;
  }
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

const location = (id: string, name: string, startsOn: string, endsOn: string, address: string | null = `${name}, Kuala Lumpur`): PromotionCampaignPublicLocation => ({
  id, name, address, lat: 3.1, lng: 101.6, startsOn, endsOn, opensAt: "10:00", closesAt: "22:00",
});

const bangsar = location("loc-bangsar", "Bangsar", "2026-10-01", "2026-10-05");
const montKiara = location("loc-mont-kiara", "Mont Kiara", "2026-10-18", "2026-10-25");
const heritage = location("loc-heritage", "Heritage Quarter", "2026-11-10", "2026-11-14");

const stall = (registrationId: string, locationId: string, products: PromotionCampaignPublicVendor["stalls"][number]["products"] = []) => ({
  registrationId, locationId, stallNumber: "A1", stallDescription: "", stallPosterUrl: "https://example.test/stall.jpg", products,
});

const touringVendor: PromotionCampaignPublicVendor = {
  vendorId: "vendor-nasi-lemak",
  vendorName: "Nasi Lemak Corner",
  vendorLogoUrl: null,
  vendorKind: "shop",
  stalls: [
    stall("reg-bangsar", bangsar.id),
    stall("reg-mont-kiara", montKiara.id, [
      { id: "p1", name: "Water", kind: "product", price: 0, imageUrl: null },
      { id: "p2", name: "Nasi Lemak", kind: "product", price: 12, imageUrl: null },
      { id: "p3", name: "Teh Tarik", kind: "product", price: 4, imageUrl: null },
    ]),
    stall("reg-heritage", heritage.id),
  ],
};

const eventVendor: PromotionCampaignPublicVendor = {
  vendorId: "vendor-fiesta-crew",
  vendorName: "Fiesta Crew",
  vendorLogoUrl: null,
  vendorKind: "event",
  stalls: [stall("reg-crew", montKiara.id)],
};

const fiesta: PromotionCampaignPublic = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "demo-popup-fiesta",
  title: "Pop-up Fiesta",
  summary: "Summary not shown on the page.",
  description: "Three stops of food and crafts.",
  posterUrl: "https://example.test/poster.jpg",
  operatingHours: "10:00 AM - 10:00 PM",
  startsAt: "2026-09-30T16:00:00.000Z",
  endsAt: "2026-11-14T15:59:00.000Z",
  visibility: "live",
  operationalStatus: "operating",
  locations: [heritage, bangsar, montKiara],
  vendors: [touringVendor, eventVendor],
};

const singleStopWith = (count: number): PromotionCampaignPublic => ({
  ...fiesta,
  locations: [montKiara],
  vendors: Array.from({ length: count }, (_, index) => ({
    ...touringVendor,
    vendorId: `vendor-${index + 1}`,
    vendorName: `Vendor ${String(index + 1).padStart(2, "0")}`,
    stalls: [stall(`reg-${index + 1}`, montKiara.id)],
  })),
});

describe("PromotionCampaignDetailClient overview", () => {
  it("renders the eyebrow, title, today line, range and About in the header band", async () => {
    await render(fiesta);
    const overview = findOne(container, (element) => element.getAttribute("data-slot") === "campaign-overview");

    expect(overview.textContent).toContain("ui.promotionCampaigns.detailEyebrow");
    expect(findOne(overview, (element) => element.tagName === "H1").textContent).toContain("Pop-up Fiesta");
    // 20 Oct noon: only Mont Kiara is open, until 10 PM.
    expect(overview.textContent).toContain("ui.promotionCampaigns.todayOpen");
    // The stop list names the place, so the status line only adds today's hours.
    expect(overview.textContent.replace(/\s+/g, " ")).toMatch(/ui\.promotionCampaigns\.todayOpen · 10:00 AM – 10:00 PM/);
    expect(overview.textContent).not.toContain("ui.promotionCampaigns.locationCount");
    // Intl puts thin spaces around the range dash.
    expect(stopRows().map((row) => [row.getAttribute("data-state"), row.textContent.replace(/\s+/g, " ")])).toEqual([
      ["ended", "1Bangsar Status: ui.promotionCampaigns.locationEndedOct 1 – 5"],
      ["open", "2Mont Kiara Status: ui.promotionCampaigns.liveOct 18 – 25"],
      ["later", "3Heritage QuarterNov 10 – 14"],
    ]);
    expect(overview.textContent).toContain("Three stops of food and crafts.");
    expect(overview.textContent).not.toContain(fiesta.summary);
    expect(findElements(overview, (element) => element.tagName === "IMG" && element.getAttribute("src") === fiesta.posterUrl)).toHaveLength(1);
  });

  it("hides the poster without one", async () => {
    await render({ ...fiesta, posterUrl: null });
    const overview = findOne(container, (element) => element.getAttribute("data-slot") === "campaign-overview");
    expect(findElements(overview, (element) => element.tagName === "IMG")).toHaveLength(0);
  });

  it("marks the first stop to come as next only while no stop is running", async () => {
    await render({ ...fiesta, locations: [bangsar, heritage, location("loc-penang", "Penang", "2026-11-20", "2026-11-22")] });
    expect(stopRows().map((row) => row.getAttribute("data-state"))).toEqual(["ended", "next", "later"]);
  });

  it("folds a long stop list around the first stop still to come and opens it in place", async () => {
    const ampang = location("loc-ampang", "Ampang", "2026-10-06", "2026-10-07");
    const cheras = location("loc-cheras", "Cheras", "2026-10-08", "2026-10-09");
    const penang = location("loc-penang", "Penang", "2026-11-20", "2026-11-22");
    await render({ ...fiesta, locations: [penang, cheras, heritage, bangsar, ampang] });

    expect(stopRows().map((row) => row.textContent.replace(/\d/g, "").replace(/ Status:.*/, "").replace(/Oct.*|Nov.*/, ""))).toEqual(["Cheras", "Heritage Quarter", "Penang"]);
    const earlier = findOne(stopList(), (element) => element.tagName === "BUTTON");
    expect(earlier.textContent).toContain("ui.promotionCampaigns.earlierStops 2");
    expect(earlier.getAttribute("aria-expanded")).toBe("false");

    await click(earlier);
    expect(stopRows()).toHaveLength(5);
    const less = findOne(stopList(), (element) => element.tagName === "BUTTON");
    expect(less.textContent).toContain("ui.promotionCampaigns.showLess");
    expect(less.getAttribute("aria-expanded")).toBe("true");

    await click(less);
    expect(stopRows()).toHaveLength(3);
  });

  it("shows four stops in full rather than folding one away", async () => {
    const more = ["2026-11-20", "2026-11-25", "2026-11-28"].map((day, index) => location(`loc-${index}`, `Stop ${index}`, day, day));
    await render({ ...fiesta, locations: [heritage, ...more] });
    expect(stopRows()).toHaveLength(4);
    expect(findElements(stopList(), (element) => element.tagName === "BUTTON")).toHaveLength(0);
  });

  it("shows the upcoming notice for an upcoming campaign", async () => {
    await render({ ...fiesta, vendors: [], visibility: "upcoming", operationalStatus: "upcoming" });
    expect(container.textContent).toContain("ui.promotionCampaigns.upcomingNotice");
  });

  it("does not say that stalls are still to come when stalls are already listed", async () => {
    await render({ ...fiesta, visibility: "upcoming", operationalStatus: "upcoming" });
    expect(container.textContent).not.toContain("ui.promotionCampaigns.upcomingNotice");
  });

  it("turns motion off for reduced motion and has no string of lights", () => {
    const css = readFileSync(resolve(process.cwd(), "app/customer/events/[slug]/promotion-campaign-detail.module.css"), "utf8");
    const reducedMotion = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));

    expect(css).not.toMatch(/animation:[^;]*infinite/);
    expect(css).not.toContain("festoon");
    expect(reducedMotion).toContain("animation: none");
    expect(reducedMotion).toContain("transition: none");
  });
});

describe("PromotionCampaignDetailClient days and locations", () => {
  it("starts on today and lists only the locations open that day", async () => {
    await render(fiesta);

    expect(dayButtons()).toHaveLength(45); // 1 Oct – 14 Nov
    expect(pressedDay()?.getAttribute("aria-label")).toContain("October 20");
    expect(venueRows().map((row) => row.textContent)).toEqual([expect.stringContaining("Mont Kiara")]);
    expect(expandedVenue()?.textContent).toContain("ui.promotionCampaigns.operating");
    expect(stallNames()).toEqual(["Fiesta Crew", "Nasi Lemak Corner"]);
  });

  it("keeps a location's dates, hours and address in its row when it is collapsed", async () => {
    await render(fiesta);
    await click(venueFor("Mont Kiara"));
    const row = venueFor("Mont Kiara");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    const text = row.textContent.replace(/\s+/g, " ");
    expect(text).toContain("Oct 18 – 25 · 10:00 AM – 10:00 PM");
    expect(text).toContain("Mont Kiara, Kuala Lumpur");
    expect(text).not.toContain("ui.promotionCampaigns.stallCount");
  });

  it("opens the first of a day's locations, and each one opens and closes on its own", async () => {
    const klcc = location("loc-klcc", "KLCC Park", "2026-10-19", "2026-10-22");
    await render({ ...fiesta, locations: [klcc, montKiara], vendors: [touringVendor] });
    const open = () => venueRows().map((row) => row.getAttribute("aria-expanded"));
    expect(venueRows().map((row) => row.textContent.includes("Mont Kiara"))).toEqual([true, false]);
    expect(open()).toEqual(["true", "false"]);

    await click(venueFor("KLCC Park"));
    expect(open()).toEqual(["true", "true"]);
    expect(replaceState).toHaveBeenLastCalledWith(undefined, "", `/customer/events/demo-popup-fiesta?stop=${klcc.id}`);

    await click(venueFor("Mont Kiara"));
    expect(open()).toEqual(["false", "true"]);
    expect(replaceState).toHaveBeenLastCalledWith(undefined, "", `/customer/events/demo-popup-fiesta?stop=${klcc.id}`);

    await click(venueFor("KLCC Park"));
    expect(open()).toEqual(["false", "false"]);
  });

  it("keeps the reminder for a location still to come inside its open panel", async () => {
    navigation.searchParams = new URLSearchParams({ date: "2026-11-12" });
    await render(fiesta);
    const panel = findOne(container, (element) => element.getAttribute("data-slot") === "event-stop");
    expect(findElements(panel, (element) => element.tagName === "BUTTON" && element.textContent.includes("ui.promotionCampaigns.remindOne"))).toHaveLength(1);
    expect(findElements(venueFor("Heritage Quarter"), (element) => element.tagName === "BUTTON" && element.textContent.includes("remindOne"))).toHaveLength(0);
  });

  it("disables days with no location", async () => {
    await render(fiesta);
    expect(dayFor("October 10").hasAttribute("disabled")).toBe(true);
    expect(dayFor("October 10").getAttribute("aria-label")).toContain("ui.promotionCampaigns.dayLabelNone");
  });

  it("opens the day and location named in ?stop and ignores an unknown id", async () => {
    navigation.searchParams = new URLSearchParams({ stop: bangsar.id });
    await render(fiesta);
    expect(pressedDay()?.getAttribute("aria-label")).toContain("October 5");
    expect(expandedVenue()?.textContent).toContain("Bangsar");
    expect(stalls().every((item) => item.hasAttribute("data-ended"))).toBe(true);

    act(() => root?.unmount());
    root = createRoot(container as unknown as Element);
    navigation.searchParams = new URLSearchParams({ stop: "missing-stop" });
    await render(fiesta);
    expect(expandedVenue()?.textContent).toContain("Mont Kiara");
  });

  it("starts on a valid ?date and ignores a day with no location", async () => {
    navigation.searchParams = new URLSearchParams({ date: "2026-11-12" });
    await render(fiesta);
    expect(expandedVenue()?.textContent).toContain("Heritage Quarter");
    expect(expandedVenue()?.textContent).toContain("ui.promotionCampaigns.reserveAhead");

    act(() => root?.unmount());
    root = createRoot(container as unknown as Element);
    navigation.searchParams = new URLSearchParams({ date: "2026-10-10" });
    await render(fiesta);
    expect(pressedDay()?.getAttribute("aria-label")).toContain("October 20");
  });

  it("falls back to the next day with a session once today has none", async () => {
    await render({ ...fiesta, locations: [bangsar, heritage] });
    expect(pressedDay()?.getAttribute("aria-label")).toContain("November 10");
    expect(container.textContent).toContain("ui.promotionCampaigns.todayNext");
  });

  it("choosing a day writes ?date, clears ?stop and opens that day's location", async () => {
    navigation.searchParams = new URLSearchParams({ stop: montKiara.id });
    await render(fiesta);
    await click(dayFor("November 11"));

    expect(replaceState).toHaveBeenLastCalledWith(undefined, "", "/customer/events/demo-popup-fiesta?date=2026-11-11");
    expect(expandedVenue()?.textContent).toContain("Heritage Quarter");
  });

  it("collapses and reopens a location, keeping ?stop in step", async () => {
    await render(fiesta);
    await click(venueFor("Mont Kiara"));
    expect(expandedVenue()).toBeUndefined();
    expect(stalls()).toHaveLength(0);

    await click(venueFor("Mont Kiara"));
    expect(replaceState).toHaveBeenLastCalledWith(undefined, "", `/customer/events/demo-popup-fiesta?stop=${montKiara.id}`);
    expect(stalls()).toHaveLength(2);
  });

  it("shows one location without a date strip, and the empty states", async () => {
    await render({ ...fiesta, locations: [{ ...montKiara, address: null }] });
    expect(dayButtons()).toHaveLength(0);
    expect(findElements(container, (element) => element.tagName === "H2" && element.textContent === "Mont Kiara")).toHaveLength(1);
    expect(container.textContent).toContain("ui.promotionCampaigns.addressTba");
    expect(container.textContent).toContain("ui.promotionCampaigns.howToReserve");

    act(() => root?.unmount());
    root = createRoot(container as unknown as Element);
    await render({ ...fiesta, locations: [] });
    expect(container.textContent).toContain("ui.promotionCampaigns.noVendors");

    act(() => root?.unmount());
    root = createRoot(container as unknown as Element);
    await render({ ...fiesta, vendors: [] });
    expect(container.textContent).toContain("ui.promotionCampaigns.noStallsAtStop");
  });
});

describe("PromotionCampaignDetailClient reminders", () => {
  it("offers a reminder while a location is still to come and sends a signed-out visitor to sign in", async () => {
    await render(fiesta);
    const remind = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent.includes("ui.promotionCampaigns.remindAll"));
    expect(remind.getAttribute("aria-pressed")).toBe("false");
    // The shared Button (mocked to pass its props through), not a page-local look-alike. React drops the
    // non-numeric size="lg" attribute in this mock, so the variant and the phone-wrap classes stand in for it.
    expect(remind.getAttribute("variant")).toBe("default");
    expect(remind.getAttribute("class")).toContain("whitespace-normal");

    await click(remind);
    expect(navigation.push).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?next=/));
  });

  it("has no reminder once every location has started", async () => {
    await render({ ...fiesta, locations: [bangsar, montKiara] });
    expect(container.textContent).not.toContain("ui.promotionCampaigns.remindAll");
  });
});

describe("PromotionCampaignDetailClient stall booths", () => {
  it("links a booth to its stall page with two menu lines, Free for zero, View all and the event badge only for event vendors", async () => {
    await render(fiesta);
    const [crew, nasiLemak] = stalls();

    expect(findOne(nasiLemak, (element) => element.tagName === "A").getAttribute("href")).toBe(`/customer/events/demo-popup-fiesta/vendor-nasi-lemak?stop=${montKiara.id}`);
    const menuLines = findElements(nasiLemak, (element) => element.tagName === "LI");
    expect(menuLines).toHaveLength(2);
    expect(menuLines[0].textContent).toContain("ui.reserve.free");
    expect(menuLines[1].textContent).toContain("RM12.00");
    // The items speak for themselves: no count line and no logo or initials badge on the photo.
    expect(nasiLemak.textContent).not.toContain("ui.promotionCampaigns.reservableCount");
    expect(findElements(nasiLemak, (element) => (element.getAttribute("class") ?? "").includes("border-background"))).toHaveLength(0);
    expect(nasiLemak.textContent).toContain("ui.promotionCampaigns.viewAllItems 3");
    expect(nasiLemak.textContent).not.toContain("ui.eventPartners.badge");
    expect(crew.textContent).toContain("ui.eventPartners.badge");
    expect(crew.textContent).not.toContain("ui.promotionCampaigns.viewAllItems");
  });

  it("shows eight booths per page and pages through the rest", async () => {
    await render(singleStopWith(9));

    expect(stalls()).toHaveLength(8);
    expect(findElements(container, (element) => element.tagName === "NAV" && element.getAttribute("aria-label") === "ui.promotionCampaigns.stallPages")).toHaveLength(1);
    await click(findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "accessibility.nextPage"));
    expect(stallNames()).toEqual(["Vendor 09"]);
  });

  it("has no pager for eight booths or fewer", async () => {
    await render(singleStopWith(8));

    expect(stalls()).toHaveLength(8);
    expect(findElements(container, (element) => element.tagName === "NAV" && element.getAttribute("aria-label") === "ui.promotionCampaigns.stallPages")).toHaveLength(0);
  });
});

describe("PromotionCampaignDetailClient load error", () => {
  it("shows the error card and retries the fetch", async () => {
    const fetchMock = vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ data: { campaign: fiesta } }) }));
    vi.stubGlobal("fetch", fetchMock);
    await render(null, "load");

    expect(findOne(container, (element) => element.getAttribute("role") === "alert").textContent).toContain("ui.promotionCampaigns.loadError");
    await click(findOne(container, (element) => element.tagName === "BUTTON" && element.textContent.includes("ui.actions.retry")));

    expect(fetchMock).toHaveBeenCalledWith("/api/customer/promotion-campaigns?slug=demo", { cache: "no-store" });
    expect(container.textContent).toContain("Pop-up Fiesta");
  });
});

describe("PromotionCampaignDetailClient copy", () => {
  it("has the event page keys in English, Malay and Simplified Chinese", () => {
    for (const locale of ["en", "ms", "zh-CN"]) {
      const messages = JSON.parse(readFileSync(resolve(process.cwd(), `app/i18n/locales/${locale}/customer.json`), "utf8")) as { ui: { promotionCampaigns: Record<string, string> } };
      for (const key of ["detailEyebrow", "todayOpen", "todayNext", "eventOver", "whichDay", "jumpToday", "howToReserve", "viewAllItems_other", "remindAll", "remindOne", "noStallsAtStop", "stallPages", "earlierStops_other"]) {
        expect(messages.ui.promotionCampaigns[key], `${locale} ${key}`).toBeTruthy();
      }
    }
  });
});
