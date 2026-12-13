import { describe, expect, it } from "vitest";
import { formatNotificationTime, humanizeNotificationText } from "../format";

const translate = (key: string, options?: { count?: number; defaultValue?: string }) => {
  if (key === "ui.place.localNotes.justNow") return "Just now";
  if (key === "ui.place.localNotes.minutesAgo") return `${options?.count}m ago`;
  if (key === "ui.place.localNotes.hoursAgo") return `${options?.count}h ago`;
  if (key === "ui.place.localNotes.daysAgo") return `${options?.count}d ago`;
  return options?.defaultValue ?? key;
};

describe("notification formatting helpers", () => {
  it("replaces raw 36-char UUIDs in notification copy with concise uppercase short codes", () => {
    expect(
      humanizeNotificationText("Order 82ae26c2-dad6-4ce5-a3f0-904368db41f6 has been paid and is ready for fulfilment."),
    ).toBe("Order #82AE26C2 has been paid and is ready for fulfilment.");
  });

  it("preserves clean text without UUIDs unchanged", () => {
    expect(humanizeNotificationText("A demo customer order is available for Chaiwalla & Co.")).toBe(
      "A demo customer order is available for Chaiwalla & Co.",
    );
  });

  it("formats recent timestamps into compact relative labels and older ones into short dates", () => {
    const now = Date.parse("2026-09-10T12:00:00.000Z");
    expect(formatNotificationTime("2026-09-10T11:59:30.000Z", "en", translate, now)).toBe("Just now");
    expect(formatNotificationTime("2026-09-10T11:45:00.000Z", "en", translate, now)).toBe("15m ago");
    expect(formatNotificationTime("2026-09-10T09:00:00.000Z", "en", translate, now)).toBe("3h ago");
    expect(formatNotificationTime("2026-09-08T12:00:00.000Z", "en", translate, now)).toBe("2d ago");
    expect(formatNotificationTime("2026-08-20T11:19:00.000Z", "en", translate, now)).toContain("Aug");
    expect(formatNotificationTime("2025-08-20T11:19:00.000Z", "en", translate, now)).toContain("2025");
  });
});
