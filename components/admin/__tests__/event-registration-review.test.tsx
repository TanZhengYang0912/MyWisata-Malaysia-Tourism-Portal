import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), refresh: vi.fn(), showFeedback: vi.fn(), prompt: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: (() => {
    const t = (key: string) => key;
    return () => ({ t, i18n: { resolvedLanguage: "en" } });
  })(),
}));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: mocks.showFeedback }) }));
vi.mock("@/components/providers/app-dialog", () => ({ useAppDialog: () => ({ prompt: mocks.prompt }) }));
vi.mock("@/hooks/use-visible-review-refresh", () => ({
  useVisibleReviewRefresh: () => ({ refresh: mocks.refresh, lastSuccessAt: 0, hasRefreshError: false }),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <section role="dialog">{children}</section>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

import { EventRegistrationReview } from "@/components/admin/event-registration-review";

const registration = {
  id: "reg-1", campaignId: "campaign-1", campaignTitle: "Heritage Walk KL", locationName: "Main Hall",
  vendorId: "vendor-1", vendorName: "Nasi Stall", stallNumber: "", requestedStallNumber: "B2",
  locationMaxStalls: 10, locationOccupiedStalls: 2, stallDescription: "Rice and sambal.",
  stallPosterUrl: "https://example.com/stall.jpg", status: "pending", rejectionReason: null, closedReason: null,
  changesRequestedReason: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  products: [{ id: "p1", name: "A".repeat(60), price: 180, imageUrl: null, itemKind: "product", dailyQuantity: 5, active: true }],
};

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;

async function render(element: React.ReactElement) {
  await act(async () => {
    root.render(element);
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const buttonWithText = (text: string) => findElements(container, (element) => element.tagName === "BUTTON" && element.textContent === text);

describe("EventRegistrationReview", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    mocks.fetch.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { registration } }) });
    vi.stubGlobal("fetch", mocks.fetch);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.unstubAllGlobals();
  });

  it("shows the title row first with a refresh icon, not a page refresh row", async () => {
    await render(<EventRegistrationReview id="reg-1" />);
    const firstHeading = findElements(container, (element) => /^H[1-3]$/.test(element.tagName))[0];
    expect(firstHeading.textContent).toBe("Nasi Stall");
    expect(findElements(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "eventRegistrations.refreshNow")).toHaveLength(1);
    expect(buttonWithText("actions.refresh")).toHaveLength(0);
  });

  it("shows a skeleton in dialog layout while loading", () => {
    const markup = renderToStaticMarkup(<EventRegistrationReview id="reg-1" layout="dialog" />);
    expect(markup).toContain("animate-pulse");
    expect(markup).toContain('role="status"');
  });

  it("stacks one column in dialog layout and puts the decisions in the footer", async () => {
    await render(<EventRegistrationReview id="reg-1" layout="dialog" />);
    expect(findElements(container, (element) => (element.getAttribute("class") ?? "").includes("md:grid-cols-"))).toHaveLength(0);
    const footer = findOne(container, (element) => element.hasAttribute("data-review-footer"));
    for (const label of ["eventRegistrations.actions.approve", "eventRegistrations.actions.requestChanges", "eventRegistrations.actions.reject"]) {
      expect(findElements(footer, (element) => element.tagName === "BUTTON" && element.textContent === label)).toHaveLength(1);
    }
    const price = findOne(container, (element) => element.tagName === "SPAN" && element.textContent.includes("180"));
    expect(price.getAttribute("class")).toContain("shrink-0");
  });

  it("calls onBack from the Back button", async () => {
    const onBack = vi.fn();
    await render(<EventRegistrationReview id="reg-1" layout="dialog" onBack={onBack} backLabel="Back" />);
    await act(async () => {
      findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "Back")
        .dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("keeps the page layout without Back", async () => {
    await render(<EventRegistrationReview id="reg-1" />);
    expect(findElements(container, (element) => element.hasAttribute("data-review-footer"))).toHaveLength(0);
    expect(findElements(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "Back")).toHaveLength(0);
    expect(findElements(container, (element) => (element.getAttribute("class") ?? "").includes("md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"))).toHaveLength(1);
  });
});
