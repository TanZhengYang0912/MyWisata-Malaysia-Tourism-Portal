import type { TFunction } from 'i18next';

/**
 * The scan history is built in the database with short English details ("1 entry admitted", "Buy 2 Free 1").
 * Known shapes are shown in the reader's language; anything else stays as stored. CSV and search keep the stored text.
 */
export function redemptionDetails(details: string, t: TFunction): string {
  const entries = /^(\d+) (?:entry|entries) admitted$/.exec(details);
  if (entries) return t('ui.redemptions.details.entries', { count: Number(entries[1]) });
  const quantity = /^Quantity: (\d+)$/.exec(details);
  if (quantity) return t('ui.redemptions.details.quantity', { quantity: quantity[1] });
  if (details === 'Collected') return t('ui.redemptions.details.collected');
  const food = /^(Dine In|Takeaway|Food) · (\d+) items? scanned$/.exec(details);
  if (food) {
    const mode = food[1] === 'Dine In' ? 'dineIn' : food[1] === 'Takeaway' ? 'takeaway' : 'food';
    return `${t(`ui.redemptions.details.${mode}`)} · ${t('ui.redemptions.details.scanned', { count: Number(food[2]) })}`;
  }
  const off = /^(RM[\d.]+|[\d.]+%) OFF$/.exec(details);
  if (off) return t('ui.redemptions.details.off', { value: off[1] });
  const bundle = /^Buy (\d+) Free (\d+)$/.exec(details);
  if (bundle) return t('ui.redemptions.details.buyGet', { buy: bundle[1], free: bundle[2] });
  return details;
}
