import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import customer from '@/app/i18n/locales/en/customer.json';
import vendor from '@/app/i18n/locales/en/vendor.json';

// The arrival values contain ":", which i18next reads as a namespace separator. A guest arriving 6–9 PM was shown as "00–21.00".
describe('estimated arrival labels', () => {
  it.each([['customer', 'ui.property'], ['vendor', 'ui.orders']])('are found in the %s texts', async (ns, group) => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'en', ns: ['customer', 'vendor'], defaultNS: ns, resources: { en: { customer, vendor } } });
    const label = (value: string) => i18n.t(`${group}.arrivalLabels.${value}`, { nsSeparator: false });
    expect(label('15:00-18:00')).toBe('3:00 PM–6:00 PM');
    expect(label('18:00-21:00')).toBe('6:00 PM–9:00 PM');
    expect(label('after-21:00')).toBe('After 9:00 PM');
    expect(label('unknown')).not.toContain('arrivalLabels');
  });
});
