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
  requireTranslation?: boolean;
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

export function LocalizedContent({ entityType, entityId, field, sourceText, className, as = 'span', children, initialResult, initialLocale, requireTranslation = false, pollPending = false }: Props) {
  const { t, i18n } = useTranslation('customer');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const lookupKey = `${entityType}:${entityId}:${field}:${locale}:${sourceText}`;
  const [translation, setTranslation] = useState<{ key: string; translatedText: string | null; pending: boolean; status: PublicTranslationResult['status'] } | null>(() => (
    initialResult && initialLocale === locale
      ? { key: lookupKey, translatedText: initialResult.translatedText, pending: initialResult.pending, status: initialResult.status }
      : null
  ));
  const [showOriginalKey, setShowOriginalKey] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState<{ key: string; count: number } | null>(null);
  const [checkingState, setCheckingState] = useState<{ key: string; checking: boolean } | null>(null);
  const inFlightRef = useRef<{ key: string; promise: ReturnType<typeof requestContentTranslation> } | null>(null);
  const currentTranslation = translation?.key === lookupKey ? translation : null;
  const currentStatus = currentTranslation?.status ?? null;
  const checking = checkingState?.key === lookupKey && checkingState.checking;

  const checkTranslation = useCallback((enqueue = false) => {
    const existing = inFlightRef.current;
    if (existing?.key === lookupKey) return existing.promise;
    setCheckingState({ key: lookupKey, checking: true });
    const promise = requestContentTranslation(entityType, entityId, field, locale, { enqueue })
      .then((result) => {
        setTranslation({ key: lookupKey, ...result });
        return result;
      })
      .finally(() => {
        if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
        setCheckingState((current) => current?.key === lookupKey ? { key: lookupKey, checking: false } : current);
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

  const showOriginal = showOriginalKey === lookupKey;
  // Short names are translated even into their own language, so a result that
  // repeats the source is not a translation and gets no machine-translated note.
  const hasTranslation = Boolean(currentTranslation?.translatedText) && currentTranslation!.translatedText!.trim() !== sourceText.trim();
  const status = currentTranslation?.status;
  const needsFallback = requireTranslation && !hasTranslation && status !== 'source_matches' && status !== 'no_content';
  const text = hasTranslation && !showOriginal
    ? currentTranslation!.translatedText!
    : needsFallback && !showOriginal
      ? ''
      : sourceText;
  const canManuallyCheck = pollPending && (
    status === 'unavailable'
    || (status === 'pending' && pollCount?.key === lookupKey && pollCount.count >= 3)
  );
  const manualCheck = canManuallyCheck ? (
    <button type="button" disabled={checking} onClick={() => { void checkTranslation(status === 'unavailable'); }} className="ml-1 inline cursor-pointer text-[11px] font-semibold text-primary underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-60">{t('ui.contentTranslation.check')}</button>
  ) : null;
  const control = hasTranslation ? (
    <>
      {!showOriginal && <span className="ml-1 text-[10px] text-muted-foreground">{t('ui.contentTranslation.machineTranslated')}</span>}{' '}
      <button type="button" onClick={() => setShowOriginalKey((key) => key === lookupKey ? null : lookupKey)} className="ml-1 inline cursor-pointer text-[11px] font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        {t(showOriginal ? 'ui.contentTranslation.showTranslation' : 'ui.contentTranslation.showOriginal')}
      </button>
    </>
  ) : needsFallback ? (
    <>
      {!showOriginal && <span role="status" aria-live="polite" className="ml-1 text-[10px] text-muted-foreground">{t(status === 'unavailable' ? 'ui.contentTranslation.unavailable' : 'ui.contentTranslation.pending')}</span>}{' '}
      <button type="button" onClick={() => setShowOriginalKey((key) => key === lookupKey ? null : lookupKey)} className="ml-1 inline cursor-pointer text-[11px] font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        {t(showOriginal ? 'ui.contentTranslation.showTranslation' : 'ui.contentTranslation.showOriginal')}
      </button>{manualCheck}
    </>
  ) : status === 'pending' || status === 'unavailable' ? (
    <>
      <span role="status" aria-live="polite" className="ml-1 text-[10px] text-muted-foreground">{t(status === 'unavailable' ? 'ui.contentTranslation.unavailable' : 'ui.contentTranslation.pending')}</span>
      {manualCheck}
    </>
  ) : null;

  if (children) return children({ text, control, pending: Boolean(currentTranslation?.pending && !hasTranslation) });
  const Tag = as;
  return <Tag className={className}>{text}{control}</Tag>;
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
