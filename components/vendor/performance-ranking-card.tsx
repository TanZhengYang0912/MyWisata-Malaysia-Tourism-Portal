import Link from 'next/link';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { BuildingsIcon } from '@solar-icons/react/linear/buildings';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { StarIcon } from '@solar-icons/react/linear/star';
import { StarShineIcon } from '@solar-icons/react/linear/star-shine';
import CompactThumbnail from '@/components/vendor/compact-thumbnail';
import { localizeVendorFallback } from '@/lib/vendor/localize-fallback';
import { rankingPercent } from '@/lib/vendor/performance-ranking';
import { getServerTranslation } from '@/lib/i18n/server';
import { formatNumber, formatMYR } from '@/lib/i18n/format';
import type { DashboardSalesMode } from '@/lib/vendor/dashboard-metrics';

type SellingItem = { name: string; quantity: number; revenue: number; coverUrl: string | null; outletName?: string };
type RatedItem = { name: string; rating: number; reviews: number; coverUrl: string | null; outletName?: string };

type Props = {
  kind: 'selling' | 'rated';
  periodLabel: string;
  items: SellingItem[] | RatedItem[];
  href: string;
  salesMode?: DashboardSalesMode;
};

const accent = {
  selling: {
    icon: Shop2Icon,
    eyebrow: 'ranking.selling.eyebrow',
    title: 'ranking.selling.title',
    subtitle: 'ranking.selling.subtitle',
    iconClass: 'text-primary',
    pillClass: 'bg-secondary text-primary ring-primary/10',
    heroClass: 'border-primary/10 bg-card',
    rankClass: 'bg-primary text-white',
    barClass: 'bg-primary',
    linkLabel: 'ranking.selling.link',
  },
  rated: {
    icon: BuildingsIcon,
    eyebrow: 'ranking.rated.eyebrow',
    title: 'ranking.rated.title',
    subtitle: 'ranking.rated.subtitle',
    iconClass: 'text-amber-600 dark:text-amber-300',
    pillClass: 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 ring-amber-100',
    heroClass: 'border-amber-100 dark:border-amber-500/30 bg-card',
    rankClass: 'bg-amber-500 text-white',
    barClass: 'bg-amber-500',
    linkLabel: 'ranking.rated.link',
  },
} as const;

export default async function PerformanceRankingCard({ kind, periodLabel, items, href, salesMode = 'live' }: Props) {
  const { t, locale } = await getServerTranslation('vendor');
  const style = accent[kind];
  const Icon = style.icon;
  const first = items[0];
  const leader = kind === 'selling'
    ? Number((first as SellingItem | undefined)?.quantity || 0)
    : 5;

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-100 dark:border-border bg-card shadow-sm">
      <header className="border-b border-gray-100 dark:border-border p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-bold text-gray-400 dark:text-muted-foreground"><Icon size={14} className={style.iconClass} /> {t(kind === 'selling' && salesMode === 'all' ? 'ui.dashboard.salesMode.all' : kind === 'selling' && salesMode === 'demo' ? 'ui.dashboard.salesMode.demo' : style.eyebrow)}</div>
            <h2 className="text-lg font-semibold text-gray-950 dark:text-foreground">{t(style.title)}</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-muted-foreground">{t(style.subtitle)}</p>
          </div>
          <span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${style.pillClass}`}>{periodLabel}</span>
        </div>
      </header>

      <div className="p-3">
        {items.length ? (
          <div className="space-y-2">
            {items.map((item, index) => {
              const isFirst = index === 0;
              const displayName = localizeVendorFallback(item.name, t);
              const displayOutletName = item.outletName ? localizeVendorFallback(item.outletName, t) : undefined;
              const metric = kind === 'selling' ? (item as SellingItem).quantity : (item as RatedItem).rating;
              const progress = kind === 'selling' ? rankingPercent(metric, leader) : rankingPercent(metric, leader);
              return (
                <article key={`${item.name}-${index}`} className={`rounded-xl border px-3 py-3 ${isFirst ? style.heroClass : 'border-transparent'}`}>
                  <div className="flex items-center gap-3">
                    <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${isFirst ? style.rankClass : 'bg-gray-100 dark:bg-muted text-gray-500 dark:text-muted-foreground'}`}>{isFirst ? <StarShineIcon size={14} /> : `#${index + 1}`}</div>
                    <CompactThumbnail src={item.coverUrl} alt={displayName} kind="product" size={isFirst ? 'md' : 'sm'} />
                    <div className="min-w-0 flex-1">
                      <p className={`truncate font-semibold text-gray-900 dark:text-foreground ${isFirst ? 'text-sm' : 'text-sm'}`}>{displayName}</p>
                      <p className="mt-1 truncate text-xs text-gray-500 dark:text-muted-foreground">{displayOutletName || (kind === 'selling' ? t('ranking.selling.unitsSold', { count: formatNumber((item as SellingItem).quantity, locale) }) : t('ranking.rated.travellerReviews', { count: formatNumber((item as RatedItem).reviews, locale) }))}</p>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-muted"><div className={`h-full rounded-full ${style.barClass}`} style={{ width: `${progress}%` }} /></div>
                    </div>
                    <div className="shrink-0 text-right">
                      {kind === 'selling' ? <><p className="text-sm font-bold text-gray-950 dark:text-foreground">{t('ranking.selling.sold', { count: formatNumber((item as SellingItem).quantity, locale) })}</p><p className="mt-1 text-[11px] text-gray-400 dark:text-muted-foreground">{formatMYR((item as SellingItem).revenue, locale, { minimumFractionDigits: 2 })}</p></> : <><p className="inline-flex items-center gap-1 text-sm font-bold text-amber-600 dark:text-amber-300"><StarIcon size={14} fill="currentColor" />{formatNumber((item as RatedItem).rating, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</p><p className="mt-1 text-[11px] text-gray-400 dark:text-muted-foreground">{t('ranking.rated.reviews', { count: formatNumber((item as RatedItem).reviews, locale) })}</p></>}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : <div className="px-4 py-10 text-center text-sm text-gray-400 dark:text-muted-foreground">{kind === 'selling' ? t('ranking.selling.empty') : t('ranking.rated.empty')}</div>}
      </div>

      <footer className="flex items-center justify-end gap-3 border-t border-gray-100 dark:border-border bg-gray-50/60 dark:bg-muted/60 px-6 py-4">
        <Link href={href} className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${style.iconClass} hover:underline`}>{t(style.linkLabel)} <ArrowRightIcon size={14} /></Link>
      </footer>
    </section>
  );
}
