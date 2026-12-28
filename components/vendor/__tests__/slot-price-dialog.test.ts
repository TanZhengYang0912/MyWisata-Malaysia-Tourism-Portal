import { readFileSync } from "node:fs";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const form = vi.hoisted(() => ({ submit: null as null | ((data: unknown) => Promise<void>), defaults: null as unknown, saved: vi.fn(), setError: vi.fn(), element: null as null | ReactElement<{ onSubmit: (event: unknown) => void }> }));
const feedback = vi.hoisted(() => vi.fn());
vi.mock("react-hook-form", () => ({
  useForm: ({ defaultValues }: { defaultValues: unknown }) => {
    form.defaults = defaultValues;
    return {
      register: (name: string) => ({ name }),
      handleSubmit: (submit: (data: unknown) => Promise<void>) => { form.submit = submit; return form.saved; },
      setError: form.setError,
      formState: { errors: {}, isSubmitting: false },
    };
  },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: feedback }) }));
vi.mock("@/components/ui/dialog", () => {
  const Box = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  const Content = ({ children }: { children?: ReactNode }) => {
    form.element = children as typeof form.element;
    return createElement("div", null, children);
  };
  return { Dialog: Box, DialogContent: Content, DialogTitle: Box, DialogDescription: Box };
});

import SlotPriceDialog from "@/components/vendor/slot-price-dialog";
import { slotPriceFormSchema } from "@/lib/validation/vendor-schemas";

const onSaved = vi.fn();
function open(price_override: number | null) {
  return renderToStaticMarkup(createElement(SlotPriceDialog, {
    vendorId: "vendor-a", slot: { id: "slot-a", price_override }, title: "Tea tasting", time: "1 Jan", onSaved, onClose: vi.fn(),
  }));
}

describe("changing the price of one booking slot", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

  it("starts from the saved price and names the session", () => {
    expect(open(75)).toContain("Tea tasting · 1 Jan");
    expect(form.defaults).toEqual({ priceOverride: 75 });
    open(null);
    expect(form.defaults).toEqual({ priceOverride: null });
  });

  it.each([[80, "slotPrice.saved"], [null, "slotPrice.cleared"]])("sends only the price (%s) and refreshes the list", async (priceOverride, message) => {
    const request = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", request);
    open(75);
    await form.submit!({ priceOverride });
    expect(request).toHaveBeenCalledWith("/api/vendors/vendor-a/slots/slot-a", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ priceOverride }) }));
    expect(feedback).toHaveBeenCalledWith("success", message);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it.each([[true, 0], [false, 1]])("treats a half-typed number as an error, not as an empty price (%s)", (badInput, saves) => {
    open(75);
    const preventDefault = vi.fn();
    form.element!.props.onSubmit({ preventDefault, currentTarget: { elements: { namedItem: () => ({ validity: { badInput } }) } } });
    expect(form.saved).toHaveBeenCalledTimes(saves);
    expect(form.setError).toHaveBeenCalledTimes(1 - saves);
    expect(preventDefault).toHaveBeenCalledTimes(1 - saves);
  });

  it("keeps the dialog open when the server refuses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    open(75);
    await form.submit!({ priceOverride: 80 });
    expect(onSaved).not.toHaveBeenCalled();
    expect(feedback).not.toHaveBeenCalled();
  });

  it("accepts an empty price and refuses negative, too large or half-cent prices", () => {
    expect(slotPriceFormSchema.safeParse({ priceOverride: null }).success).toBe(true);
    for (const priceOverride of [-1, 100_001, 1.005]) expect(slotPriceFormSchema.safeParse({ priceOverride }).success).toBe(false);
  });

  it("shows the price on both the phone card and the table row", () => {
    const page = readFileSync("app/vendor/bookings/page.tsx", "utf8");
    expect(page.match(/<SlotPrice slot=/g)).toHaveLength(2);
  });
});
