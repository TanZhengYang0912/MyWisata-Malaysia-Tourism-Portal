import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { APP_LOCALES } from '@/lib/i18n/locale';
import { sourceHash } from '@/lib/recommendations/content-localization';
import {
  sourceAlreadyMatchesLocale,
  translationResultKey,
  type PublicTranslationEntity,
  type PublicTranslationField,
  type PublicTranslationRequestItem,
  type PublicTranslationResult,
  type SupportedTranslationLocale,
} from './contract';

export type PublicSourceRecord = {
  entityType: PublicTranslationEntity;
  entityId: string;
  field: PublicTranslationField;
  sourceText: string;
};

const MAX_SOURCE_LENGTH = 5000;
const MAX_QUEUE_BACKLOG = 5000;
type ResolveOptions = { enqueue?: boolean; missingJobIsPending?: boolean };

function addRecord(
  records: Map<string, PublicSourceRecord>,
  entityType: PublicTranslationEntity,
  entityId: string,
  field: PublicTranslationField,
  sourceText: unknown,
) {
  if (typeof sourceText !== 'string' || sourceText.trim().length === 0 || sourceText.length > MAX_SOURCE_LENGTH) return;
  records.set(translationResultKey(entityType, entityId, field), { entityType, entityId, field, sourceText });
}

function requestedIds(items: PublicTranslationRequestItem[], entityType: PublicTranslationEntity) {
  return [...new Set(items.filter((item) => item.entityType === entityType).map((item) => item.entityId))];
}

export async function loadPublicContentSources(
  db: SupabaseClient,
  items: PublicTranslationRequestItem[],
): Promise<Map<string, PublicSourceRecord>> {
  const records = new Map<string, PublicSourceRecord>();
  const productIds = requestedIds(items, 'product');
  const placeIds = requestedIds(items, 'place');
  const informationalIds = requestedIds(items, 'place_informational_activity');
  const reviewIds = requestedIds(items, 'review');
  const campaignIds = requestedIds(items, 'promotion_campaign');
  const eventPromotionIds = requestedIds(items, 'vendor_event_promotion');
  const vendorIds = requestedIds(items, 'vendor');
  const outletIds = requestedIds(items, 'outlet');

  const tasks: Promise<void>[] = [];
  if (productIds.length) tasks.push((async () => {
    const { data, error } = await db.from('products').select('id,name,description,outlet_id,outlet_offers(outlet_id,status)')
      .in('id', productIds).eq('status', 'active').eq('review_status', 'approved');
    if (error) throw error;
    const outletIds = [...new Set((data ?? []).flatMap((row) => [
      row.outlet_id,
      ...((row.outlet_offers ?? []) as Array<{ outlet_id?: string; status?: string }>)
        .filter((offer) => offer.status === 'active').map((offer) => offer.outlet_id),
    ]).filter((id): id is string => typeof id === 'string' && id.length > 0))];
    const { data: visibleOutlets, error: outletError } = outletIds.length
      ? await db.from('outlets').select('id').in('id', outletIds).eq('status', 'active').eq('review_status', 'approved')
      : { data: [], error: null };
    if (outletError) throw outletError;
    const visibleOutletIds = new Set((visibleOutlets ?? []).map((outlet) => outlet.id));
    for (const row of data ?? []) {
      const hasVisibleOutlet = (typeof row.outlet_id === 'string' && visibleOutletIds.has(row.outlet_id))
        || ((row.outlet_offers ?? []) as Array<{ outlet_id?: string; status?: string }>)
          .some((offer) => offer.status === 'active' && typeof offer.outlet_id === 'string' && visibleOutletIds.has(offer.outlet_id));
      if (!hasVisibleOutlet) continue;
      addRecord(records, 'product', row.id, 'name', row.name);
      addRecord(records, 'product', row.id, 'description', row.description);
    }
  })());

  if (placeIds.length) tasks.push((async () => {
    const { data, error } = await db.from('places').select('id,name,tagline,intro')
      .in('id', placeIds).eq('status', 'active');
    if (error) throw error;
    for (const row of data ?? []) {
      addRecord(records, 'place', row.id, 'name', row.name);
      addRecord(records, 'place', row.id, 'tagline', row.tagline);
      addRecord(records, 'place', row.id, 'intro', row.intro);
    }
  })());

  if (informationalIds.length) tasks.push((async () => {
    const { data, error } = await db.from('place_informational_activities')
      .select('id,title,description,places!inner(status)')
      .in('id', informationalIds).eq('status', 'active').eq('places.status', 'active');
    if (error) throw error;
    for (const row of data ?? []) {
      addRecord(records, 'place_informational_activity', row.id, 'title', row.title);
      addRecord(records, 'place_informational_activity', row.id, 'description', row.description);
    }
  })());

  if (reviewIds.length) tasks.push((async () => {
    const { data: reviews, error } = await db.from('reviews')
      .select('id,title,body,product_id,vendor_id,is_visible')
      .in('id', reviewIds).eq('is_visible', true);
    if (error) throw error;
    const publicProductIds = [...new Set((reviews ?? []).map((row) => row.product_id).filter(Boolean))];
    const publicVendorIds = [...new Set((reviews ?? []).map((row) => row.vendor_id).filter(Boolean))];
    const [productsResult, vendorsResult] = publicProductIds.length && publicVendorIds.length
      ? await Promise.all([
        db.from('products').select('id,vendor_id,outlet_id,outlet_offers(outlet_id,status)').in('id', publicProductIds).eq('status', 'active').eq('review_status', 'approved'),
        db.from('vendors').select('id').in('id', publicVendorIds).eq('status', 'approved'),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (productsResult.error) throw productsResult.error;
    if (vendorsResult.error) throw vendorsResult.error;
    const outletIds = [...new Set((productsResult.data ?? []).flatMap((product) => [
      product.outlet_id,
      ...((product.outlet_offers ?? []) as Array<{ outlet_id?: string; status?: string }>)
        .filter((offer) => offer.status === 'active').map((offer) => offer.outlet_id),
    ]).filter((id): id is string => typeof id === 'string' && id.length > 0))];
    const { data: activeOutlets, error: outletError } = outletIds.length
      ? await db.from('outlets').select('id').in('id', outletIds).eq('status', 'active').eq('review_status', 'approved')
      : { data: [], error: null };
    if (outletError) throw outletError;
    const activeOutletIds = new Set((activeOutlets ?? []).map((outlet) => outlet.id));
    const approvedVendorIds = new Set((vendorsResult.data ?? []).map((row) => row.id));
    const visibleProductIds = new Set((productsResult.data ?? [])
      .filter((row) => approvedVendorIds.has(row.vendor_id)
        && ((typeof row.outlet_id === 'string' && activeOutletIds.has(row.outlet_id))
        || ((row.outlet_offers ?? []) as Array<{ outlet_id?: string; status?: string }>)
          .some((offer) => offer.status === 'active' && typeof offer.outlet_id === 'string' && activeOutletIds.has(offer.outlet_id))))
      .map((row) => row.id));
    for (const row of reviews ?? []) {
      if (!row.product_id || !visibleProductIds.has(row.product_id)) continue;
      addRecord(records, 'review', row.id, 'title', row.title);
      addRecord(records, 'review', row.id, 'body', row.body);
    }
  })());

  if (campaignIds.length) tasks.push((async () => {
    // The public RPC is the source-of-truth projection; never read restricted campaign rows here.
    const { data, error } = await db.rpc('get_public_promotion_campaigns', { p_slug: null });
    if (error) throw error;
    const campaigns = Array.isArray(data) ? data as Array<Record<string, unknown>> : [];
    const wanted = new Set(campaignIds);
    for (const campaign of campaigns) {
      const id = typeof campaign.id === 'string' ? campaign.id : '';
      if (!wanted.has(id)) continue;
      addRecord(records, 'promotion_campaign', id, 'title', campaign.title);
      addRecord(records, 'promotion_campaign', id, 'summary', campaign.summary);
      addRecord(records, 'promotion_campaign', id, 'description', campaign.description);
    }
  })());

  if (eventPromotionIds.length) tasks.push((async () => {
    // The base table includes payment/review data and is not public-readable.
    // Select only customer-visible copy and enforce the same publication window
    // as the customer event-promotion listing.
    const today = new Date().toISOString().slice(0, 10);
    const { data, error } = await db.from('vendor_event_promotions').select('id,title,details')
      .in('id', eventPromotionIds).eq('status', 'paid').gte('ends_on', today);
    if (error) throw error;
    for (const row of data ?? []) {
      addRecord(records, 'vendor_event_promotion', row.id, 'title', row.title);
      addRecord(records, 'vendor_event_promotion', row.id, 'details', row.details);
    }
  })());

  if (vendorIds.length) tasks.push((async () => {
    const { data, error } = await db.from('vendors').select('id,name,description')
      .in('id', vendorIds).eq('status', 'approved');
    if (error) throw error;
    for (const row of data ?? []) {
      addRecord(records, 'vendor', row.id, 'name', row.name);
      addRecord(records, 'vendor', row.id, 'description', row.description);
    }
  })());

  if (outletIds.length) tasks.push((async () => {
    const { data, error } = await db.from('outlets').select('id,name,vendor_id')
      .in('id', outletIds).eq('status', 'active').eq('review_status', 'approved');
    if (error) throw error;
    const parentVendorIds = [...new Set((data ?? []).map((row) => row.vendor_id).filter((id): id is string => typeof id === 'string' && id.length > 0))];
    const { data: approvedVendors, error: vendorError } = parentVendorIds.length
      ? await db.from('vendors').select('id').in('id', parentVendorIds).eq('status', 'approved')
      : { data: [], error: null };
    if (vendorError) throw vendorError;
    const approvedVendorIds = new Set((approvedVendors ?? []).map((vendor) => vendor.id));
    for (const row of data ?? []) {
      if (!row.vendor_id || !approvedVendorIds.has(row.vendor_id)) continue;
      addRecord(records, 'outlet', row.id, 'name', row.name);
    }
  })());

  await Promise.all(tasks);
  return records;
}

export async function resolvePublicContentTranslations(
  db: SupabaseClient,
  locale: SupportedTranslationLocale,
  items: PublicTranslationRequestItem[],
  reserveEnqueue: () => Promise<boolean> = async () => true,
  options: ResolveOptions = {},
): Promise<PublicTranslationResult[]> {
  const sources = await loadPublicContentSources(db, items);
  const sourceRows = items.flatMap((item) => item.fields.flatMap((field) => {
    const source = sources.get(translationResultKey(item.entityType, item.entityId, field));
    return source ? [source] : [];
  }));
  const eligible = sourceRows.filter((source) => !sourceAlreadyMatchesLocale(source.sourceText, locale));
  const sourceHashes = new Map(eligible.map((source) => [
    translationResultKey(source.entityType, source.entityId, source.field),
    sourceHash(source.sourceText),
  ]));

  const entityTypes = [...new Set(eligible.map((source) => source.entityType))];
  const entityKeys = [...new Set(eligible.map((source) => source.entityId))];
  const cachedByKey = new Map<string, string>();
  if (entityTypes.length && entityKeys.length) {
    const { data, error } = await db.from('public_content_translations')
      .select('entity_type,entity_key,field,source_hash,translated_text,generation_version,needs_regeneration')
      .in('entity_type', entityTypes).in('entity_key', entityKeys).eq('locale', locale);
    if (error) throw error;
    for (const row of data ?? []) {
      const key = translationResultKey(row.entity_type, row.entity_key, row.field);
      const source = sources.get(key);
      const requiresCompleteVersion = source?.entityType === 'product' && source.field === 'description' && source.sourceText.length > 2000;
      if (sourceHashes.get(key) === row.source_hash && !row.needs_regeneration
          && (!requiresCompleteVersion || row.generation_version >= 2)) {
        cachedByKey.set(key, row.translated_text);
      }
    }
  }

  const missing = eligible.filter((source) => !cachedByKey.has(translationResultKey(source.entityType, source.entityId, source.field)));
  let enqueueSucceeded = false;
  if (options.enqueue !== false && missing.length && await reserveEnqueue()) {
    const jobs = missing.map((source) => ({
      entity_type: source.entityType,
      entity_key: source.entityId,
      field: source.field,
      locale,
      source_hash: sourceHash(source.sourceText),
    }));
    // Cache hits remain usable if the durable queue is temporarily unavailable.
    const { error: enqueueError } = await db.rpc('enqueue_content_translation_jobs', {
      p_jobs: jobs,
      p_max_backlog: MAX_QUEUE_BACKLOG,
    });
    enqueueSucceeded = !enqueueError;
  }

  const pendingByKey = new Set<string>();
  const unavailableByKey = new Set<string>();
  if (missing.length) {
    const entityTypeSet = [...new Set(missing.map((source) => source.entityType))];
    const entityKeySet = [...new Set(missing.map((source) => source.entityId))];
    const { data, error } = await db.from('content_translation_jobs')
      .select('entity_type,entity_key,field,source_hash,status')
      .in('entity_type', entityTypeSet).in('entity_key', entityKeySet).eq('locale', locale)
      .in('status', ['queued', 'processing', 'failed', 'superseded']);
    // Pending status is only a localized hint; a status-read outage must not
    // hide translations that were already found in the cache.
    if (!error) {
      for (const row of data ?? []) {
        const key = translationResultKey(row.entity_type, row.entity_key, row.field);
        if (sourceHashes.get(key) !== row.source_hash) continue;
        if (row.status === 'queued' || row.status === 'processing') pendingByKey.add(key);
        else unavailableByKey.add(key);
      }
    }
  }

  return items.flatMap((item) => item.fields.map((field) => {
    const key = translationResultKey(item.entityType, item.entityId, field);
    const translatedText = cachedByKey.get(key) ?? null;
    const source = sources.get(key);
    const isSourceMatch = Boolean(source && sourceAlreadyMatchesLocale(source.sourceText, locale));
    const status = translatedText
      ? 'translated'
      : !source
        ? 'no_content'
        : isSourceMatch
          ? 'source_matches'
          : pendingByKey.has(key) || (options.missingJobIsPending && (enqueueSucceeded || options.enqueue === false) && !unavailableByKey.has(key))
            ? 'pending'
            : 'unavailable';
    return {
      entityType: item.entityType,
      entityId: item.entityId,
      field,
      translatedText,
      sourceHash: source ? sourceHash(source.sourceText) : null,
      pending: status === 'pending',
      status,
    };
  }));
}

/**
 * Reads already-cached translations during SSR when trusted source text has
 * already been fetched by the page, avoiding duplicate source-table/RPC reads.
 * Only resolved entries (`translated`, `source_matches`, `no_content`) are
 * returned in the map so true cache misses can still trigger client batch
 * enqueue and priority promotion cleanly.
 */
export async function readCachedPublicTranslationsFromSources(
  db: SupabaseClient,
  locale: SupportedTranslationLocale,
  items: Array<{
    entityType: PublicTranslationEntity;
    entityId: string;
    fields: Array<{ field: PublicTranslationField; sourceText: string | null | undefined }>;
  }>,
): Promise<Map<string, PublicTranslationResult>> {
  const resolved = new Map<string, PublicTranslationResult>();
  const eligible: PublicSourceRecord[] = [];

  for (const item of items) {
    for (const entry of item.fields) {
      const key = translationResultKey(item.entityType, item.entityId, entry.field);
      if (typeof entry.sourceText !== 'string' || entry.sourceText.trim().length === 0 || entry.sourceText.length > MAX_SOURCE_LENGTH) {
        resolved.set(key, {
          entityType: item.entityType,
          entityId: item.entityId,
          field: entry.field,
          translatedText: null,
          sourceHash: null,
          pending: false,
          status: 'no_content',
        });
        continue;
      }
      if (sourceAlreadyMatchesLocale(entry.sourceText, locale)) {
        resolved.set(key, {
          entityType: item.entityType,
          entityId: item.entityId,
          field: entry.field,
          translatedText: null,
          sourceHash: sourceHash(entry.sourceText),
          pending: false,
          status: 'source_matches',
        });
        continue;
      }
      eligible.push({
        entityType: item.entityType,
        entityId: item.entityId,
        field: entry.field,
        sourceText: entry.sourceText,
      });
    }
  }

  if (eligible.length === 0) return resolved;

  const entityTypes = [...new Set(eligible.map((item) => item.entityType))];
  const entityKeys = [...new Set(eligible.map((item) => item.entityId))];
  const hashByKey = new Map(eligible.map((item) => [
    translationResultKey(item.entityType, item.entityId, item.field),
    sourceHash(item.sourceText),
  ]));
  const sourceByKey = new Map(eligible.map((item) => [
    translationResultKey(item.entityType, item.entityId, item.field),
    item,
  ]));

  const { data, error } = await db
    .from('public_content_translations')
    .select('entity_type,entity_key,field,source_hash,translated_text,generation_version,needs_regeneration')
    .in('entity_type', entityTypes)
    .in('entity_key', entityKeys)
    .eq('locale', locale);
  if (error) throw error;

  for (const row of data ?? []) {
    const key = translationResultKey(row.entity_type, row.entity_key, row.field);
    const source = sourceByKey.get(key);
    const expectedHash = hashByKey.get(key);
    if (!source || !expectedHash || row.source_hash !== expectedHash || row.needs_regeneration) continue;
    const requiresCompleteVersion = source.entityType === 'product' && source.field === 'description' && source.sourceText.length > 2000;
    if (requiresCompleteVersion && row.generation_version < 2) continue;
    resolved.set(key, {
      entityType: source.entityType,
      entityId: source.entityId,
      field: source.field,
      translatedText: row.translated_text,
      sourceHash: expectedHash,
      pending: false,
      status: 'translated',
    });
  }

  return resolved;
}

/** Pre-enqueue translations for all target locales of public entities without waiting for a customer view. */
export async function enqueuePublicEntityTranslations(
  db: SupabaseClient,
  items: PublicTranslationRequestItem[],
): Promise<boolean> {
  if (items.length === 0) return false;
  const sources = await loadPublicContentSources(db, items);
  const sourceRows = [...sources.values()];
  if (sourceRows.length === 0) return false;

  const candidatePairs = sourceRows.flatMap((source) =>
    APP_LOCALES
      .filter((locale) => !sourceAlreadyMatchesLocale(source.sourceText, locale))
      .map((locale) => ({
        entity_type: source.entityType,
        entity_key: source.entityId,
        field: source.field,
        locale,
        source_hash: sourceHash(source.sourceText),
        sourceText: source.sourceText,
      })),
  );
  if (candidatePairs.length === 0) return false;

  const entityTypes = [...new Set(candidatePairs.map((pair) => pair.entity_type))];
  const entityKeys = [...new Set(candidatePairs.map((pair) => pair.entity_key))];
  const locales = [...new Set(candidatePairs.map((pair) => pair.locale))];

  const { data: cached, error: cacheError } = await db
    .from('public_content_translations')
    .select('entity_type,entity_key,field,locale,source_hash,generation_version,needs_regeneration')
    .in('entity_type', entityTypes)
    .in('entity_key', entityKeys)
    .in('locale', locales);
  if (cacheError) throw cacheError;

  const cachedKeys = new Set<string>();
  for (const row of cached ?? []) {
    const candidate = candidatePairs.find((pair) =>
      pair.entity_type === row.entity_type
      && pair.entity_key === row.entity_key
      && pair.field === row.field
      && pair.locale === row.locale
    );
    if (!candidate) continue;
    const requiresCompleteVersion = candidate.entity_type === 'product' && candidate.field === 'description' && candidate.sourceText.length > 2000;
    if (
      candidate.source_hash === row.source_hash
      && !row.needs_regeneration
      && (!requiresCompleteVersion || row.generation_version >= 2)
    ) {
      cachedKeys.add(`${row.entity_type}:${row.entity_key}:${row.field}:${row.locale}`);
    }
  }

  const jobs = candidatePairs
    .filter((pair) => !cachedKeys.has(`${pair.entity_type}:${pair.entity_key}:${pair.field}:${pair.locale}`))
    .map(({ sourceText: _sourceText, ...job }) => job);
  if (jobs.length === 0) return false;

  let anySucceeded = false;
  for (let i = 0; i < jobs.length; i += 100) {
    const chunk = jobs.slice(i, i + 100);
    const { error: enqueueError } = await db.rpc('enqueue_content_translation_jobs', {
      p_jobs: chunk,
      p_max_backlog: MAX_QUEUE_BACKLOG,
    });
    if (!enqueueError) anySucceeded = true;
  }
  return anySucceeded;
}

/** Pre-enqueue translations for all target locales of a public product without waiting for a customer view. */
export async function enqueuePublicProductTranslations(db: SupabaseClient, productId: string): Promise<boolean> {
  return enqueuePublicEntityTranslations(db, [
    { entityType: 'product', entityId: productId, fields: ['name', 'description'] },
  ]);
}
