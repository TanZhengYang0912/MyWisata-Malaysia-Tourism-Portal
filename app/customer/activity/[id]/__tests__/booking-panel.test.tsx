import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import customer from "@/app/i18n/locales/en/customer.json";
import { findElements, findOne, installTestDom, TestElement, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import type { BookingSlot } from "@/backend/core/types";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: "en" },
    t: (key: string, options: Record<string, unknown> = {}) => {
      const lookup = (path: string) => path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], customer);
      const text = lookup(key) ?? lookup(`${key}_other`) ?? key;
      return String(text).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name]));
    },
  }),
}));

// The test DOM cannot run Radix; the real focus return and keyboard use are checked in a browser.
vi.mock("@/components/ui/dialog", async () => {
  const ReactModule = await import("react");
  const State = ReactModule.createContext<{ open: boolean; onOpenChange: (open: boolean) => void }>({ open: false, onOpenChange: () => {} });
  return {
    Dialog: ({ children, ...state }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) => <State.Provider value={state}>{children}</State.Provider>,
    DialogTrigger: ({ children }: { children: React.ReactElement<Record<string, unknown>> }) => {
      const state = ReactModule.useContext(State);
      return ReactModule.cloneElement(children, { "data-dialog-trigger": "", onClick: () => state.onOpenChange(true) });
    },
    DialogContent: ({ children }: { children: React.ReactNode }) => (ReactModule.useContext(State).open ? <div role="dialog">{children}</div> : null),
    DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    DialogClose: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});
vi.mock("@/components/ui/select", async () => {
  const ReactModule = await import("react");
  const State = ReactModule.createContext<{ value?: string; disabled?: boolean; onValueChange?: (value: string) => void }>({});
  return {
    Select: ({ children, ...state }: { value: string; disabled?: boolean; onValueChange: (value: string) => void; children: React.ReactNode }) => <State.Provider value={state}>{children}</State.Provider>,
    SelectTrigger: ({ children, ...props }: React.ComponentProps<"button">) => <button type="button" data-time="" disabled={ReactModule.useContext(State).disabled} {...props}>{children}</button>,
    SelectValue: ({ placeholder }: { placeholder: string }) => <span>{ReactModule.useContext(State).value || placeholder}</span>,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, disabled, children }: { value: string; disabled?: boolean; children: React.ReactNode }) => {
      const state = ReactModule.useContext(State);
      return <button type="button" role="option" aria-selected={state.value === value} disabled={disabled} onClick={() => state.onValueChange?.(value)}>{children}</button>;
    },
  };
});

import { BookingPanel, type BookingPanelHandle } from "../bodies/booking-panel";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let focused: TestElement[];

const onSlotChange = vi.fn();
const onDateChange = vi.fn();

function slot(id: string, startsAt: string, overrides: Partial<BookingSlot> = {}): BookingSlot {
  return { id, activityId: "p1", outletId: "o1", startsAt: `${startsAt}:00+08:00`, capacity: 10, booked: 7, ...overrides };
}

const SLOTS = [
  slot("past", "2026-12-25T08:00"),
  slot("dec26-11", "2026-12-26T11:00"),
  slot("dec26-14", "2026-12-26T14:00", { booked: 10 }),
  slot("dec26-16", "2026-12-26T16:00"),
  slot("dec27-9", "2026-12-27T09:00"),
  slot("dec28-9", "2026-12-28T09:00", { booked: 10 }),
  slot("feb1-9", "2027-02-01T09:00"),
];

async function render(slots = SLOTS, error: "date" | "time" | null = null, ref?: React.Ref<BookingPanelHandle>) {
  function Harness() {
    const [slotId, setSlotId] = React.useState("");
    return <BookingPanel ref={ref} slots={slots} slotId={slotId} error={error} onDateChange={onDateChange} onSlotChange={(id) => { onSlotChange(id); setSlotId(id); }} />;
  }
  await act(async () => root.render(<Harness />));
}

const click = (element: TestElement) => act(async () => element.click());
const text = (element: TestElement) => element.textContent.replace(/\u202f/g, " ");
const dateField = () => findOne(container, (el) => el.hasAttribute("data-dialog-trigger"));
const timeField = () => findElements(container, (el) => el.hasAttribute("data-time"))[0];
const dialog = () => findElements(container, (el) => el.getAttribute("role") === "dialog")[0];
const named = (label: string) => findOne(container, (el) => el.tagName === "BUTTON" && (el.getAttribute("aria-label") ?? "").startsWith(label));
const options = () => findElements(container, (el) => el.getAttribute("role") === "option");
async function pick(day: string) {
  await click(dateField());
  await click(named(day));
}

describe("BookingPanel", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T12:00:00+08:00") });
    onSlotChange.mockReset();
    onDateChange.mockReset();
    focused = [];
    vi.spyOn(TestElement.prototype, "focus").mockImplementation(function (this: TestElement) { focused.push(this); });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.removeChild(container);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("starts without a date and keeps the time closed", async () => {
    await render();
    expect(text(dateField())).toBe("Choose a date");
    expect(timeField().disabled).toBe(true);
    expect(text(timeField())).toBe("Choose a time");
    expect(dialog()).toBeUndefined();
    expect(onSlotChange).not.toHaveBeenCalled();
  });

  it("opens the calendar on the first bookable month and blocks days without a free time", async () => {
    await render();
    await click(dateField());
    expect(text(dialog())).toContain("December 2026");
    expect(named("Saturday, December 26, 2026").disabled).toBe(false);
    expect(named("Friday, December 25, 2026").disabled).toBe(true);
    expect(named("Monday, December 28, 2026").disabled).toBe(true);
    expect(named("Tuesday, December 29, 2026").disabled).toBe(true);
    // Days of the neighbouring months are blank, not buttons.
    expect(findElements(dialog(), (el) => (el.getAttribute("aria-label") ?? "").includes("January"))).toHaveLength(0);
  });

  it("moves only between the first and last bookable month", async () => {
    await render();
    await click(dateField());
    expect(named("Previous month").disabled).toBe(true);
    await click(named("Next month"));
    expect(text(dialog())).toContain("January 2027");
    expect(named("Previous month").disabled).toBe(false);
    await click(named("Next month"));
    expect(text(dialog())).toContain("February 2027");
    expect(named("Next month").disabled).toBe(true);
  });

  it("closes on a chosen day, shows it in the field and lists its times, full ones blocked", async () => {
    await render();
    await pick("Saturday, December 26, 2026");
    expect(dialog()).toBeUndefined();
    expect(text(dateField())).toBe("Sat, Dec 26");
    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(timeField().disabled).toBe(false);
    expect(options().map((option) => [text(option), option.disabled])).toEqual([
      ["11:00 am, 3 left", false],
      ["2:00 pm, Full", true],
      ["4:00 pm, 3 left", false],
    ]);
    await click(options()[0]);
    expect(onSlotChange).toHaveBeenLastCalledWith("dec26-11");
  });

  it("does not list a time that has passed", async () => {
    await render([slot("past", "2026-12-25T08:00"), slot("later", "2026-12-25T15:00"), slot("last", "2026-12-25T17:00")]);
    await pick("Friday, December 25, 2026");
    expect(options().map(text)).toEqual(["3:00 pm, 3 left", "5:00 pm, 3 left"]);
  });

  it("shows the only time of a day as text and selects it", async () => {
    await render();
    await pick("Sunday, December 27, 2026");
    expect(timeField()).toBeUndefined();
    expect(text(container)).toContain("9:00 am, 3 left");
    expect(onSlotChange).toHaveBeenLastCalledWith("dec27-9");
  });

  it("clears the time when the day changes", async () => {
    await render();
    await pick("Sunday, December 27, 2026");
    await pick("Saturday, December 26, 2026");
    expect(onSlotChange).toHaveBeenLastCalledWith("");
    expect(text(timeField())).toBe("Choose a time");
  });

  it("reopens on the month of the chosen day", async () => {
    await render();
    await click(dateField());
    await click(named("Next month"));
    await click(named("Next month"));
    await click(named("Monday, February 1, 2027"));
    await click(dateField());
    expect(text(dialog())).toContain("February 2027");
    expect(named("Monday, February 1, 2027").getAttribute("aria-pressed")).toBe("true");
  });

  it.each([
    ["no slots", [], customer.ui.states.noSlots],
    ["all full", [slot("full", "2026-12-28T09:00", { booked: 10 })], customer.ui.states.allDatesFull],
    ["only past", [slot("past", "2026-12-25T08:00")], customer.ui.states.noDates],
  ])("explains %s instead of showing fields", async (_name, slots, message) => {
    await render(slots);
    expect(text(container)).toContain(message);
    expect(findElements(container, (el) => el.tagName === "BUTTON")).toHaveLength(0);
  });

  it.each([["date", "Choose a date first"], ["time", "Choose a time first"]] as const)("announces a missing %s", async (error, message) => {
    await render(SLOTS, error);
    expect(findElements(container, (el) => el.getAttribute("role") === "alert").map(text)).toEqual([message]);
  });

  it("focuses the first missing field: the date, then the time", async () => {
    const ref = React.createRef<BookingPanelHandle>();
    await render(SLOTS, null, ref);
    ref.current!.focusFirstMissing();
    expect(focused.at(-1)).toBe(dateField());
    await pick("Saturday, December 26, 2026");
    ref.current!.focusFirstMissing();
    expect(focused.at(-1)).toBe(timeField());
    await click(options()[0]);
    focused = [];
    ref.current!.focusFirstMissing();
    expect(focused).toHaveLength(0);
  });
});
