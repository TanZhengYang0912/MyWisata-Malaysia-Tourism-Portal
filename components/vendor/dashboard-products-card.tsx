'use client';

import NextImage from "next/image";

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { CrownIcon } from '@solar-icons/react/bold-duotone/crown';
import { StarIcon as StarBold } from '@solar-icons/react/bold/star';
import { StarIcon as StarDuotone } from '@solar-icons/react/bold-duotone/star';
import { useTranslation } from 'react-i18next';
import CompactThumbnail from '@/components/vendor/compact-thumbnail';
import { DASHBOARD_CARD, DASHBOARD_SECTION_TITLE, DASHBOARD_TEXT_LINK } from '@/components/vendor/dashboard-styles';
import { UnderlineTabs } from '@/components/vendor/vendor-primitives';
import { formatMYR, formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { vendorImageUrl } from '@/lib/storage/vendor-image';
import type { DashboardProductRow } from '@/lib/vendor-dashboard';

type PodiumMode = 'selling' | 'rated';

function stockLabel(row: DashboardProductRow, t: ReturnType<typeof useTranslation<'vendor'>>['t']) {
  if (row.stock === null) return null;
  if (row.stock === 0) return t('ui.dashboard.outOfStock');
  return t(row.isLowStock ? 'ui.dashboard.home.products.leftInStock' : 'ui.dashboard.home.products.inStock', { count: row.stock });
}

function PodiumStage({ rows, mode }: { rows: DashboardProductRow[]; mode: PodiumMode }) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [heroImageFailed, setHeroImageFailed] = useState(false);

  if (!rows.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
        <p className="text-sm text-muted-foreground">{t('ui.dashboard.home.products.empty')}</p>
      </div>
    );
  }

  const [leader, ...runnersUp] = rows;
  const leaderImage = !heroImageFailed ? vendorImageUrl(leader.coverUrl) : '';
  const leaderStock = stockLabel(leader, t);
  const isRated = mode === 'rated';

  return (
    <div
      key={mode}
      className={`vp-panel-enter grid flex-1 items-stretch gap-5 ${runnersUp.length > 0 ? 'lg:grid-cols-[minmax(250px,0.92fr)_minmax(0,1.25fr)]' : 'grid-cols-1'}`}
    >
      {/* Left Stage: #1 Hero Editorial Spotlight */}
      <Link
        href="/vendor/products"
        className="group relative flex h-full min-h-[268px] flex-col justify-between overflow-hidden rounded-2xl bg-primary p-5 text-white ring-1 ring-inset ring-black/5 transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 active:scale-[0.99] motion-reduce:transform-none"
      >
        {leaderImage ? (
          <NextImage unoptimized width={800} height={800}
            src={leaderImage}
            alt={leader.name}
            onError={() => setHeroImageFailed(true)}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04] motion-reduce:transform-none"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: isRated
                ? 'radial-gradient(circle at 82% 18%, rgba(255,204,0,0.28), transparent 52%), linear-gradient(145deg, #010066 0%, #161868 55%, #090b38 100%)'
                : 'radial-gradient(circle at 82% 18%, rgba(143,157,255,0.3), transparent 52%), linear-gradient(145deg, #010066 0%, #10145c 55%, #070930 100%)',
            }}
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background: leaderImage
              ? 'linear-gradient(180deg, rgba(15,23,42,0.06) 0%, rgba(15,23,42,0.12) 44%, rgba(9,13,38,0.88) 100%)'
              : 'linear-gradient(180deg, rgba(1,0,56,0.04) 0%, rgba(1,0,56,0.35) 100%)',
          }}
        />

        <div className="relative z-10 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold tracking-wide text-[#0F1B4C] shadow-sm">
            {isRated ? (
              <StarDuotone size={14} className="text-amber-500" aria-hidden="true" />
            ) : (
              <CrownIcon size={14} className="text-amber-500" aria-hidden="true" />
            )}
            <span>{t('ui.dashboard.home.products.rank', { rank: 1 })}</span>
          </span>
          {leaderStock && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur-md ${
                leader.stock === 0 || leader.isLowStock
                  ? 'bg-amber-500/90 text-white'
                  : 'bg-black/45 text-white/95'
              }`}
            >
              {leaderStock}
            </span>
          )}
        </div>

        <div className="relative z-10 mt-auto pt-12">
          <p className="line-clamp-2 text-[1.0625rem] font-semibold leading-snug tracking-[-0.01em] text-white" title={leader.name}>
            {leader.name}
          </p>

          <div className="mt-2.5 flex items-end justify-between gap-3">
            {isRated ? (
              <div>
                <p className="flex items-center gap-1.5 text-2xl font-bold leading-none tracking-[-0.02em] tabular-nums text-white">
                  <StarBold size={18} className="text-[#ffcc00]" aria-hidden="true" />
                  {leader.rating !== null
                    ? formatNumber(leader.rating, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
                    : '—'}
                </p>
                <p className="mt-1 text-xs text-white/75 tabular-nums">
                  {formatNumber(leader.reviews, locale)} {t('ui.dashboard.home.products.rating').toLowerCase()}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-2xl font-bold leading-none tracking-[-0.02em] tabular-nums text-white">
                  {formatMYR(leader.revenue, locale)}
                </p>
                <p className="mt-1 text-xs text-white/75 tabular-nums">
                  {formatNumber(leader.quantity, locale)} {t('ui.dashboard.home.products.sold').toLowerCase()}
                </p>
              </div>
            )}

            <span className="inline-flex size-8 items-center justify-center rounded-full bg-white/18 text-white backdrop-blur-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-hover:bg-white/28 motion-reduce:transform-none">
              <ArrowRightIcon size={15} aria-hidden="true" />
            </span>
          </div>
        </div>
      </Link>

      {/* Right Stage: Clean hairline-divided runner-up list (#2 to #5) */}
      {runnersUp.length > 0 && (
        <div className="flex flex-col divide-y divide-primary/[0.06] dark:divide-border/70">
          {runnersUp.map((row, index) => {
            const rank = String(index + 2).padStart(2, '0');
            const stock = stockLabel(row, t);

            return (
              <div key={row.productId ?? row.name} className="py-1 first:pt-0 last:pb-0">
                <Link
                  href="/vendor/products"
                  className="group -mx-2.5 flex min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors duration-150 hover:bg-primary/[0.03] dark:hover:bg-secondary/35"
                >
                  <span className="w-5 shrink-0 text-xs font-semibold tabular-nums text-muted-foreground/80">
                    {rank}
                  </span>

                  <div className="shrink-0">
                    <CompactThumbnail src={row.coverUrl} alt={row.name} kind="product" size="sm" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground" title={row.name}>
                      {row.name}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {stock && (
                        <span className={row.stock === 0 || row.isLowStock ? 'font-medium text-amber-700 dark:text-amber-300' : undefined}>
                          {stock}
                        </span>
                      )}
                      {!isRated && row.rating !== null && (
                        <span className="inline-flex items-center gap-0.5 tabular-nums">
                          <StarBold size={11} className="text-amber-500" aria-hidden="true" />
                          {formatNumber(row.rating, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                        </span>
                      )}
                      {isRated && row.quantity > 0 && (
                        <span className="tabular-nums">
                          {formatNumber(row.quantity, locale)} {t('ui.dashboard.home.products.sold').toLowerCase()}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    {isRated ? (
                      <>
                        <p className="inline-flex items-center gap-1 text-sm font-semibold tabular-nums text-foreground">
                          <StarBold size={13} className="text-amber-500 dark:text-amber-400" aria-hidden="true" />
                          {row.rating !== null
                            ? formatNumber(row.rating, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
                            : '—'}
                        </p>
                        <p className="text-[11px] tabular-nums text-muted-foreground">
                          ({formatNumber(row.reviews, locale)})
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-semibold tabular-nums text-foreground">
                          {formatMYR(row.revenue, locale)}
                        </p>
                        <p className="text-[11px] tabular-nums text-muted-foreground">
                          {formatNumber(row.quantity, locale)} {t('ui.dashboard.home.products.sold').toLowerCase()}
                        </p>
                      </>
                    )}
                  </div>

                  <ArrowRightIcon
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground/45 transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transform-none"
                  />
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Products ranked for the selected period: editorial #1 spotlight + hairline-divided gallery. */
export default function DashboardProductsCard({ topSelling, topRated }: { topSelling: DashboardProductRow[]; topRated: DashboardProductRow[] }) {
  const { t } = useTranslation('vendor');
  const [mode, setMode] = useState<PodiumMode>(() => (topSelling.length === 0 && topRated.length > 0 ? 'rated' : 'selling'));

  return (
    <section className={`${DASHBOARD_CARD} flex flex-col overflow-hidden`} aria-labelledby="dashboard-products-title">
      <div className="flex flex-wrap items-stretch justify-between gap-x-4 gap-y-1 border-b border-[#F1F3F7] px-6 dark:border-border">
        <div className="flex min-w-0 flex-wrap items-stretch gap-x-6 gap-y-1">
          <h2 id="dashboard-products-title" className={`${DASHBOARD_SECTION_TITLE} flex items-center py-4`}>
            {t('ui.dashboard.home.products.title')}
          </h2>
          <UnderlineTabs
            size="md"
            borderless
            ariaLabel={t('ui.dashboard.home.products.title')}
            value={mode}
            onChange={setMode}
            className="self-stretch"
            tabClassName="py-4"
            options={[
              { value: 'selling', label: t('ui.dashboard.home.products.topSelling') },
              { value: 'rated', label: t('ui.dashboard.home.products.highestRated') },
            ]}
          />
        </div>

        <Link href="/vendor/products" className={`${DASHBOARD_TEXT_LINK} shrink-0 self-center py-4`}>
          {t('ui.dashboard.home.links.products')}
          <ArrowRightIcon
            size={14}
            className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1 motion-reduce:transform-none"
            aria-hidden="true"
          />
        </Link>
      </div>

      <div className="flex flex-1 flex-col p-6">
        <PodiumStage key={mode} rows={mode === 'selling' ? topSelling : topRated} mode={mode} />
      </div>
    </section>
  );
}
