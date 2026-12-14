import { APP_LOCALES, isAppLocale, type AppLocale } from '@/lib/i18n/locale';

export const PUBLIC_TRANSLATION_FIELDS = {
  product: ['name', 'description'],
  place: ['name', 'tagline', 'intro'],
  place_informational_activity: ['title', 'description'],
  review: ['title', 'body'],
  promotion_campaign: ['title', 'summary', 'description'],
  vendor_event_promotion: ['title', 'details'],
  vendor: ['name', 'description'],
  outlet: ['name'],
} as const;

export type PublicTranslationEntity = keyof typeof PUBLIC_TRANSLATION_FIELDS;
export type PublicTranslationField = (typeof PUBLIC_TRANSLATION_FIELDS)[PublicTranslationEntity][number];
export type SupportedTranslationLocale = AppLocale;

export type PublicTranslationRequestItem = {
  entityType: PublicTranslationEntity;
  entityId: string;
  fields: PublicTranslationField[];
};

export type PublicTranslationResult = {
  entityType: PublicTranslationEntity;
  entityId: string;
  field: PublicTranslationField;
  translatedText: string | null;
  sourceHash: string | null;
  pending: boolean;
  status: 'translated' | 'source_matches' | 'pending' | 'unavailable' | 'no_content';
};

export function isSupportedTranslationLocale(value: unknown): value is SupportedTranslationLocale {
  return isAppLocale(value) && APP_LOCALES.includes(value);
}

export function isPublicTranslationField(entityType: unknown, field: unknown): entityType is PublicTranslationEntity {
  if (typeof entityType !== 'string' || typeof field !== 'string' || !(entityType in PUBLIC_TRANSLATION_FIELDS)) return false;
  return (PUBLIC_TRANSLATION_FIELDS as Record<string, readonly string[]>)[entityType].includes(field);
}

const MALAY_MARKERS = new Set([
  'ada', 'adalah', 'akan', 'anda', 'atau', 'bagi', 'banyak', 'berjalan', 'boleh', 'dan', 'dari', 'dengan',
  'di', 'ini', 'itu', 'kami', 'ke', 'lebih', 'mereka', 'menikmati', 'menawarkan', 'untuk', 'yang', 'saya', 'suka',
  'percuma', 'sepanjang', 'tempoh', 'penginapan', 'termasuk', 'terletak', 'pelawat', 'pengunjung',
]);

export function detectPublicContentLocale(sourceText: string): SupportedTranslationLocale | null {
  const text = sourceText.trim();
  if (!text) return null;

  const hanCount = [...text.matchAll(/\p{Script=Han}/gu)].length;
  const latinCount = [...text.matchAll(/\p{Script=Latin}/gu)].length;
  const words = text.toLocaleLowerCase().match(/[\p{Script=Latin}]+/gu) ?? [];
  const malayHits = words.filter((word) => MALAY_MARKERS.has(word)).length;
  if (hanCount >= 2 && words.length >= 3) return null;
  if (hanCount >= 3 || (hanCount >= 2 && latinCount === 0)) return 'zh-CN';
  if (malayHits >= 2 || (words.length <= 3 && malayHits === 1 && ['adalah', 'menawarkan', 'menikmati'].includes(words.find((word) => MALAY_MARKERS.has(word)) ?? ''))) {
    return 'ms';
  }

  // Short names, brand-only text, and mixed language copy are deliberately
  // unknown so they are translated instead of being marked ready by a guess.
  if (words.length >= 5 && malayHits === 0 && latinCount >= hanCount * 4) return 'en';
  return null;
}

export function sourceAlreadyMatchesLocale(sourceText: string, locale: SupportedTranslationLocale): boolean {
  return detectPublicContentLocale(sourceText) === locale;
}

export function translationResultKey(
  entityType: PublicTranslationEntity,
  entityId: string,
  field: PublicTranslationField,
): string {
  return `${entityType}:${entityId}:${field}`;
}
