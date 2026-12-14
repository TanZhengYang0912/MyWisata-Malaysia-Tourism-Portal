import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Files that used pill-shaped Buttons before the button system (vendor portal excluded).
// Text buttons use the 8px shape (plan D12); only icon variants are round.
const FILES = [
  "app/admin/sponsored-placements/page.tsx",
  "app/admin/support/page.tsx",
  "app/admin/ai-assistant/page.tsx",
  "app/login/page.tsx",
  "app/customer/calendar/page.tsx",
  "app/customer/bookings/[id]/page.tsx",
  "app/customer/activity/[id]/activity-detail-client.tsx",
  "app/customer/checkout/page.tsx",
  "app/customer/recommendations/page.tsx",
  "app/customer/support/[id]/page.tsx",
  "app/customer/trip/[tripId]/trip-weather-map-overlay.tsx",
  "app/customer/vouchers/voucher-hub-client.tsx",
  "app/customer/cart/page.tsx",
  "app/customer/affiliate/page.tsx",
  "app/customer/orders/page.tsx",
  "app/customer/orders/[id]/page.tsx",
  "app/customer/events/promotion-campaigns-client.tsx",
  "app/customer/events/[slug]/promotion-campaign-detail-client.tsx",
  "components/ui/centered-detail-modal.tsx",
  "components/shared/share-button.tsx",
  "components/shared/affiliate-qr-code.tsx",
  "components/shared/chatbot-widget.tsx",
  "components/shared/affiliate-insight-card.tsx",
  "components/customer/affiliate-copilot-card.tsx",
  "components/customer/event-reserve-dialog.tsx",
  "components/customer/recommendation-earnings-panel.tsx",
  "components/customer/affiliate-earnings-history.tsx",
  "components/customer/place-community-section.tsx",
  "components/customer/promotion-campaign-spotlight.tsx",
  "components/customer/refund-request-dialog.tsx",
];

function buttonTags(source: string): string[] {
  const tags: string[] = [];
  let index = source.indexOf("<Button");
  while (index !== -1) {
    let depth = 0;
    let quote: string | null = null;
    let end = index;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'" || char === "`") quote = char;
      else if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (char === ">" && depth === 0 && source[end - 1] !== "=") break;
    }
    tags.push(source.slice(index, end + 1));
    index = source.indexOf("<Button", end);
  }
  return tags;
}

describe("pill-shaped buttons", () => {
  it("are round only when they use an icon variant", () => {
    const offenders = FILES.flatMap((file) =>
      buttonTags(readFileSync(join(process.cwd(), file), "utf8"))
        // A breakpoint-only round shape (max-sm:rounded-full) is the icon-only phone form of a text button (B6).
        .filter((tag) => /(?<![\w:-])rounded-full\b/.test(tag) && !/variant="icon(OnDark|Danger)?"/.test(tag))
        .map((tag) => `${file}: ${tag.slice(0, 80)}`),
    );
    expect(offenders).toEqual([]);
  });
});
