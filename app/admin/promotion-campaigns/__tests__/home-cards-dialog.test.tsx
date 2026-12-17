import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), confirm: vi.fn(async () => true), showFeedback: vi.fn(), onClose: vi.fn(), onSaved: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}|${Object.values(values).join("|")}` : key) }),
}));
vi.mock("@/components/providers/app-dialog", () => ({ useAppDialog: () => ({ confirm: mocks.confirm }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: mocks.showFeedback }) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: React.ReactNode }) => <section role="dialog">{children}</section>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

const FIESTA = "11111111-1111-4111-8111-111111111111";
const HERITAGE = "22222222-2222-4222-8222-222222222222";
const JONKER = "33333333-3333-4333-8333-333333333333";
const UPDATED_AT = "2026-12-17T06:35:00.123456+00:00";
const candidates = [
  { id: FIESTA, title: "Pop-up Fiesta", posterUrl: null, locations: [{ id: "kl", name: "KL", startsOn: "2026-12-01", endsOn: "2026-12-31" }, { id: "pg", name: "Penang", startsOn: "2026-12-01", endsOn: "2026-12-31" }] },
  { id: HERITAGE, title: "Heritage Walk KL", posterUrl: null, locations: [] },
  { id: JONKER, title: "Jonker Walk", posterUrl: null, locations: [] },
];
const fiestaCard = { slot: 1, campaignId: FIESTA, campaignTitle: "Pop-up Fiesta", titles: { en: null, ms: null, "zh-CN": null }, imagePath: null, imageUrl: null, locationId: null, showStalls: true };
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data, error: null }) }) as Response;

describe("HomeCardsDialog", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;

  beforeAll(() => { document = installTestDom(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === "PUT"
      ? ok({ changed: true, updatedAt: UPDATED_AT })
      : ok({ cards: [fiestaCard], updatedAt: UPDATED_AT, candidates }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = (await import("react-dom/client")).createRoot(container as unknown as Element);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.unstubAllGlobals();
  });

  const render = async () => {
    const { HomeCardsDialog } = await import("@/app/admin/promotion-campaigns/home-cards-dialog");
    await act(async () => {
      root.render(<HomeCardsDialog onClose={mocks.onClose} onSaved={mocks.onSaved} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  const rows = () => findElements(container, (element) => element.tagName === "LI");
  const button = (label: string) => findOne(container, (element) => element.tagName === "BUTTON" && (element.getAttribute("aria-label") ?? element.textContent).startsWith(label));
  const click = async (element: TestElement) => { await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); }); };
  const choose = async (select: TestElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), "value")?.set?.call(select, value);
      select.dispatchEvent(new TestEvent("change", { bubbles: true }));
    });
  };
  const selects = () => findElements(container, (element) => element.tagName === "SELECT");

  it("shows four slots, the pick first and the events Home will auto-fill", async () => {
    await render();
    expect(rows()).toHaveLength(4);
    expect(rows()[0].textContent).toContain("Pop-up Fiesta");
    expect(rows()[1].textContent).toContain("promotionCampaigns.homeCards.autoEvent|Heritage Walk KL");
    expect(rows()[2].textContent).toContain("promotionCampaigns.homeCards.autoEvent|Jonker Walk");
    expect(rows()[3].textContent).toContain("promotionCampaigns.homeCards.autoEmpty");
    expect(button("actions.save").disabled).toBe(true);
  });

  it("does not offer an event already in another slot, and saves the edited set", async () => {
    await render();
    await click(button("promotionCampaigns.homeCards.edit|2"));
    const fiestaOption = findOne(selects()[0], (element) => element.tagName === "OPTION" && element.getAttribute("value") === FIESTA);
    expect(fiestaOption.disabled).toBe(true);
    await choose(selects()[0], JONKER);
    expect(button("actions.save").disabled).toBe(false);
    await click(button("actions.save"));

    const [, init] = mocks.fetch.mock.calls.find(([, options]) => options?.method === "PUT")!;
    expect(JSON.parse(init.body)).toEqual({
      cards: [
        { slot: 1, campaignId: FIESTA, titles: { en: null, ms: null, "zh-CN": null }, imagePath: null, locationId: null, showStalls: true },
        { slot: 2, campaignId: JONKER, titles: { en: null, ms: null, "zh-CN": null }, imagePath: null, locationId: null, showStalls: true },
      ],
      expectedUpdatedAt: UPDATED_AT,
      discardedImagePaths: [],
    });
    expect(mocks.onSaved).toHaveBeenCalledWith(new Map([[FIESTA, 1], [JONKER, 2]]));
    expect(mocks.onClose).toHaveBeenCalled();
  });

  it("moves a pick down and sets a slot back to Auto", async () => {
    await render();
    await click(button("promotionCampaigns.homeCards.moveDown|1"));
    expect(rows()[0].textContent).toContain("promotionCampaigns.homeCards.autoEvent|Heritage Walk KL");
    expect(rows()[1].textContent).toContain("Pop-up Fiesta");
    await click(button("promotionCampaigns.homeCards.setAuto|2"));
    expect(rows()[0].textContent).toContain("promotionCampaigns.homeCards.autoEvent|Pop-up Fiesta");
    expect(button("actions.save").disabled).toBe(false);
  });

  it("reloads on a stale save and says so", async () => {
    await render();
    mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === "PUT"
      ? ({ ok: false, status: 409, json: async () => ({}) }) as Response
      : ok({ cards: [fiestaCard], updatedAt: UPDATED_AT, candidates }));
    await click(button("promotionCampaigns.homeCards.setAuto|1"));
    await click(button("actions.save"));
    expect(container.textContent).toContain("promotionCampaigns.homeCards.stale");
    expect(rows()[0].textContent).toContain("Pop-up Fiesta");
    expect(mocks.onClose).not.toHaveBeenCalled();
  });
});
