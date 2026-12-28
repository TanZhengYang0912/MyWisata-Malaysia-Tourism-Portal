import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestElement, TestEvent, type TestDocument } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), showFeedback: vi.fn(), t: (key: string, values?: Record<string, unknown>) => (values?.name ? `${key}:${String(values.name)}` : key) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: mocks.t, i18n: { language: "ms", resolvedLanguage: "ms" } }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: mocks.showFeedback }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/hooks/use-visible-review-refresh", () => ({ useVisibleReviewRefresh: () => ({ refresh: vi.fn(), hasRefreshError: false, lastSuccessAt: null }) }));

import OutletBadgesPage from "../page";

const badge = (slug: string) => ({ slug, label_en: `${slug} en`, label_ms: `${slug} ms`, label_zh: `${slug} zh` });
const request = { outletId: "o1", outletName: "Kopi Lane", vendorName: "Kopi Sdn Bhd", version: "v1", waitingSince: "2026-12-20T00:00:00Z", current: [badge("gem")], proposed: [badge("gem"), badge("late")] };
let document: TestDocument;
let createRoot: typeof import("react-dom/client").createRoot;
let container: TestElement;
let root: ReturnType<typeof createRoot>;
let decision: { status: number; code?: string };

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const byLabel = (label: string) => findOne(container, (element) => element.getAttribute("aria-label") === label);
const writes = () => mocks.fetch.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => ({ url, method: init.method, body: JSON.parse(init.body) }));
async function click(element: TestElement) {
  await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); });
  await settle();
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});
beforeEach(async () => {
  decision = { status: 200 };
  mocks.showFeedback.mockReset();
  mocks.fetch.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method) return Response.json({ error: { code: decision.code } }, { status: decision.status });
    return Response.json({ data: url.includes("/reviews") ? { items: [request], total: 1, totalPages: 1, pageSize: 10 } : { badges: [{ id: "b1", is_active: true, ...badge("gem") }] } });
  });
  vi.stubGlobal("fetch", mocks.fetch);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => { root.render(<OutletBadgesPage />); });
  await settle();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe("outlet badge admin page", () => {
  it("shows each waiting choice next to what customers see now, in the reader's language", () => {
    expect(container.textContent).toContain("Kopi Lane");
    expect(container.textContent).toContain("gem ms");
    expect(container.textContent).toContain("late ms");
  });

  it("approves the version on screen", async () => {
    await click(byLabel("outletBadges.approveFor:Kopi Lane"));
    expect(writes()).toEqual([{ url: "/api/admin/outlet-badges/reviews", method: "POST", body: { outletId: "o1", action: "approve", expectedVersion: "v1" } }]);
    expect(mocks.showFeedback).toHaveBeenCalledWith("success", "outletBadges.success.approve:Kopi Lane");
  });

  it("explains a choice that changed meanwhile and loads the list again", async () => {
    decision = { status: 409, code: "REVIEW_CONFLICT" };
    const reads = () => mocks.fetch.mock.calls.filter(([url, init]) => !init?.method && String(url).includes("/reviews")).length;
    const before = reads();
    await click(byLabel("outletBadges.approveFor:Kopi Lane"));
    expect(mocks.showFeedback).toHaveBeenCalledWith("error", "outletBadges.errors.conflict");
    expect(reads()).toBe(before + 1);
  });

  it("asks for a reason before rejecting and asks before turning a badge off", async () => {
    await click(byLabel("outletBadges.rejectFor:Kopi Lane"));
    expect(findOne(container, (element) => element.getAttribute("role") === "alertdialog").textContent).toContain("reviewReason.category");
    expect(writes()).toHaveLength(0);
    await click(findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "actions.cancel"));

    await click(byLabel("outletBadges.turnOffFor:gem en"));
    expect(writes()).toHaveLength(0);
    const dialog = findOne(container, (element) => element.getAttribute("role") === "alertdialog");
    await click(findElements(dialog, (element) => element.tagName === "BUTTON" && element.textContent.includes("outletBadges.turnOff")).at(-1)!);
    expect(writes()).toEqual([{ url: "/api/admin/outlet-badges", method: "PATCH", body: { id: "b1", isActive: false } }]);
  });
});
