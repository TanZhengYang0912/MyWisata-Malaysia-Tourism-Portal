"use client";

import { CalendarDays } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CardFrame, CardStatus } from "@/components/customer/card-frame";
import { LocalizedContent } from "@/components/customer/localized-content";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { countLocationStalls, formatEventDateRange, formatEventHours, getEventSessionOn } from "@/lib/promotion-campaigns/locations";
import type { ReactNode } from "react";
import type { PromotionCampaignPublic, PromotionCampaignPublicLocation } from "@/lib/promotion-campaigns/types";

/**
 * One location of an event (place layout: photo left from md up): its dates, name, stall count, and Live now or Coming soon.
 * showHours adds the opening hours and turns Live now into Open now / Closed now. `meta` adds a line above the title
 * (e.g. the distance). `now` is null until the page has mounted, so the server and client markup agree; the dates alone
 * need no clock.
 */
export function EventCard({ campaign, location, now, meta, showHours = false }: { campaign: PromotionCampaignPublic; location: PromotionCampaignPublicLocation; now: Date | null; meta?: ReactNode; showHours?: boolean }) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const today = getMalaysiaDateInputValue(now ?? undefined);
  const openNow = now ? getEventSessionOn([location], today, now)?.openNow : undefined;
  const status = today < location.startsOn ? { key: "ui.promotionCampaigns.upcoming" }
    : today > location.endsOn ? null
      : !showHours ? { tone: "open" as const, key: "ui.promotionCampaigns.live" }
        : openNow === undefined ? null
          : openNow ? { tone: "open" as const, key: "ui.operatingHours.openNow" } : { tone: "closed" as const, key: "ui.operatingHours.closedNow" };

  return (
    <LocalizedContent entityType="promotion_campaign" entityId={campaign.id} field="title" sourceText={campaign.title}>
      {({ text, control }) => (
        <CardFrame
          layout="place"
          href={`/customer/events/${encodeURIComponent(campaign.slug)}?stop=${encodeURIComponent(location.id)}`}
          imageUrl={campaign.posterUrl}
          imageAlt={campaign.title}
          fallback={
            <div role="img" aria-label={campaign.title} className="flex h-full w-full items-center justify-center bg-secondary text-muted-foreground/50">
              <CalendarDays size={72} strokeWidth={1} aria-hidden="true" />
            </div>
          }
          meta={meta}
          title={text}
          titleControl={control}
          line={<b className="font-bold tabular-nums text-primary">{formatEventDateRange(location.startsOn, location.endsOn, locale)}</b>}
          description={<>
            {/* The hours keep their own line, so the closing time is never cut off. */}
            {showHours && <span className="block tabular-nums">{formatEventHours(location.opensAt, location.closesAt, locale)}</span>}
            <span className="line-clamp-2">{location.name}</span>
          </>}
          footer={<>
            <span className="text-[13px] text-muted-foreground">{t("ui.promotionCampaigns.stallCount", { count: countLocationStalls(campaign, location.id) })}</span>
            {status && <CardStatus tone={status.tone}>{t(status.key)}</CardStatus>}
          </>}
        />
      )}
    </LocalizedContent>
  );
}
