import React, { act, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }),
}));

import { DateRangeFilter } from "@/app/admin/promotion-campaigns/date-range-filter";
import type { DateRange } from "@/lib/customer/explore-events";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const changes = vi.fn();

function Harness({ initial = null }: { initial?: DateRange | null }) {
  const [value, setValue] = useState<DateRange | null>(initial);
  return <DateRangeFilter value={value} today="2026-12-16" onChange={(next) => { changes(next); setValue(next); }} />;
}

function render(initial: DateRange | null = null) {
  act(() => root.render(<Harness initial={initial} />));
}

function click(element: TestElement) {
  act(() => { element.dispatchEvent(Object.assign(new TestEvent("click", { bubbles: true }), { button: 0 })); });
}

const trigger = () => findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-haspopup") === "dialog");
const day = (value: string) => findOne(container, (element) => element.getAttribute("data-day") === value);
const popover = () => findElements(container, (element) => element.getAttribute("role") === "dialog")[0] ?? null;
const byLabel = (label: string) => findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === label);
const byText = (text: string) => findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === text);

describe("DateRangeFilter", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    changes.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("picks a range with two days and clears it by picking one day twice", () => {
    render();
    expect(trigger().textContent).toContain("promotionCampaigns.list.anyDates");
    click(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(popover()).not.toBeNull();
    click(day("2026-12-20"));
    expect(changes).toHaveBeenLastCalledWith({ from: "2026-12-20", to: "2026-12-20" });
    click(day("2026-12-26"));
    expect(changes).toHaveBeenLastCalledWith({ from: "2026-12-20", to: "2026-12-26" });
    expect(day("2026-12-26").getAttribute("aria-pressed")).toBe("true");
    expect(day("2026-12-23").getAttribute("aria-pressed")).toBe("false");
    expect(day("2026-12-23").getAttribute("data-in-range")).toBe("true");
    expect(popover()).not.toBeNull();
    expect(trigger().textContent).toContain("Dec 20, 2026 – Dec 26, 2026");

    act(() => root.unmount());
    root = createRoot(container as unknown as Element);
    render({ from: "2026-12-20", to: "2026-12-20" });
    click(trigger());
    click(day("2026-12-20"));
    expect(changes).toHaveBeenLastCalledWith(null);
  });

  it("allows past days and moves between months", () => {
    render();
    click(trigger());
    expect(day("2026-12-01").disabled).toBe(false);
    click(byLabel("promotionCampaigns.list.nextMonth"));
    expect(day("2027-01-01")).toBeTruthy();
    click(byLabel("promotionCampaigns.list.previousMonth"));
    click(byLabel("promotionCampaigns.list.previousMonth"));
    expect(day("2026-11-30")).toBeTruthy();
  });

  it("clears from the trigger and from the popover", () => {
    render();
    click(trigger());
    expect(byText("filters.clear").disabled).toBe(true);
    expect(findElements(container, (element) => element.getAttribute("aria-label") === "promotionCampaigns.list.clearDates")).toHaveLength(0);
    click(day("2026-12-20"));
    click(byText("filters.clear"));
    expect(changes).toHaveBeenLastCalledWith(null);
    click(day("2026-12-21"));
    click(byLabel("promotionCampaigns.list.clearDates"));
    expect(changes).toHaveBeenLastCalledWith(null);
  });

  it("closes on Done and Escape and returns focus to the trigger", () => {
    render();
    const focus = vi.spyOn(trigger(), "focus");
    click(trigger());
    click(byText("promotionCampaigns.list.done"));
    expect(popover()).toBeNull();
    expect(focus).toHaveBeenCalledTimes(1);
    click(trigger());
    act(() => { document.dispatchEvent(Object.assign(new TestEvent("keydown"), { key: "Escape" })); });
    expect(popover()).toBeNull();
    expect(focus).toHaveBeenCalledTimes(2);
    click(trigger());
    act(() => { document.dispatchEvent(new TestEvent("pointerdown")); });
    expect(popover()).toBeNull();
  });
});
