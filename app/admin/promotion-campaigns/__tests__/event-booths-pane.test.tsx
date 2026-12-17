import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: (() => {
    const t = (key: string, values?: Record<string, unknown>) => values && "count" in values ? `${key}:${values.count}` : key;
    return () => ({ t, i18n: { resolvedLanguage: "en" } });
  })(),
}));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a> }));

import { LocationBooths, useEventBooths } from "@/app/admin/promotion-campaigns/event-booths-pane";

const rows = [
  { id: "reg-1", locationId: "loc-1", vendorName: "Nasi Stall", status: "pending", stallNumber: "", requestedStallNumber: "B2", createdAt: "2026-12-01T00:00:00Z" },
  { id: "reg-2", locationId: "loc-2", vendorName: "Kopi Cart", status: "approved", stallNumber: "C4", requestedStallNumber: null, createdAt: "2026-12-02T00:00:00Z" },
];

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const onOpen = vi.fn();

function Harness({ counts = [1, 1] }: { counts?: number[] }) {
  const source = useEventBooths("campaign-1");
  return (
    <>
      <div data-location="loc-1"><LocationBooths locationId="loc-1" count={counts[0]} pending={1} source={source} onOpen={onOpen} /></div>
      <div data-location="loc-2"><LocationBooths locationId="loc-2" count={counts[1]} pending={0} source={source} onOpen={onOpen} /></div>
    </>
  );
}

async function flush(work: () => void = () => {}) {
  await act(async () => {
    work();
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const location = (id: string) => findOne(container, (element) => element.getAttribute("data-location") === id);
const toggle = (scope: TestElement) => findOne(scope, (element) => element.tagName === "BUTTON" && element.textContent.includes("promotionCampaigns.booths.toggle"));
const click = (element: TestElement, init: Record<string, unknown> = {}) => flush(() => {
  element.dispatchEvent(Object.assign(new TestEvent("click", { bubbles: true }), { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...init }));
});

describe("LocationBooths", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    onOpen.mockReset();
    mocks.fetch.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { registrations: rows, truncated: false } }) });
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

  it("starts collapsed and loads booths on the first press only", async () => {
    await flush(() => root.render(<Harness />));
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(toggle(location("loc-1")).getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("Nasi Stall");
    await click(toggle(location("loc-1")));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith("/api/admin/promotion-campaigns/campaign-1/registrations", expect.objectContaining({ cache: "no-store" }));
    await click(toggle(location("loc-2")));
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(location("loc-1").textContent).toContain("Nasi Stall");
    expect(location("loc-1").textContent).not.toContain("Kopi Cart");
    expect(location("loc-2").textContent).toContain("Kopi Cart");
  });

  it("shows the pending badge and opens a review on a plain click", async () => {
    await flush(() => root.render(<Harness />));
    expect(toggle(location("loc-1")).textContent).toContain("promotionCampaigns.booths.pending:1");
    expect(toggle(location("loc-2")).textContent).not.toContain("promotionCampaigns.booths.pending");
    await click(toggle(location("loc-1")));
    const link = findOne(container, (element) => element.tagName === "A" && element.getAttribute("href") === "/admin/event-registrations/reg-1");
    await click(link, { ctrlKey: true });
    expect(onOpen).not.toHaveBeenCalled();
    await click(link);
    expect(onOpen).toHaveBeenCalledWith("reg-1");
  });

  it("hides the toggle when the location has no booths", async () => {
    await flush(() => root.render(<Harness counts={[1, 0]} />));
    expect(findElements(location("loc-2"), (element) => element.tagName === "BUTTON")).toHaveLength(0);
  });

  it("shows the load error and the truncated note", async () => {
    mocks.fetch.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await flush(() => root.render(<Harness />));
    await click(toggle(location("loc-1")));
    expect(location("loc-1").textContent).toContain("eventRegistrations.errors.load");

    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    mocks.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: { registrations: rows, truncated: true } }) });
    await flush(() => root.render(<Harness />));
    await click(toggle(location("loc-1")));
    expect(location("loc-1").textContent).toContain("promotionCampaigns.booths.truncated");
  });
});
