"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { requestContentTranslation } from '@/lib/content-translations/client-batcher';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import type { PublicTranslationEntity, PublicTranslationField, PublicTranslationResult, SupportedTranslationLocale } from '@/lib/content-translations/contract';

type Props = {
  entityType: PublicTranslationEntity;
  entityId: string;
  field: PublicTranslationField;
  sourceText: string;
  initialResult?: PublicTranslationResult;
  initialLocale?: SupportedTranslationLocale;
  pollPending?: boolean;
  className?: string;
  as?: 'span' | 'p';
  children?: (value: { text: string; control: ReactNode; pending: boolean }) => ReactNode;
};

type LocalizedContentHeadingProps = Omit<Props, 'children' | 'className' | 'as'> & {
  href?: string;
  headingClassName?: string;
  linkClassName?: string;
  showTitleAttribute?: boolean;
};

export function LocalizedContent({ entityType, entityId, field, sourceText, className, as = 'span', children, initialResult, initialLocale, pollPending = false }: Props) {
  const { i18n } = useTranslation('customer');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const lookupKey = `${entityType}:${entityId}:${field}:${locale}:${sourceText}`;
  const [translation, setTranslation] = useState<{ key: string; translatedText: string | null; pending: boolean; status: PublicTranslationResult['status'] } | null>(() => (
    initialResult && initialLocale === locale
      ? { key: lookupKey, translatedText: initialResult.translatedText, pending: initialResult.pending, status: initialResult.status }
      : null
  ));
  const [pollCount, setPollCount] = useState<{ key: string; count: number } | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ReturnType<typeof requestContentTranslation> } | null>(null);
  const currentTranslation = translation?.key === lookupKey ? translation : null;
  const currentStatus = currentTranslation?.status ?? null;

  const checkTranslation = useCallback(() => {
    const existing = inFlightRef.current;
    if (existing?.key === lookupKey) return existing.promise;
    const promise = requestContentTranslation(entityType, entityId, field, locale, { enqueue: false })
      .then((result) => {
        setTranslation({ key: lookupKey, ...result });
        return result;
      })
      .finally(() => {
        if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
      });
    inFlightRef.current = { key: lookupKey, promise };
    return promise;
  }, [entityType, entityId, field, locale, lookupKey]);

  useEffect(() => {
    if (currentStatus) return;
    let active = true;
    void requestContentTranslation(entityType, entityId, field, locale).then((result) => {
      if (active) setTranslation({ key: lookupKey, ...result });
    });
    return () => { active = false; };
  }, [entityType, entityId, field, locale, lookupKey, currentStatus]);

  useEffect(() => {
    const count = pollCount?.key === lookupKey ? pollCount.count : 0;
    if (!pollPending || currentTranslation?.status !== 'pending' || count >= 3) return;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    const scheduleNextPoll = () => {
      if (count >= 3 || document.visibilityState === 'hidden') return;
      timeout = setTimeout(() => {
        timeout = null;
        const nextCount = count + 1;
        setPollCount({ key: lookupKey, count: nextCount });
        void checkTranslation();
      }, 4000);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (timeout) clearTimeout(timeout);
        timeout = null;
        return;
      }
      if (timeout) clearTimeout(timeout);
      timeout = null;
      void checkTranslation();
      scheduleNextPoll();
    };
    scheduleNextPoll();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (timeout) clearTimeout(timeout);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [pollPending, currentTranslation?.status, lookupKey, pollCount, checkTranslation]);

  // A reader sees the language they chose: the translation when one exists,
  // otherwise the source. There is no machine-translated note or show-original
  // toggle; switching the site language is how a reader sees another version.
  // Short names are translated even into their own language, so a result that
  // repeats the source counts as no translation.
  const hasTranslation = Boolean(currentTranslation?.translatedText) && currentTranslation!.translatedText!.trim() !== sourceText.trim();
  const text = hasTranslation ? currentTranslation!.translatedText! : sourceText;

  // ponytail: control is always null; the consumers' titleControl/control slots can be removed in a cleanup.
  if (children) return children({ text, control: null, pending: Boolean(currentTranslation?.pending && !hasTranslation) });
  const Tag = as;
  return <Tag className={className}>{text}</Tag>;
}

export function LocalizedContentHeading({
  entityType,
  entityId,
  field,
  sourceText,
  href,
  headingClassName,
  linkClassName,
  showTitleAttribute = false,
}: LocalizedContentHeadingProps) {
  return (
    <LocalizedContent entityType={entityType} entityId={entityId} field={field} sourceText={sourceText}>
      {({ text, control }) => {
        const heading = <h3 className={headingClassName}>{text}</h3>;
        return <>{href ? <Link href={href} className={linkClassName} title={showTitleAttribute ? text : undefined}>{heading}</Link> : heading}{control}</>;
      }}
    </LocalizedContent>
  );
}
