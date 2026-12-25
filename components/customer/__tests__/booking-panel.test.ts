import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "app/customer/activity/[id]/bodies/booking-panel.tsx"), "utf8");

describe("booking panel availability calendar contract", () => {
  it("uses the custom availability-aware calendar in the shared dialog instead of a native date input", () => {
    expect(source).toContain("getBookingCalendarDays");
    expect(source).not.toContain('type="date"');
    expect(source).toContain('from "@/components/ui/dialog"');
  });

  it("communicates the date states in the calendar UI", () => {
    expect(source).toContain('t("ui.booking.available")');
    expect(source).toContain('t("ui.booking.full")');
    expect(source).toContain('t("ui.booking.unavailable")');
  });

  it("has one small arrow on the date field and no calendar icon", () => {
    expect(source).toContain("ChevronDown");
    expect(source).not.toMatch(/\bCalendarDays\b/);
  });
});
