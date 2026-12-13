import {
  translationResultKey,
  type PublicTranslationEntity,
  type PublicTranslationField,
  type PublicTranslationResult,
  type SupportedTranslationLocale,
} from './contract';

type LookupResult = Pick<PublicTranslationResult, 'translatedText' | 'pending' | 'status'>;
type TranslationFetcher = (input: string, init: RequestInit) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;
type PendingLookup = {
  entityType: PublicTranslationEntity;
  entityId: string;
  field: PublicTranslationField;
  locale: SupportedTranslationLocale;
  enqueue: boolean;
  resolve: (result: LookupResult) => void;
};
type GroupedLookup = {
  entityType: PublicTranslationEntity;
  entityId: string;
  fields: Set<PublicTranslationField>;
  lookups: PendingLookup[];
};

type TranslationEnvelope = {
  data?: { translations?: unknown } | null;
};

export function createContentTranslationBatcher(fetcher: TranslationFetcher = fetch) {
  let pending: PendingLookup[] = [];
  let flushScheduled = false;
  const resolvedCache = new Map<string, LookupResult>();
  const inFlightLookups = new Map<string, Promise<LookupResult>>();

  function cacheKey(
    entityType: PublicTranslationEntity,
    entityId: string,
    field: PublicTranslationField,
    locale: SupportedTranslationLocale,
  ): string {
    return `${entityType}:${entityId}:${field}:${locale}`;
  }

  function flush() {
    flushScheduled = false;
    const batch = pending;
    pending = [];
    const byLocale = new Map<string, PendingLookup[]>();
    for (const lookup of batch) {
      const groupKey = `${lookup.locale}:${lookup.enqueue}`;
      const group = byLocale.get(groupKey) ?? [];
      group.push(lookup);
      byLocale.set(groupKey, group);
    }

    for (const lookups of byLocale.values()) {
      void sendBatch(lookups[0].locale, lookups[0].enqueue, lookups);
    }
  }

  async function sendBatch(locale: SupportedTranslationLocale, enqueue: boolean, lookups: PendingLookup[]) {
    const groupedItems = new Map<string, GroupedLookup>();
    for (const lookup of lookups) {
      const itemKey = `${lookup.entityType}:${lookup.entityId}`;
      const item = groupedItems.get(itemKey) ?? {
        entityType: lookup.entityType,
        entityId: lookup.entityId,
        fields: new Set<PublicTranslationField>(),
        lookups: [],
      };
      item.fields.add(lookup.field);
      item.lookups.push(lookup);
      groupedItems.set(itemKey, item);
    }

    const chunks: GroupedLookup[][] = [];
    let chunk: GroupedLookup[] = [];
    let chunkFieldCount = 0;
    for (const item of groupedItems.values()) {
      if (chunk.length >= 40 || chunkFieldCount + item.fields.size > 80) {
        chunks.push(chunk);
        chunk = [];
        chunkFieldCount = 0;
      }
      chunk.push(item);
      chunkFieldCount += item.fields.size;
    }
    if (chunk.length > 0) chunks.push(chunk);

    await Promise.all(chunks.map(async (itemGroups) => {
      const chunkLookups = itemGroups.flatMap((item) => item.lookups);
      try {
        const response = await fetcher('/api/customer/content-translations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            locale,
            enqueue,
            items: itemGroups.map((item) => ({
              entityType: item.entityType,
              entityId: item.entityId,
              fields: [...item.fields],
            })),
          }),
        });
        if (!response.ok) throw new Error('translation_read_unavailable');
        const payload = await response.json() as TranslationEnvelope;
        const translations = Array.isArray(payload.data?.translations)
          ? payload.data.translations as PublicTranslationResult[]
          : [];
        const byKey = new Map(translations.map((translation) => [
          translationResultKey(translation.entityType, translation.entityId, translation.field),
          { translatedText: translation.translatedText, pending: Boolean(translation.pending), status: translation.status },
        ]));

        for (const lookup of chunkLookups) {
          const result = byKey.get(translationResultKey(lookup.entityType, lookup.entityId, lookup.field)) ?? {
            translatedText: null,
            pending: false,
            status: 'unavailable' as const,
          };
          if (result.status === 'translated' || result.status === 'source_matches' || result.status === 'no_content') {
            resolvedCache.set(cacheKey(lookup.entityType, lookup.entityId, lookup.field, lookup.locale), result);
          }
          lookup.resolve(result);
        }
      } catch {
        for (const lookup of chunkLookups) lookup.resolve({ translatedText: null, pending: false, status: 'unavailable' });
      }
    }));
  }

  return {
    lookup(
      entityType: PublicTranslationEntity,
      entityId: string,
      field: PublicTranslationField,
      locale: SupportedTranslationLocale,
      options: { enqueue?: boolean } = {},
    ): Promise<LookupResult> {
      const key = cacheKey(entityType, entityId, field, locale);
      const cached = resolvedCache.get(key);
      if (cached) return Promise.resolve(cached);

      const enqueue = options.enqueue !== false;
      const inflightKey = `${key}:${enqueue}`;
      const existing = inFlightLookups.get(inflightKey);
      if (existing) return existing;

      const promise = new Promise<LookupResult>((resolve) => {
        pending.push({
          entityType,
          entityId,
          field,
          locale,
          enqueue,
          resolve: (result) => {
            inFlightLookups.delete(inflightKey);
            resolve(result);
          },
        });
        if (!flushScheduled) {
          flushScheduled = true;
          queueMicrotask(flush);
        }
      });
      inFlightLookups.set(inflightKey, promise);
      return promise;
    },
  };
}

const contentTranslationBatcher = createContentTranslationBatcher();

export function requestContentTranslation(
  entityType: PublicTranslationEntity,
  entityId: string,
  field: PublicTranslationField,
  locale: SupportedTranslationLocale,
  options: { enqueue?: boolean } = {},
) {
  return contentTranslationBatcher.lookup(entityType, entityId, field, locale, options);
}
