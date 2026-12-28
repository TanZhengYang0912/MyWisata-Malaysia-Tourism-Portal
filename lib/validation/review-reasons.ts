import { z } from 'zod';

/** Why staff rejected a submission or sent it back. The database checks the same list. */
export const REVIEW_REASON_CATEGORIES = [
  'incomplete_information',
  'inaccurate_information',
  'inappropriate_content',
  'duplicate_listing',
  'image_problem',
  'other',
] as const;
export type ReviewReasonCategory = (typeof REVIEW_REASON_CATEGORIES)[number];
export const reviewReasonCategorySchema = z.enum(REVIEW_REASON_CATEGORIES);

export const REVIEW_NOTE_MIN_LENGTH = 10;

const REVIEW_TARGET_DAYS = 2;

/** How long a submission has waited, in the largest whole unit, and whether it passed the two-day target. */
export function reviewWait(since: string, now: number): { value: number; unit: 'day' | 'hour' | 'minute'; overdue: boolean } {
  const waited = Math.max(0, now - Date.parse(since));
  const minutes = Math.floor(waited / 60_000);
  const overdue = waited > REVIEW_TARGET_DAYS * 86_400_000;
  if (minutes >= 1440) return { value: Math.floor(minutes / 1440), unit: 'day', overdue };
  if (minutes >= 60) return { value: Math.floor(minutes / 60), unit: 'hour', overdue };
  return { value: minutes, unit: 'minute', overdue };
}
