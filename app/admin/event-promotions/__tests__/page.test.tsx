import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), showFeedback: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: (() => {
    const t = (key: string) => key;
    return () => ({ t, i18n: { resolvedLanguage: "en" } });
  })(),
}));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: mocks.showFeedback }) }));
vi.mock("@/components/admin/hub-tabs", () => ({ AdminHubTabs: () => null }));
vi.mock("@/components/admin/event-promotion-review", () => ({ EventPromotionReview: () => null }));
vi.mock("@/hooks/use-visible-review-refresh", () => ({ useVisibleReviewRefresh: () => ({ refresh: vi.fn(), lastSuccessAt: 0, hasRefreshError: false }) }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a> }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <section role="dialog">{children}</section>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

import AdminEventPromotionsPage from "@/app/admin/event-promotions/page";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;

const response = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response;
// Metric value cells, in grid order: pending, changes requested, approved, paid, total.
const metricValues = () => findElements(container, (element) => element.tagName === "P" && (element.getAttribute("class") ?? "").includes("text-2xl"));

async function render() {
  await act(async () => {
    root.render(<AdminEventPromotionsPage />);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("Admin event promotions metrics", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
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

  it("shows metric skeletons until counts load and never a fake zero", async () => {
    let release!: (value: Response) => void;
    mocks.fetch.mockReset().mockImplementation(async (url: string) => String(url).startsWith("/api/admin/event-promotions?")
      ? new Promise<Response>((resolve) => { release = resolve; })
      : response({}));
    await render();
    expect(metricValues()).toHaveLength(5);
    for (const value of metricValues()) {
      expect(value.textContent).toBe("");
      expect(findElements(value, (element) => (element.getAttribute("class") ?? "").includes("animate-pulse"))).toHaveLength(1);
    }
    await act(async () => {
      release(response({ data: { promotions: [], total: 0, totalPages: 0, counts: { pending: 1, all: 6 } } }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(metricValues().map((value) => value.textContent)).toEqual(["1", "0", "0", "0", "6"]);
  });

  it("shows a dash when the first load fails", async () => {
    mocks.fetch.mockReset().mockImplementation(async (url: string) => String(url).startsWith("/api/admin/event-promotions?")
      ? response({ error: { message: "nope" } }, false)
      : response({}));
    await render();
    expect(metricValues().map((value) => value.textContent)).toEqual(["—", "—", "—", "—", "—"]);
  });
});
