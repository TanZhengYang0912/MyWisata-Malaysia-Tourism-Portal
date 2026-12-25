import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { redemptionDetails } from '../redemption-details';

const t = ((key: string, values?: Record<string, unknown>) => `${key.split('.').pop()}${values ? JSON.stringify(values) : ''}`) as unknown as TFunction;

describe('redemptionDetails', () => {
  it.each([
    ['1 entry admitted', 'entries{"count":1}'],
    ['3 entries admitted', 'entries{"count":3}'],
    ['Quantity: 2', 'quantity{"quantity":"2"}'],
    ['Collected', 'collected'],
    ['Dine In · 1 item scanned', 'dineIn · scanned{"count":1}'],
    ['Takeaway · 2 items scanned', 'takeaway · scanned{"count":2}'],
    ['RM3.00 OFF', 'off{"value":"RM3.00"}'],
    ['10% OFF', 'off{"value":"10%"}'],
    ['Buy 2 Free 1', 'buyGet{"buy":"2","free":"1"}'],
  ])('translates %s', (stored, shown) => expect(redemptionDetails(stored, t)).toBe(shown));

  it('keeps an unknown text as stored', () => expect(redemptionDetails('Checked by hand', t)).toBe('Checked by hand'));
});
