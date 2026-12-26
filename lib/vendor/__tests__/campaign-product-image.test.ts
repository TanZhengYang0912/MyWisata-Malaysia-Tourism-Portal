import { describe, expect, it } from 'vitest';
import { getMyCampaignRegistrations } from '../campaign-registrations';

function chain(data: unknown[]) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'order']) builder[method] = () => builder;
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
  return builder;
}

describe('event stall product images', () => {
  it('turns a catalogue cover path into the storage URL, so the picture is not a 404 on the live site', async () => {
    const tables: Record<string, unknown[]> = {
      promotion_campaign_vendors: [{ id: 'reg-1' }],
      promotion_campaign_vendor_products: [{ id: 'row-1', registration_id: 'reg-1', products: { name: 'Cake', base_price: 16, cover_url: '/assets/customer/products/cake.jpg' } }],
      promotion_campaign_pickup_slots: [],
    };
    const [registration] = await getMyCampaignRegistrations({ from: (table: string) => chain(tables[table]) } as never, 'vendor-1');
    expect(registration.products[0].imageUrl).toMatch(/\/storage\/v1\/object\/public\/product-images\/products\/cake\.jpg$/);
  });
});
