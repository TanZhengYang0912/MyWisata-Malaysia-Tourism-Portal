import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { StatusBadge as SharedBadge } from "@/components/shared/status-badge";
import { StatusBadge as VendorBadge } from "@/components/ui/badge";

const shape = (markup: string) => markup.match(/<svg[\s\S]*<\/svg>/)?.[0].replace(/class="[^"]*"/g, "");

describe.each([["shared", SharedBadge], ["vendor", VendorBadge]])("%s status badge", (_name, Badge) => {
  it("gives the four review states different shapes, plus their text", () => {
    const shapes = ["approved", "pending_review", "changes_requested", "rejected"].map((status) => {
      const markup = renderToStaticMarkup(<Badge status={status} label={`text ${status}`} />);
      expect(markup).toContain(`text ${status}`);
      expect(markup).toContain('aria-hidden="true"');
      return shape(markup);
    });
    expect(shapes.every(Boolean)).toBe(true);
    expect(new Set(shapes).size).toBe(4);
  });

  // The values the database allows for bookings, orders, refunds, withdrawals and event promotions.
  it.each(["confirmed", "in_use", "checked_in", "no_show", "cancelled", "draft", "pending_payment", "paid", "completed", "refunded", "chargeback", "fraud",
    "pending", "approved", "rejected", "processed", "pending_second_approval", "processing", "hold", "overdue", "failed", "changes_requested", "paused"])("gives %s an icon", (status) => {
    expect(shape(renderToStaticMarkup(<Badge status={status} />))).toBeDefined();
  });

  it("adds no icon to a label that is not a known status", () => {
    expect(shape(renderToStaticMarkup(<Badge status="Listing" />))).toBeUndefined();
  });
});
