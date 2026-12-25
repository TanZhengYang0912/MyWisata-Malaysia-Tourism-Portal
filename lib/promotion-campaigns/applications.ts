import type { PromotionCampaignPublic } from './types';

/** Today's date in Malaysia (YYYY-MM-DD), to tell which event locations have already ended. */
export function malaysiaToday(now: number) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(now);
}

/** True while vendors can still send a stall application to this event location. */
export function acceptsApplications(location: PromotionCampaignPublic['locations'][number], now: number) {
  const { intake } = location;
  return location.endsOn >= malaysiaToday(now) && Boolean(intake?.applicationsOpen)
    && (!intake?.applicationsCloseAt || Date.parse(intake.applicationsCloseAt) > now);
}
