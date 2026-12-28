import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import SlotForm from "@/components/vendor/slot-form";

// Effects do not run in a static render, so the chosen outlet is supplied directly.
vi.mock("react-hook-form", () => ({
  useForm: () => ({
    register: (name: string) => ({ name }),
    handleSubmit: () => () => undefined,
    formState: { errors: {}, isSubmitting: false },
    watch: (name: string) => (name === "outletId" ? "outlet-a" : undefined),
    getValues: () => undefined,
    setValue: () => undefined,
  }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/providers/action-feedback", () => ({
  useActionFeedback: () => ({ showFeedback: () => undefined }),
}));

function render(requiresBooking: boolean) {
  return renderToStaticMarkup(createElement(SlotForm, {
    vendorId: "vendor-a",
    outlets: [{ id: "outlet-a", name: "Outlet A" }],
    products: [{ id: "p1", name: "Item", outlet_id: "outlet-a", requires_booking: requiresBooking, status: "active" }],
  }));
}

const submitButton = (html: string) => html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? "";

describe("slot form without bookable products", () => {
  it("explains the empty list and blocks submitting", () => {
    const html = render(false);
    expect(html).toContain("slotForm.noBookableProducts");
    expect(submitButton(html)).toContain('disabled=""');
  });

  it("stays usable when the outlet has a bookable product", () => {
    const html = render(true);
    expect(html).not.toContain("slotForm.noBookableProducts");
    expect(submitButton(html)).not.toContain('disabled=""');
  });
});
