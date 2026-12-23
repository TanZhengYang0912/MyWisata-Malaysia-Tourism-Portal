import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({ readOutlets: vi.fn() }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "booking-1" }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: { id: "customer-1" } }) }));
vi.mock("@/components/shared/back-link", () => ({ BackLink: () => null }));
vi.mock("@/components/customer/booking-qr-code", () => ({ BookingQrCode: () => null }));
vi.mock("@/components/customer/refund-request-dialog", () => ({ RefundRequestDialog: () => null, pendingRefundStatus: () => null }));
vi.mock("@/backend/domains/catalogue", () => ({ getDiscoveryOutletsByIds: mocks.readOutlets }));
vi.mock("@/backend/domains/commerce", () => ({
  getBookingForUser: async () => ({ id: "booking-1", orderId: "order-1", activityId: "a-1", activityName: "Batik Class", outletId: "outlet-7", qty: 1, status: "confirmed", qrCode: "" }),
  getBookingsForOrder: async () => [],
}));

import BookingPage from "@/app/customer/bookings/[id]/page";

let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let document: TestDocument;
let container: TestElement;

async function open() {
  await act(async () => {
    root.render(<BookingPage />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});

beforeEach(() => {
  mocks.readOutlets.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { order: { total: 10 }, bookings: [], refundStatus: null } })));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

describe("booking details outlet", () => {
  it("reads only the booking's own outlet", async () => {
    mocks.readOutlets.mockResolvedValue([{ id: "outlet-7", name: "Craft House", vendorName: "Batik Co" }]);
    await open();
    expect(mocks.readOutlets.mock.calls).toEqual([[["outlet-7"]]]);
    expect(container.textContent).toContain("Craft House");
  });

  it("still shows the booking when its outlet cannot be read", async () => {
    mocks.readOutlets.mockRejectedValue(new Error("network"));
    await open();
    expect(container.textContent).toContain("Batik Class");
    expect(container.textContent).toContain("ui.labels.mylawatanOutlet");
  });
});
