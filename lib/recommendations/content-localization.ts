import { createHash } from 'node:crypto';
import { prepareExternalText } from '@/lib/chatbot/pii';
import type { AppLocale } from '@/lib/i18n/locale';
import type { PublicTranslationEntity, PublicTranslationField } from '@/lib/content-translations/contract';

export type TranslationField = PublicTranslationField;
export type TranslationLocale = AppLocale;

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;

export function sourceHash(sourceText: string) {
  return createHash('sha256').update(sourceText, 'utf8').digest('hex');
}

export function buildTranslationPrompt(input: {
  entityType?: PublicTranslationEntity;
  field: TranslationField;
  sourceText: string;
  locale: TranslationLocale;
  completionMarker?: string;
}) {
  const preparedSource = prepareExternalText(input.sourceText);
  if (!preparedSource.allowed) throw new Error('sensitive_data_detected');
  const source = preparedSource.clean.replace(URL_PATTERN, '[URL]');
  const targetLanguage = input.locale === 'zh-CN'
    ? 'Simplified Chinese'
    : input.locale === 'ms' ? 'Bahasa Melayu' : 'English';
  const markerInstruction = input.completionMarker
    ? ` End the translated text with this exact completion marker on the final line: ${input.completionMarker}`
    : '';
  const isMerchantName = (input.entityType === 'vendor' || input.entityType === 'outlet') && input.field === 'name';
  const domainGuidance = isMerchantName
    // Chinese examples in an English or Malay request make the model answer in Chinese.
    ? `Translate Malaysian business and outlet names into natural ${targetLanguage} (use established local Malaysian names when widely known${input.locale === 'zh-CN' ? ', e.g. Ghee Hiang -> 义香, Lebuh Pantai -> 土库街, Jalan Burma -> 车水路, Jalan Macalister -> 中路, Sunshine Central -> 阳光广场' : ''}; preserve any " — " brand-branch separator when present so both the brand and branch/street name are translated).`
    : 'Translate public tourism business copy accurately. Preserve registered and brand names unless a natural local display form is unambiguous.';
  return {
    system: `${domainGuidance} Return only the translated plain text, without commentary or markup.${markerInstruction}`,
    user: `Translate this ${input.field} into ${targetLanguage}.\n\n${source}`,
  };
}

export function buildBatchTranslationPrompt(input: {
  entityType?: PublicTranslationEntity;
  items: Array<{ field: TranslationField; sourceText: string }>;
  locale: TranslationLocale;
}) {
  const sanitized: Record<string, string> = {};
  for (const item of input.items) {
    const prepared = prepareExternalText(item.sourceText);
    if (!prepared.allowed) throw new Error('sensitive_data_detected');
    sanitized[item.field] = prepared.clean.replace(URL_PATTERN, '[URL]');
  }
  const targetLanguage = input.locale === 'zh-CN'
    ? 'Simplified Chinese'
    : input.locale === 'ms' ? 'Bahasa Melayu' : 'English';
  const includesMerchantName = (input.entityType === 'vendor' || input.entityType === 'outlet')
    && input.items.some((item) => item.field === 'name');
  const domainGuidance = includesMerchantName
    ? `Translate Malaysian business/outlet names and descriptions naturally into ${targetLanguage} (using established Malaysian local names where widely known${input.locale === 'zh-CN' ? ', e.g. Ghee Hiang -> 义香, Lebuh Pantai -> 土库街, Jalan Burma -> 车水路, Jalan Macalister -> 中路, Sunshine Central -> 阳光广场' : ''}; preserve any " — " brand-branch separator when present).`
    : `Translate public tourism business copy fields into ${targetLanguage}. Preserve registered and brand names unless a natural local display form is unambiguous.`;
  return {
    system: `${domainGuidance} Return strictly a valid JSON object mapping each exact field key to its plain-text translation without HTML tags or commentary.`,
    user: JSON.stringify(sanitized),
  };
}
