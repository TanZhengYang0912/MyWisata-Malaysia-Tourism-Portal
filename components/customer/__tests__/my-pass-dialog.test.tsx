import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findElements,
  findOne,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
} from "@/components/shared/__tests__/render-test-dom";

const qrToDataURLMock = vi.hoisted(() => vi.fn(async () => "data:image/png;base64,MOCK_QR"));

vi.mock("qrcode", () => ({
  default: { toDataURL: qrToDataURLMock },
}));
const stableT = (key: string, params?: Record<string, unknown>) =>
  params && "count" in params
    ? `${key}:${String(params.count)}`
    : params && "seconds" in params
      ? `${key}:${String(params.seconds)}`
      : key;

vi.mock("next/image", () => ({
  default: ({ alt, src }: { alt?: string; src?: string }) => (
    <span data-mock-image="true" data-alt={alt ?? ""} data-src={src ?? ""} />
  ),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: stableT }),
}));
vi.mock("@/components/ui/centered-detail-modal", () => ({
  default: ({
    eyebrow,
    title,
    subtitle,
    children,
  }: {
    eyebrow?: string;
    title: string;
    subtitle?: string;
    children: React.ReactNode;
  }) => (
    <div role="dialog">
      {eyebrow && <p>{eyebrow}</p>}
      <h2>{title}</h2>
      {subtitle && <p>{subtitle}</p>}
      {children}
    </div>
  ),
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePassPayload(overrides: Partial<{
  expiresAt: string;
  items: Array<{
    key: string;
    kind: "ticket";
    title: string;
    vendorName: string;
    subtitle: string | null;
    badgeText: string | null;
  }>;
}> = {}) {
  const items = overrides.items ?? [
    {
      key: "ticket:booking-1",
      kind: "ticket" as const,
      title: "Menara Alor Setar Ticket",
      vendorName: "Menara Alor Setar",
      subtitle: "Main Gate",
      badgeText: "1 entry left",
    },
  ];
  return {
    passToken: "v1.pass.mockpayload.mocksignature",
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 85_000).toISOString(),
    ttlSeconds: 90,
    customerName: "Chun Jie",
    summary: {
      total: items.length,
      tickets: items.length,
      foodOrders: 0,
      retailPickups: 0,
      eventPickups: 0,
      vouchers: 0,
    },
    items,
  };
}

describe("MyPassDialog", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.unstubAllGlobals();
  });

  const renderDialog = async () => {
    const { MyPassDialog } = await import("@/components/customer/my-pass-dialog");
    await act(async () => {
      root.render(<MyPassDialog open={true} onOpenChange={vi.fn()} qrUnderMaintenance={false} />);
    });
  };

  const bodyText = () => document.body.textContent ?? "";

  it("hides MyPassTrigger while My Pass is under maintenance by default, and renders it when maintenance is off", async () => {
    const { MyPassTrigger } = await import("@/components/customer/my-pass-dialog");
    await act(async () => {
      root.render(<MyPassTrigger />);
    });
    expect(findElements(document.body, (el) => el.tagName === "BUTTON")).toHaveLength(0);

    await act(async () => {
      root.render(<MyPassTrigger underMaintenance={false} />);
    });
    expect(findElements(document.body, (el) => el.tagName === "BUTTON")).toHaveLength(1);
    expect(bodyText()).toContain("ui.myPass.openButton");
  });

  it("shows a maintenance notice instead of the QR by default, but keeps the ready items", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: makePassPayload(), error: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const { MyPassDialog } = await import("@/components/customer/my-pass-dialog");
    await act(async () => {
      root.render(<MyPassDialog open={true} onOpenChange={vi.fn()} />);
    });

    expect(bodyText()).toContain("ui.myPass.maintenanceTitle");
    expect(findElements(document.body, (el) => el.getAttribute("data-mock-image") === "true")).toHaveLength(0);
    expect(bodyText()).not.toContain("ui.myPass.expiresIn:");
    expect(bodyText()).not.toContain("ui.myPass.copyCode");
    expect(bodyText()).toContain("Menara Alor Setar Ticket");
  });

  it("shows honest loading UI without expired countdown or fake zero count before the first response arrives", async () => {
    const pending = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(pending.promise);

    await renderDialog();

    expect(bodyText()).toContain("ui.myPass.generating");
    expect(bodyText()).toContain("ui.myPass.readyItemsHeadingPending");
    expect(bodyText()).toContain("ui.myPass.loadingItems");
    expect(bodyText()).not.toContain("ui.myPass.expired");
    expect(bodyText()).not.toContain("ui.myPass.emptyState");
    expect(bodyText()).not.toContain("ui.myPass.readyItemsHeading:0");
  });

  it("shows unavailable error state instead of spinner, refreshing status, zero count, or empty state on 503 failure, and recovers on retry", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: null,
          error: { code: "PASS_CONFIG_UNAVAILABLE", message: "Unable to load your pass right now" },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      ),
    );

    await renderDialog();

    const alert = findOne(document.body, (el) => el.getAttribute("role") === "alert");
    expect(alert.textContent).toContain("ui.myPass.loadFailed");
    expect(bodyText()).toContain("ui.myPass.qrUnavailable");
    expect(bodyText()).toContain("ui.myPass.readyItemsHeadingPending");
    expect(bodyText()).toContain("ui.myPass.itemsLoadFailed");

    // Must not display contradictory loading/refreshing/empty copy when failed
    expect(bodyText()).not.toContain("ui.myPass.generating");
    expect(bodyText()).not.toContain("ui.myPass.expired");
    expect(bodyText()).not.toContain("ui.myPass.emptyState");
    expect(bodyText()).not.toContain("ui.myPass.readyItemsHeading:0");

    // Retry succeeds and populates QR + active ticket
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: makePassPayload(), error: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const retryButton = findOne(
      document.body,
      (el) => el.tagName === "BUTTON" && (el.textContent ?? "").includes("ui.myPass.retry"),
    );
    await act(async () => {
      retryButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(findElements(document.body, (el) => el.getAttribute("role") === "alert")).toHaveLength(0);
    expect(findElements(document.body, (el) => el.getAttribute("data-mock-image") === "true")).toHaveLength(1);
    expect(bodyText()).toContain("ui.myPass.expiresIn:");
    expect(bodyText()).toContain("ui.myPass.readyItemsHeading:1");
    expect(bodyText()).toContain("Menara Alor Setar Ticket");
    expect(bodyText()).not.toContain("ui.myPass.itemsLoadFailed");
  });

  it("hides QR, countdown, and copy button when the server confirms zero active items, and shows QR after refresh loads an item", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: makePassPayload({ items: [] }), error: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await renderDialog();

    expect(qrToDataURLMock).not.toHaveBeenCalled();
    expect(findElements(document.body, (el) => el.getAttribute("data-mock-image") === "true")).toHaveLength(0);
    expect(bodyText()).toContain("ui.myPass.emptyTitle");
    expect(bodyText()).toContain("ui.myPass.emptyState");
    expect(bodyText()).toContain("ui.actions.continueExploring");
    expect(bodyText()).toContain("ui.myPass.viewAllOrders");
    expect(bodyText()).not.toContain("ui.myPass.expiresIn:");
    expect(bodyText()).not.toContain("ui.myPass.copyCode");
    expect(bodyText()).not.toContain("ui.myPass.itemsLoadFailed");

    // Clicking Refresh when a new active pass is available switches to the QR view
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: makePassPayload(), error: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const refreshButton = findOne(
      document.body,
      (el) => el.tagName === "BUTTON" && (el.textContent ?? "").includes("ui.myPass.refresh"),
    );
    await act(async () => {
      refreshButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(qrToDataURLMock).toHaveBeenCalledTimes(1);
    expect(findElements(document.body, (el) => el.getAttribute("data-mock-image") === "true")).toHaveLength(1);
    expect(bodyText()).toContain("ui.myPass.readyItemsHeading:1");
    expect(bodyText()).toContain("Menara Alor Setar Ticket");
  });

  it("shows unavailable state instead of refreshing status when an already-loaded pass expires and refresh fails", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: makePassPayload({ expiresAt: new Date(Date.now() - 5_000).toISOString() }),
          error: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    await renderDialog();
    expect(bodyText()).toContain("ui.myPass.expired");

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: null,
          error: { code: "DB_ERROR", message: "Unable to load your pass right now" },
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      ),
    );

    const refreshButtons = findElements(
      document.body,
      (el) => el.tagName === "BUTTON" && (el.textContent ?? "").includes("ui.myPass.refresh"),
    );
    await act(async () => {
      refreshButtons[0].dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(findElements(document.body, (el) => el.getAttribute("role") === "alert")).toHaveLength(1);
    expect(bodyText()).toContain("ui.myPass.qrUnavailable");
    expect(bodyText()).not.toContain("ui.myPass.expired");

    fetchMock.mockReturnValueOnce(new Promise<Response>(() => {}));
    await act(async () => {
      refreshButtons[0].dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    expect(bodyText()).toContain("ui.myPass.qrUnavailable");
    expect(bodyText()).not.toContain("ui.myPass.expired");
  });
});
