import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findElements,
  findOne,
  installTestDom,
  TestElement,
  TestEvent,
  type TestDocument,
} from "@/components/shared/__tests__/render-test-dom";
import type { Trip, TripHubPage } from "@/backend/domains/trips";

const mocks = vi.hoisted(() => ({
  createTripAction: vi.fn(),
  deleteTripAction: vi.fn(),
  restoreLegacyTripsAction: vi.fn(),
  updateTripDatesAction: vi.fn(),
  alert: vi.fn(),
  confirm: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({}),
}));

vi.mock("../actions", () => ({
  createTripAction: mocks.createTripAction,
  deleteTripAction: mocks.deleteTripAction,
  restoreLegacyTripsAction: mocks.restoreLegacyTripsAction,
  updateTripDatesAction: mocks.updateTripDatesAction,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en", language: "en" },
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/providers/app-dialog", () => ({
  useAppDialog: () => ({
    alert: mocks.alert,
    confirm: mocks.confirm,
  }),
}));

import { TripHubClient } from "../trip-hub-client";

let document: TestDocument;
let createRoot: typeof import("react-dom/client").createRoot;
let container: TestElement;
let root: ReturnType<typeof createRoot>;

const tripA: Trip = {
  id: "trip-a",
  user_id: "user-1",
  name: "Penang Food Trail",
  start_date: "2026-08-01",
  end_date: "2026-08-04",
  created_at: "2026-07-01T00:00:00.000Z",
  updated_at: "2026-07-01T00:00:00.000Z",
};

const tripB: Trip = {
  id: "trip-b",
  user_id: "user-1",
  name: "Langkawi Escape",
  start_date: "2026-09-10",
  end_date: "2026-09-13",
  created_at: "2026-07-02T00:00:00.000Z",
  updated_at: "2026-07-02T00:00:00.000Z",
};

function makeHubPage(items: Trip[], page = 1, total = items.length): TripHubPage {
  return {
    items,
    total,
    page,
    pageSize: 10,
    totalPages: Math.ceil(total / 10),
    defaultTripNameSequence: 0,
  };
}

function pageResponse(page: TripHubPage) {
  return { ok: true, json: async () => ({ data: page }) };
}

async function settle() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

async function waitForTestCondition(predicate: () => boolean, description: string) {
  const timeoutAt = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() >= timeoutAt) throw new Error(`Timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await settle();
  }
  await settle();
}

async function waitForFetchCallCount(expectedCallCount: number) {
  await waitForTestCondition(() => mocks.fetch.mock.calls.length >= expectedCallCount, "fetch request");
}

function setInputValue(input: TestElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
  input.dispatchEvent(new TestEvent("input", { bubbles: true }));
}

function setSelectValue(select: TestElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), "value")?.set?.call(select, value);
  select.dispatchEvent(new TestEvent("change", { bubbles: true }));
}

function findInputByName(rootEl: TestElement, name: string) {
  return findOne(
    rootEl,
    (el) =>
      el.tagName === "INPUT" &&
      (el.getAttribute("name") === name || (el as unknown as { name?: string }).name === name),
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeAll(async () => {
  document = installTestDom();
  Object.assign(window, { location: { search: "" } });
  ({ createRoot } = await import("react-dom/client"));
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(window, { location: { search: "" } });
  mocks.confirm.mockResolvedValue(true);
  mocks.alert.mockResolvedValue(undefined);
  mocks.fetch.mockImplementation(async (input: string | URL | Request) => {
    const url = new URL(String(input), "https://example.test");
    const page = Number(url.searchParams.get("page") ?? "1");
    return pageResponse(makeHubPage(page === 2 ? [tripB] : [tripA], page, 12));
  });
  vi.stubGlobal("fetch", mocks.fetch);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  if (container.parentNode) document.body.removeChild(container);
  vi.unstubAllGlobals();
});

async function renderHub(trips: Trip[] = []) {
  await act(async () => {
    root.render(<TripHubClient initialPage={makeHubPage(trips)} />);
    await settle();
  });
}

async function openCreateForm() {
  const createBtn = findOne(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.trip.create"),
  );
  await act(async () => {
    createBtn.dispatchEvent(new TestEvent("click", { bubbles: true }));
    await settle();
  });
}

describe("TripHubClient hardening", () => {
  it("loads page two with the active filters and resets to page one when filters change", async () => {
    await act(async () => {
      root.render(<TripHubClient initialPage={makeHubPage([tripA], 1, 12)} />);
      await settle();
    });

    const nextPage = findOne(container, (el) => el.getAttribute("aria-label") === "accessibility.nextPage");
    const callsBeforePageChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      nextPage.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforePageChange + 1);
    });
    expect(mocks.fetch).toHaveBeenCalledWith(expect.stringContaining("page=2"), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(container.textContent).toContain("Langkawi Escape");

    const upcoming = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.trip.upcoming");
    const callsBeforeStatusChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      upcoming.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforeStatusChange + 1);
    });
    const lastFetchCall = mocks.fetch.mock.calls[mocks.fetch.mock.calls.length - 1];
    const lastRequest = new URL(String(lastFetchCall?.[0]), "https://example.test");
    expect(lastRequest.searchParams.get("page")).toBe("1");
    expect(lastRequest.searchParams.get("status")).toBe("upcoming");

    const sort = findOne(container, (el) => el.tagName === "SELECT" && el.getAttribute("aria-label") === "ui.trip.sortBy");
    const callsBeforeSortChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      setSelectValue(sort, "oldest");
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforeSortChange + 1);
    });
    const lastSortFetchCall = mocks.fetch.mock.calls[mocks.fetch.mock.calls.length - 1];
    const sortRequest = new URL(String(lastSortFetchCall?.[0]), "https://example.test");
    expect(sortRequest.searchParams.get("page")).toBe("1");
    expect(sortRequest.searchParams.get("sort")).toBe("oldest");
  });

  it("debounces search and resets page for name and date filters", async () => {
    await act(async () => {
      root.render(<TripHubClient initialPage={makeHubPage([tripA], 1, 12)} />);
      await settle();
    });
    const nextPage = () => findOne(container, (el) => el.getAttribute("aria-label") === "accessibility.nextPage");
    const callsBeforePageChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      nextPage().dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforePageChange + 1);
    });

    const search = findOne(container, (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "ui.trip.searchPlaceholder");
    const callsBeforeSearch = mocks.fetch.mock.calls.length;
    await act(async () => {
      setInputValue(search, "Penang");
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforeSearch + 1);
    });
    let requestUrl = new URL(String(mocks.fetch.mock.calls[mocks.fetch.mock.calls.length - 1]?.[0]), "https://example.test");
    expect(requestUrl.searchParams.get("page")).toBe("1");
    expect(requestUrl.searchParams.get("query")).toBe("Penang");

    const callsBeforePageChangeAfterSearch = mocks.fetch.mock.calls.length;
    await act(async () => {
      nextPage().dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforePageChangeAfterSearch + 1);
    });
    const fromDate = findOne(container, (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "ui.trip.fromDate");
    const callsBeforeDateChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      setInputValue(fromDate, "2026-09-01");
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforeDateChange + 1);
    });
    requestUrl = new URL(String(mocks.fetch.mock.calls[mocks.fetch.mock.calls.length - 1]?.[0]), "https://example.test");
    expect(requestUrl.searchParams.get("page")).toBe("1");
    expect(requestUrl.searchParams.get("from")).toBe("2026-09-01");
  });

  it("ignores a stale page response after a newer filter request completes", async () => {
    const stalePage = deferred<ReturnType<typeof pageResponse>>();
    mocks.fetch
      .mockImplementationOnce(() => stalePage.promise)
      .mockImplementationOnce(async () => pageResponse(makeHubPage([tripA], 1, 2)));

    await act(async () => {
      root.render(<TripHubClient initialPage={makeHubPage([tripA], 1, 12)} />);
      await settle();
    });
    const nextPage = findOne(container, (el) => el.getAttribute("aria-label") === "accessibility.nextPage");
    const callsBeforePageChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      nextPage.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforePageChange + 1);
    });
    const past = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "ui.trip.past");
    const callsBeforeFilterChange = mocks.fetch.mock.calls.length;
    await act(async () => {
      past.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await act(async () => {
      await waitForFetchCallCount(callsBeforeFilterChange + 1);
    });
    await act(async () => {
      stalePage.resolve(pageResponse(makeHubPage([tripB], 2, 12)));
      await settle();
    });

    expect(container.textContent).toContain("Penang Food Trail");
    expect(container.textContent).not.toContain("Langkawi Escape");
  });

  it("refreshes after deletion and accepts the server-clamped final page", async () => {
    mocks.fetch.mockResolvedValueOnce(pageResponse(makeHubPage([tripA], 1, 10)));
    mocks.deleteTripAction.mockResolvedValueOnce({ ok: true, value: undefined, version: "v2" });
    await act(async () => {
      root.render(<TripHubClient initialPage={makeHubPage([tripB], 2, 11)} />);
      await settle();
    });

    const deleteButton = findOne(container, (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "ui.trip.delete");
    const callsBeforeDelete = mocks.fetch.mock.calls.length;
    await act(async () => {
      deleteButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    await waitForTestCondition(() => mocks.deleteTripAction.mock.calls.length === 1, "delete action");
    await waitForFetchCallCount(callsBeforeDelete + 1);
    await act(async () => settle());
    expect(mocks.deleteTripAction).toHaveBeenCalledWith(tripB.id, tripB.updated_at);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Penang Food Trail");
    expect(container.textContent).not.toContain("Langkawi Escape");
    expect(findElements(container, (el) => el.getAttribute("aria-label") === "accessibility.nextPage")).toHaveLength(0);
  });

  it("prevents submitting invalid or reversed dates and shows an error without calling createTripAction", async () => {
    await renderHub([]);
    await openCreateForm();

    const startInput = findInputByName(container, "start_date");
    const endInput = findInputByName(container, "end_date");
    const form = findOne(container, (el) => el.tagName === "FORM");

    await act(async () => {
      setInputValue(startInput, "2026-06-10");
      setInputValue(endInput, "2026-06-05");
      await settle();
    });

    const submitEvent = new TestEvent("submit", { bubbles: true });
    await act(async () => {
      form.dispatchEvent(submitEvent);
      await settle();
    });

    expect(submitEvent.defaultPrevented).toBe(true);
    expect(mocks.createTripAction).not.toHaveBeenCalled();
    expect(container.textContent).toContain("ui.trip.invalidChange");

    // Incomplete range (one date cleared) is also blocked client-side.
    await act(async () => {
      setInputValue(endInput, "");
      await settle();
    });
    const incompleteSubmit = new TestEvent("submit", { bubbles: true });
    await act(async () => {
      form.dispatchEvent(incompleteSubmit);
      await settle();
    });

    expect(incompleteSubmit.defaultPrevented).toBe(true);
    expect(mocks.createTripAction).not.toHaveBeenCalled();
  });

  it("advances createEndDate when createStartDate moves past it so no stale reversed range remains", async () => {
    await renderHub([]);
    await openCreateForm();

    const startInput = findInputByName(container, "start_date");
    const endInput = findInputByName(container, "end_date");

    await act(async () => {
      setInputValue(endInput, "2026-06-05");
      setInputValue(startInput, "2026-06-12");
      await settle();
    });

    expect(endInput.value >= startInput.value).toBe(true);
  });

  it("displays an invalid trip error notice when ?error=invalid_trip is in the URL", async () => {
    Object.assign(window, { location: { search: "?error=invalid_trip" } });
    await renderHub([]);
    const alerts = findElements(container, (el) => el.getAttribute("role") === "alert");
    expect(alerts.some((el) => el.textContent.includes("ui.trip.invalidChange"))).toBe(true);
  });

  it("aborts in-flight name suggestions fetch on input change, closeCreateForm, and unmount", async () => {
    const signals: AbortSignal[] = [];
    mocks.fetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    // 1. Abort on tripName input change
    await renderHub([]);
    await openCreateForm();
    const nameInput = findInputByName(container, "name");
    await act(async () => {
      setInputValue(nameInput, "Penang street food");
      await settle();
    });
    const aiBtn = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.trip.aiNameAction"),
    );
    expect(aiBtn.disabled).toBe(false);
    const callsBeforeFirstSuggestion = signals.length;
    await act(async () => {
      aiBtn.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });
    await waitForTestCondition(() => signals.length === callsBeforeFirstSuggestion + 1, "first name suggestion request");
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    await act(async () => {
      setInputValue(nameInput, "Penang");
      await settle();
    });
    expect(signals[0].aborted).toBe(true);
    expect(container.textContent).not.toContain("ui.trip.aiNameError");

    // 2. Abort on closeCreateForm
    await act(async () => {
      setInputValue(nameInput, "Melaka heritage trip");
      await settle();
    });
    const aiBtn2 = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.trip.aiNameAction"),
    );
    expect(aiBtn2.disabled).toBe(false);
    const callsBeforeSecondSuggestion = signals.length;
    await act(async () => {
      aiBtn2.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });
    await waitForTestCondition(() => signals.length === callsBeforeSecondSuggestion + 1, "second name suggestion request");
    expect(signals).toHaveLength(2);
    expect(signals[1].aborted).toBe(false);

    const cancelBtn = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.actions.cancel"),
    );
    await act(async () => {
      cancelBtn.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });
    expect(signals[1].aborted).toBe(true);

    // 3. Abort on unmount
    await openCreateForm();
    const nameInput2 = findInputByName(container, "name");
    await act(async () => {
      setInputValue(nameInput2, "Sabah islands");
      await settle();
    });
    const aiBtn3 = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.trip.aiNameAction"),
    );
    expect(aiBtn3.disabled).toBe(false);
    const callsBeforeThirdSuggestion = signals.length;
    await act(async () => {
      aiBtn3.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });
    await waitForTestCondition(() => signals.length === callsBeforeThirdSuggestion + 1, "third name suggestion request");
    expect(signals).toHaveLength(3);
    expect(signals[2].aborted).toBe(false);

    await act(async () => {
      root.unmount();
      await settle();
    });
    expect(signals[2].aborted).toBe(true);
  });

  it("prevents concurrent double-delete and blocks delete while savingDatesTripId is active", async () => {
    const deleteDeferred = deferred<{ ok: true; value: undefined; version: string }>();
    mocks.deleteTripAction.mockReturnValue(deleteDeferred.promise);

    await renderHub([tripA, tripB]);

    const deleteButtons = () =>
      findElements(
        container,
        (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "ui.trip.delete",
      );

    // Double-click delete rapidly -> only one server delete runs
    await act(async () => {
      deleteButtons()[0].dispatchEvent(new TestEvent("click", { bubbles: true }));
      deleteButtons()[1].dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });

    expect(mocks.deleteTripAction).toHaveBeenCalledTimes(1);
    expect(deleteButtons().every((btn) => btn.disabled)).toBe(true);

    await act(async () => {
      deleteDeferred.resolve({ ok: true, value: undefined, version: "v2" });
      await settle();
    });
    // Sort is newest-first, so tripB ("Langkawi Escape") was first and removed.
    expect(container.textContent).not.toContain("Langkawi Escape");
    expect(container.textContent).toContain("Penang Food Trail");

    // Mutual exclusion with savingDatesTripId
    const dateDeferred = deferred<{ ok: true; value: Trip; version: string }>();
    mocks.updateTripDatesAction.mockReturnValue(dateDeferred.promise);

    const editDateBtn = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "ui.trip.editDates",
    );
    await act(async () => {
      editDateBtn.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });

    const dateForm = findOne(container, (el) => el.tagName === "FORM");
    const dateInputs = findElements(
      dateForm,
      (el) => el.tagName === "INPUT" && (el.type === "date" || el.getAttribute("type") === "date"),
    );
    await act(async () => {
      setInputValue(dateInputs[1], "2026-08-08");
      await settle();
    });

    await act(async () => {
      dateForm.dispatchEvent(new TestEvent("submit", { bubbles: true }));
      await settle();
    });

    // While date save is in flight, delete must be disabled and not invoke deleteTripAction
    expect(deleteButtons()[0].disabled).toBe(true);
    await act(async () => {
      deleteButtons()[0].dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });
    expect(mocks.deleteTripAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      dateDeferred.resolve({
        ok: true,
        value: { ...tripA, end_date: "2026-08-08", updated_at: "2026-07-03T00:00:00.000Z" },
        version: "v3",
      });
      await settle();
    });

    expect(deleteButtons()[0].disabled).toBe(false);
  });

  it("syncs initialTrips updates and handles restoreLegacyTripsAction rejections", async () => {
    await act(async () => {
      root.render(
        <TripHubClient initialPage={makeHubPage([tripA])} hasLegacyTrips />,
      );
      await settle();
    });

    expect(container.textContent).toContain("Penang Food Trail");
    expect(container.textContent).not.toContain("Langkawi Escape");

    // Re-rendering with updated initialTrips syncs visible trips
    await act(async () => {
      root.render(
        <TripHubClient initialPage={makeHubPage([tripA, tripB])} hasLegacyTrips />,
      );
      await settle();
    });
    expect(container.textContent).toContain("Langkawi Escape");

    // Rejecting restoreLegacyTripsAction triggers alert instead of unhandled rejection
    mocks.restoreLegacyTripsAction.mockRejectedValueOnce(new Error("network"));
    const restoreBtn = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.trip.legacyRestore"),
    );
    await act(async () => {
      restoreBtn.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await settle();
    });
    expect(mocks.alert).toHaveBeenCalledWith("strictMigration.tripPlanner.scheduleFailed");
    expect(restoreBtn.disabled).toBe(false);
  });

  it("disables CreateTripSubmitButton via useFormStatus while createTripAction is pending", async () => {
    const NativeFormData = globalThis.FormData;
    class TestFormData extends NativeFormData {
      constructor(form?: HTMLFormElement) {
        super();
        if (form && form instanceof TestElement) {
          for (const input of findElements(form, (el) => el.tagName === "INPUT")) {
            const name = input.getAttribute("name") ?? (input as unknown as { name?: string }).name;
            if (name) this.set(name, input.value);
          }
        }
      }
    }
    vi.stubGlobal("FormData", TestFormData);

    const createDeferred = deferred<void>();
    mocks.createTripAction.mockReturnValue(createDeferred.promise);

    await renderHub([]);
    await openCreateForm();

    const form = findOne(container, (el) => el.tagName === "FORM");
    (form as unknown as { reset: () => void }).reset = () => {};
    const submitBtn = findOne(
      form,
      (el) => el.tagName === "BUTTON" && (el.type === "submit" || el.getAttribute("type") === "submit"),
    );
    expect(submitBtn.disabled).toBe(false);

    await act(async () => {
      form.dispatchEvent(new TestEvent("submit", { bubbles: true }));
      await settle();
    });

    expect(mocks.createTripAction).toHaveBeenCalledTimes(1);
    expect(submitBtn.disabled).toBe(true);

    await act(async () => {
      createDeferred.resolve(undefined);
      await settle();
    });
    expect(submitBtn.disabled).toBe(false);
  });
});
