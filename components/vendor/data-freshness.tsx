'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';

/**
 * "Updated 10:32 · Refresh" for server-rendered Vendor figures (Dashboard,
 * Analytics). `generatedAt` is the server render time, so it changes whenever
 * DashboardRealtime or this button re-renders the page with fresh data.
 */
export function DataFreshness({ generatedAt }: { generatedAt: string }) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const time = formatDateTime(generatedAt, locale, { timeZone: 'Asia/Kuala_Lumpur', timeStyle: 'short' });

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
      <span className="tabular-nums">{t('ui.dataFreshness.updatedAt', { time })}</span>
      <button
        type="button"
        onClick={() => startRefresh(() => router.refresh())}
        disabled={isRefreshing}
        aria-label={t('ui.dataFreshness.refresh')}
        title={t('ui.dataFreshness.refresh')}
        className="vp-btn-secondary group inline-flex size-9 cursor-pointer items-center justify-center outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        <RefreshIcon size={16} className={isRefreshing ? 'animate-spin motion-reduce:animate-none' : 'transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)] group-hover:rotate-45 motion-reduce:transform-none'} aria-hidden="true" />
      </button>
    </div>
  );
}
