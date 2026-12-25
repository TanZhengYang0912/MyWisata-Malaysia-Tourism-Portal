// Turns the event promotion schema's field errors (from the browser check or from the
// API's 422 body) into one translation key per form field, so the vendor sees which
// field to fix instead of a generic "Request body failed validation".

export type EventPromotionFormField = 'title' | 'details' | 'dates' | 'posterUrl';

export function eventPromotionFormErrors(
  fieldErrors: Partial<Record<string, string[] | undefined>>,
  hasBothDates: boolean,
): Partial<Record<EventPromotionFormField, string>> {
  const out: Partial<Record<EventPromotionFormField, string>> = {};
  if (fieldErrors.title?.length) out.title = 'ui.eventPromotions.validation.title';
  if (fieldErrors.details?.length) out.details = 'ui.eventPromotions.validation.details';
  if (fieldErrors.startDate?.length || fieldErrors.endDate?.length) {
    const messages = [...(fieldErrors.startDate ?? []), ...(fieldErrors.endDate ?? [])];
    out.dates = !hasBothDates ? 'ui.eventPromotions.validation.datesRequired'
      : messages.includes('start_in_past') ? 'ui.eventPromotions.validation.datesPassed'
      : messages.includes('too_many_days') ? 'ui.eventPromotions.validation.datesTooLong'
      : 'ui.eventPromotions.validation.datesOrder';
  }
  if (fieldErrors.posterUrl?.length) out.posterUrl = 'ui.eventPromotions.imageRequired';
  return out;
}
