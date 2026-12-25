import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.stubGlobal("fetch", mocks.fetch);
vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return {
    ...actual,
    createPortal: (children: React.ReactNode) => children,
  };
});
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: Record<string, unknown>) => (
    <a href={String(href ?? "")} {...props}>{children as React.ReactNode}</a>
  ),
}));
vi.mock("@/components/providers/auth", () => ({
  useAuth: () => ({
    currentUser: { id: "user-1" },
    vendorHomeHref: "/vendor",
    refreshUser: vi.fn(),
  }),
}));
vi.mock("@/components/shared/use-viewport-clamped-popover-position", () => ({
  useViewportClampedPopoverPosition: () => ({ top: 0, left: 0 }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "en" },
  }),
}));

import { NotificationBell } from "@/components/shared/notification-bell";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function makeNotifications(count: number, prefix = "n") {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + 1}`,
    type: "vendor_booking",
    title: `Title ${prefix}-${index + 1}`,
    body: `Body ${prefix}-${index + 1}`,
    link: null,
    category: "vendor_bookings",
    readAt: null,
    createdAt: "2026-12-13T10:00:00.000Z",
  }));
}

function findButtonByAriaLabel(label: string): TestElement {
  const buttons = findElements(container, (el) => el.tagName.toLowerCase() === "button" && el.getAttribute("aria-label") === label);
  if (buttons.length === 0) throw new Error(`Button with aria-label="${label}" not found`);
  return buttons[0];
}

function findButtonByText(text: string): TestElement {
  const buttons = findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes(text));
  if (buttons.length === 0) throw new Error(`Button containing "${text}" not found`);
  return buttons[0];
}

describe("NotificationBell concurrency safety", () => {
  beforeAll(async () => {
    document = installTestDom();
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    mocks.fetch.mockReset();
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
  });

  it("shows the unread number from the first request after the page loads", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: { items: [], total: 7 } }) });
    await act(async () => {
      root?.render(<NotificationBell scope="vendor" vendorId="v1" />);
    });
    await flush();
    expect(findButtonByAriaLabel("accessibility.notifications").textContent).toContain("7");
  });

  it("ignores duplicate concurrent markRead clicks so total and unread only decrement once", async () => {
    let resolvePatch: ((value: unknown) => void) | null = null;
    let patchCalls = 0;
    const firstPage = makeNotifications(15, "u");

    mocks.fetch.mockImplementation((url: string, init?: { method?: string }) => {
      if (init?.method === "PATCH") {
        patchCalls += 1;
        return new Promise((resolve) => {
          resolvePatch = resolve;
        });
      }
      if (url.includes("countOnly=1")) {
        return Promise.resolve({ ok: true, json: async () => ({ data: { items: [], total: 16 } }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ data: { items: firstPage, total: 16 } }) });
    });

    await act(async () => {
      root?.render(<NotificationBell scope="vendor" vendorId="v1" />);
    });
    await flush();

    // Open bell and switch to Unread tab
    await act(async () => {
      findButtonByAriaLabel("accessibility.notifications").click();
    });
    await flush();
    await act(async () => {
      findButtonByText("notifications.unread").click();
    });
    await flush();

    // Click mark-as-read on the first notification twice before PATCH resolves
    const markReadButtons = findElements(container, (el) => el.tagName.toLowerCase() === "button" && el.getAttribute("aria-label") === "notifications.markAsRead");
    expect(markReadButtons.length).toBe(15);

    await act(async () => {
      markReadButtons[0].click();
      markReadButtons[0].click();
    });

    expect(patchCalls).toBe(1);

    await act(async () => {
      resolvePatch?.({ ok: true, json: async () => ({}) });
    });
    await flush();

    // 14 items visible out of total 15 -> loadMore button must still be visible (not prematurely hidden by double decrement)
    expect(findElements(container, (el) => el.getAttribute("data-notification-item") === "true")).toHaveLength(14);
    expect(findElements(container, (el) => el.tagName.toLowerCase() === "button" && (el.textContent ?? "").includes("notifications.loadMore"))).toHaveLength(1);
    expect(container.textContent).toContain("15");
  });

  it("discards a stale loadMore response that resolves after markAll completes", async () => {
    let resolveLoadMore: ((value: unknown) => void) | null = null;
    const firstPage = makeNotifications(15, "p1");
    const secondPage = makeNotifications(2, "p2");

    mocks.fetch.mockImplementation((url: string, init?: { method?: string }) => {
      if (init?.method === "POST" && url.includes("/read-all")) {
        return Promise.resolve({ ok: true, json: async () => ({}) });
      }
      if (url.includes("countOnly=1")) {
        return Promise.resolve({ ok: true, json: async () => ({ data: { items: [], total: 17 } }) });
      }
      if (url.includes("page=2")) {
        return new Promise((resolve) => {
          resolveLoadMore = resolve;
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ data: { items: firstPage, total: 17 } }) });
    });

    await act(async () => {
      root?.render(<NotificationBell scope="vendor" vendorId="v1" />);
    });
    await flush();

    await act(async () => {
      findButtonByAriaLabel("accessibility.notifications").click();
    });
    await flush();
    await act(async () => {
      findButtonByText("notifications.unread").click();
    });
    await flush();

    // Trigger loadMore (remains pending)
    await act(async () => {
      findButtonByText("notifications.loadMore").click();
    });
    await flush();

    // Trigger markAll while loadMore is still in flight
    await act(async () => {
      findButtonByText("notifications.markAllAsRead").click();
    });
    await flush();

    expect(container.textContent).toContain("notifications.noUnread");

    // Now the stale loadMore finishes — it must NOT restore items or overwrite total
    await act(async () => {
      resolveLoadMore?.({ ok: true, json: async () => ({ data: { items: secondPage, total: 17 } }) });
    });
    await flush();

    expect(findElements(container, (el) => el.getAttribute("data-notification-item") === "true")).toHaveLength(0);
    expect(container.textContent).toContain("notifications.noUnread");
  });
});
