import { describe, expect, it, vi } from 'vitest';
import {
  enqueuePublicEntityTranslations,
  enqueuePublicProductTranslations,
  loadPublicContentSources,
  readCachedPublicTranslationsFromSources,
  resolvePublicContentTranslations,
} from '../server';
import type { PublicTranslationRequestItem } from '../contract';
import { sourceHash } from '@/lib/recommendations/content-localization';

function queryResult(data: unknown) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'in', 'eq', 'gte']) builder[method] = vi.fn(() => builder);
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
  return builder;
}

describe('loadPublicContentSources', () => {
  it('reads only public review copy and requires its product and vendor to remain approved', async () => {
    const reviewQuery = queryResult([{
      id: 'review-1', title: 'Lovely visit', body: 'Would return', product_id: 'product-1', vendor_id: 'vendor-1', is_visible: true,
    }]);
    const productQuery = queryResult([{ id: 'product-1', vendor_id: 'vendor-1', outlet_id: 'outlet-1', outlet_offers: [] }]);
    const vendorQuery = queryResult([{ id: 'vendor-1' }]);
    const outletQuery = queryResult([{ id: 'outlet-1' }]);
    const from = vi.fn((table: string) => table === 'reviews' ? reviewQuery : table === 'products' ? productQuery : table === 'vendors' ? vendorQuery : outletQuery);
    const db = { from } as never;
    const items: PublicTranslationRequestItem[] = [{ entityType: 'review', entityId: 'review-1', fields: ['title', 'body'] }];

    const sources = await loadPublicContentSources(db, items);

    expect(sources.get('review:review-1:title')?.sourceText).toBe('Lovely visit');
    expect(sources.get('review:review-1:body')?.sourceText).toBe('Would return');
    expect(reviewQuery.select).toHaveBeenCalledWith('id,title,body,product_id,vendor_id,is_visible');
    expect(reviewQuery.eq).toHaveBeenCalledWith('is_visible', true);
    expect(productQuery.eq).toHaveBeenCalledWith('review_status', 'approved');
    expect(vendorQuery.eq).toHaveBeenCalledWith('status', 'approved');
    expect(outletQuery.eq).toHaveBeenCalledWith('review_status', 'approved');
  });

  it('uses the public campaign projection rather than querying restricted campaign tables', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ id: 'campaign-1', title: 'Public event', summary: 'Short copy', description: 'Details' }], error: null });
    const from = vi.fn();
    const db = { from, rpc } as never;
    const items: PublicTranslationRequestItem[] = [{ entityType: 'promotion_campaign', entityId: 'campaign-1', fields: ['title', 'summary', 'description'] }];

    const sources = await loadPublicContentSources(db, items);

    expect(rpc).toHaveBeenCalledWith('get_public_promotion_campaigns', { p_slug: null });
    expect(from).not.toHaveBeenCalled();
    expect(sources.get('promotion_campaign:campaign-1:description')?.sourceText).toBe('Details');
  });

  it('filters catalog source records by active public status before making them available', async () => {
    const productQuery = queryResult([{ id: 'product-1', name: 'Public item', description: 'Public description', outlet_id: 'outlet-1', outlet_offers: [] }]);
    const outletQuery = queryResult([{ id: 'outlet-1' }]);
    const from = vi.fn((table: string) => table === 'products' ? productQuery : outletQuery);
    const db = { from } as never;
    const items: PublicTranslationRequestItem[] = [{ entityType: 'product', entityId: 'product-1', fields: ['name', 'description'] }];

    const sources = await loadPublicContentSources(db, items);

    expect(productQuery.eq).toHaveBeenCalledWith('status', 'active');
    expect(productQuery.eq).toHaveBeenCalledWith('review_status', 'approved');
    expect(outletQuery.eq).toHaveBeenCalledWith('status', 'active');
    expect(sources.size).toBe(2);
  });

  it('does not expose an approved product with no currently public outlet', async () => {
    const productQuery = queryResult([{ id: 'product-1', name: 'Hidden item', description: 'Private description', outlet_id: 'outlet-1', outlet_offers: [] }]);
    const outletQuery = queryResult([]);
    const db = { from: vi.fn((table: string) => table === 'products' ? productQuery : outletQuery) } as never;
    const items: PublicTranslationRequestItem[] = [{ entityType: 'product', entityId: 'product-1', fields: ['name', 'description'] }];

    const sources = await loadPublicContentSources(db, items);

    expect(sources.size).toBe(0);
  });

  it('requires an active parent place before exposing informational activity copy', async () => {
    const query = queryResult([{ id: 'activity-1', title: 'Walk', description: 'Scenic trail', places: { status: 'active' } }]);
    const db = { from: vi.fn(() => query) } as never;
    const items: PublicTranslationRequestItem[] = [{ entityType: 'place_informational_activity', entityId: 'activity-1', fields: ['title', 'description'] }];

    const sources = await loadPublicContentSources(db, items);

    expect(query.eq).toHaveBeenCalledWith('places.status', 'active');
    expect(sources.size).toBe(2);
  });

  it('loads only paid, in-date event-promotion copy and never selects payment fields', async () => {
    const query = queryResult([{ id: 'event-1', title: 'Food festival', details: 'Local food stalls' }]);
    const from = vi.fn(() => query);
    const db = { from } as never;
    const items: PublicTranslationRequestItem[] = [{ entityType: 'vendor_event_promotion', entityId: 'event-1', fields: ['title', 'details'] }];

    const sources = await loadPublicContentSources(db, items);

    expect(from).toHaveBeenCalledWith('vendor_event_promotions');
    expect(query.select).toHaveBeenCalledWith('id,title,details');
    expect(query.eq).toHaveBeenCalledWith('status', 'paid');
    expect(query.gte).toHaveBeenCalledWith('ends_on', expect.any(String));
    expect(sources.get('vendor_event_promotion:event-1:title')?.sourceText).toBe('Food festival');
    expect(sources.get('vendor_event_promotion:event-1:details')?.sourceText).toBe('Local food stalls');
  });

  it('loads approved vendor copy and active outlets whose parent vendor is approved', async () => {
    const vendorQuery = queryResult([{ id: 'vendor-1', name: 'Ghee Hiang', description: 'Tau sar pneah since 1856.' }]);
    const outletQuery = queryResult([
      { id: 'outlet-1', name: 'Ghee Hiang — Lebuh Pantai', vendor_id: 'vendor-1' },
      { id: 'outlet-hidden', name: 'Hidden Outlet', vendor_id: 'vendor-unapproved' },
    ]);
    const from = vi.fn((table: string) => table === 'vendors' ? vendorQuery : outletQuery);
    const db = { from } as never;
    const items: PublicTranslationRequestItem[] = [
      { entityType: 'vendor', entityId: 'vendor-1', fields: ['name', 'description'] },
      { entityType: 'outlet', entityId: 'outlet-1', fields: ['name'] },
      { entityType: 'outlet', entityId: 'outlet-hidden', fields: ['name'] },
    ];

    const sources = await loadPublicContentSources(db, items);

    expect(vendorQuery.eq).toHaveBeenCalledWith('status', 'approved');
    expect(outletQuery.eq).toHaveBeenCalledWith('status', 'active');
    expect(outletQuery.eq).toHaveBeenCalledWith('review_status', 'approved');
    expect(sources.get('vendor:vendor-1:name')?.sourceText).toBe('Ghee Hiang');
    expect(sources.get('vendor:vendor-1:description')?.sourceText).toBe('Tau sar pneah since 1856.');
    expect(sources.get('outlet:outlet-1:name')?.sourceText).toBe('Ghee Hiang — Lebuh Pantai');
    expect(sources.has('outlet:outlet-hidden:name')).toBe(false);
  });
});

describe('resolvePublicContentTranslations', () => {
  it('queues mixed-language product copy for translation instead of treating it as Chinese', async () => {
    const sourceText = '槟城岛 Admission excludes meals and hotel transfers.';
    const productQuery = queryResult([{ id: 'product-mixed', name: sourceText, description: null, outlet_id: 'outlet-1', outlet_offers: [] }]);
    const outletQuery = queryResult([{ id: 'outlet-1' }]);
    const cacheQuery = queryResult([]);
    const jobsQuery = queryResult([{ entity_type: 'product', entity_key: 'product-mixed', field: 'name', source_hash: sourceHash(sourceText), status: 'queued' }]);
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const db = {
      rpc,
      from: vi.fn((table: string) => table === 'products' ? productQuery : table === 'outlets' ? outletQuery : table === 'public_content_translations' ? cacheQuery : jobsQuery),
    } as never;

    const result = await resolvePublicContentTranslations(db, 'zh-CN', [
      { entityType: 'product', entityId: 'product-mixed', fields: ['name'] },
    ]);

    expect(rpc).toHaveBeenCalledWith('enqueue_content_translation_jobs', expect.objectContaining({
      p_jobs: [expect.objectContaining({ entity_type: 'product', entity_key: 'product-mixed', field: 'name', locale: 'zh-CN' })],
    }));
    expect(result[0]).toEqual(expect.objectContaining({ status: 'pending', translatedText: null }));
  });

  it('reports terminal queue failures as unavailable instead of pending', async () => {
    const productQuery = queryResult([{ id: 'product-1', name: 'Local family activity outside.', description: 'A family holiday outside.', outlet_id: 'outlet-1', outlet_offers: [] }]);
    const outletQuery = queryResult([{ id: 'outlet-1' }]);
    const cacheQuery = queryResult([]);
    const jobQuery = queryResult([{ entity_type: 'product', entity_key: 'product-1', field: 'description', source_hash: sourceHash('A family holiday outside.'), status: 'failed' }]);
    const rpc = vi.fn().mockResolvedValue({ data: 0, error: null });
    const db = {
      rpc,
      from: vi.fn((table: string) => table === 'products' ? productQuery : table === 'outlets' ? outletQuery : table === 'public_content_translations' ? cacheQuery : jobQuery),
    } as never;

    const translations = await resolvePublicContentTranslations(db, 'zh-CN', [
      { entityType: 'product', entityId: 'product-1', fields: ['description'] },
    ]);

    expect(translations).toEqual([expect.objectContaining({ status: 'unavailable', pending: false, translatedText: null })]);
    expect(rpc).toHaveBeenCalledWith('enqueue_content_translation_jobs', expect.objectContaining({ p_jobs: expect.any(Array) }));
  });

  it('returns no content for an inaccessible product without enqueuing its copy', async () => {
    const productQuery = queryResult([{ id: 'product-1', name: 'Hidden product', description: 'Private details', outlet_id: 'outlet-1', outlet_offers: [] }]);
    const outletQuery = queryResult([]);
    const rpc = vi.fn();
    const db = { rpc, from: vi.fn((table: string) => table === 'products' ? productQuery : outletQuery) } as never;

    const translations = await resolvePublicContentTranslations(db, 'zh-CN', [
      { entityType: 'product', entityId: 'product-1', fields: ['description'] },
    ]);

    expect(translations).toEqual([expect.objectContaining({ status: 'no_content', translatedText: null, pending: false })]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('pre-enqueues zh-CN and ms translations for an English product while skipping matching en source', async () => {
    const productQuery = queryResult([{ id: 'product-1', name: 'Heritage Walking Tour', description: 'Explore historic streets with a local guide.', outlet_id: 'outlet-1', outlet_offers: [] }]);
    const outletQuery = queryResult([{ id: 'outlet-1' }]);
    const cacheQuery = queryResult([]);
    const rpc = vi.fn().mockResolvedValue({ data: 4, error: null });
    const db = {
      rpc,
      from: vi.fn((table: string) => table === 'products' ? productQuery : table === 'outlets' ? outletQuery : cacheQuery),
    } as never;

    const queued = await enqueuePublicProductTranslations(db, 'product-1');

    expect(queued).toBe(true);
    expect(rpc).toHaveBeenCalledWith('enqueue_content_translation_jobs', expect.objectContaining({
      p_jobs: [
        expect.objectContaining({ entity_type: 'product', entity_key: 'product-1', field: 'name', locale: 'en' }),
        expect.objectContaining({ entity_type: 'product', entity_key: 'product-1', field: 'name', locale: 'zh-CN' }),
        expect.objectContaining({ entity_type: 'product', entity_key: 'product-1', field: 'name', locale: 'ms' }),
        expect.objectContaining({ entity_type: 'product', entity_key: 'product-1', field: 'description', locale: 'zh-CN' }),
        expect.objectContaining({ entity_type: 'product', entity_key: 'product-1', field: 'description', locale: 'ms' }),
      ],
    }));
  });

  it('pre-enqueues promotion campaign fields without hitting customer read paths', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({
        data: [{ id: 'camp-1', title: 'Heritage Walk KL', summary: 'Old town walk', description: 'Walk historic streets of Kuala Lumpur.' }],
        error: null,
      })
      .mockResolvedValueOnce({ data: 6, error: null });
    const cacheQuery = queryResult([]);
    const db = { rpc, from: vi.fn(() => cacheQuery) } as never;

    const queued = await enqueuePublicEntityTranslations(db, [
      { entityType: 'promotion_campaign', entityId: 'camp-1', fields: ['title', 'description'] },
    ]);

    expect(queued).toBe(true);
    expect(rpc).toHaveBeenCalledWith('enqueue_content_translation_jobs', expect.objectContaining({
      p_jobs: expect.arrayContaining([
        expect.objectContaining({ entity_type: 'promotion_campaign', entity_key: 'camp-1', field: 'title', locale: 'zh-CN' }),
        expect.objectContaining({ entity_type: 'promotion_campaign', entity_key: 'camp-1', field: 'description', locale: 'zh-CN' }),
        expect.objectContaining({ entity_type: 'promotion_campaign', entity_key: 'camp-1', field: 'description', locale: 'ms' }),
      ]),
    }));
  });
});

describe('readCachedPublicTranslationsFromSources', () => {
  it('hydrates cached translations and matching-locale source copy while omitting uncached misses', async () => {
    const title = 'Heritage Walk KL';
    const description = 'Walk KL old town.';
    const cacheQuery = queryResult([
      {
        entity_type: 'promotion_campaign',
        entity_key: 'camp-1',
        field: 'title',
        source_hash: sourceHash(title),
        translated_text: '吉隆坡古迹漫步',
        generation_version: 2,
        needs_regeneration: false,
      },
    ]);
    const from = vi.fn(() => cacheQuery);
    const db = { from } as never;

    const hydrated = await readCachedPublicTranslationsFromSources(db, 'zh-CN', [
      {
        entityType: 'promotion_campaign',
        entityId: 'camp-1',
        fields: [
          { field: 'title', sourceText: title },
          { field: 'description', sourceText: description },
          { field: 'summary', sourceText: '' },
        ],
      },
    ]);

    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith('public_content_translations');
    expect(hydrated.get('promotion_campaign:camp-1:title')?.translatedText).toBe('吉隆坡古迹漫步');
    expect(hydrated.get('promotion_campaign:camp-1:summary')?.status).toBe('no_content');
    expect(hydrated.get('promotion_campaign:camp-1:description')).toBeUndefined();
  });
});
