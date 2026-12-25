import type { TFunction } from 'i18next';
import { formatDateTime } from '@/lib/i18n/format';
import type { AppLocale } from '@/lib/i18n/locale';

export type ScanApiError = { code?: string; message?: string; details?: { startsAt?: string } };

/** Known scan and check-in refusals in the staff member's language, with the booked time where it matters; anything else is `otherwise`. */
export function scanErrorText(error: ScanApiError | null | undefined, otherwise: string, t: TFunction, locale: AppLocale): string {
  if (!error?.code) return otherwise;
  const startsAt = error.details?.startsAt;
  const key = `ui.scanner.errors.${error.code}`;
  const text: string = t(key, {
    time: startsAt ? formatDateTime(startsAt, locale, { weekday: 'short', timeZone: 'Asia/Kuala_Lumpur' }) : '',
  });
  // A code without a translation comes back as the key itself.
  return text === key ? otherwise : text.trim();
}
