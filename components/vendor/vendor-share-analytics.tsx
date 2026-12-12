'use client';

// P4 — Member 4: vendor share analytics. CLAUDE-VENDOR-SHARE-ANALYTICS.md
// §12.3.3. Self-contained: fetches its own data from
// GET /api/vendor/share-analytics, so mounting it anywhere in the vendor
// dashboard is a one-line addition — no vendorId plumbing required from the
// host page for the normal (non-admin) case.
//
// Visual style matches the existing vendor dashboard components
// (components/vendor/recent-transactions.tsx, outlet-pie-chart.tsx) —
// plain <table> + gray-scale Tailwind, not the customer side's shadcn/CSS-var
// theme, so this drops in without looking like a foreign component.
//
// No PII: only listing names and counts ever render here — no customer or
// affiliate identity, per the spec's own acceptance criterion.

import { useEffect, useState } from 'react';
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down';
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right';
import { useTranslation } from 'react-i18next';
import type { VendorShareStats, ListingShareStat } from '@/lib/affiliate/vendor-share-stats';
import { UnderlineTabs } from '@/components/vendor/vendor-primitives';

type SortKey = 'shares' | 'clicks' | 'orders';

const PLATFORM_KEY: Record<string, string> = {
  native: 'share.platforms.shareSheet',
  copy_link: 'share.platforms.copiedLink',
  whatsapp: 'share.platforms.whatsapp',
  facebook: 'share.platforms.facebook',
  instagram: 'share.platforms.instagram',
  image_share: 'share.platforms.sharedImage',
  image_download: 'share.platforms.downloadedImage',
  unknown: 'share.platforms.unknown',
};

function platformLabel(platform: string, translate: (key: string) => string): string {
  return PLATFORM_KEY[platform] ? translate(PLATFORM_KEY[platform]) : platform;
}

interface VendorShareAnalyticsProps {
  /** Only meaningful for a super_admin/approver viewing a specific vendor;
   *  omit for the normal case — the API derives the vendor from the session. */
  vendorId?: string;
}

export function VendorShareAnalytics({ vendorId }: VendorShareAnalyticsProps) {
  const { t } = useTranslation('vendor');
  const [stats, setStats] = useState<VendorShareStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>('shares');
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const url = vendorId ? `/api/vendor/share-analytics?vendorId=${vendorId}` : '/api/vendor/share-analytics';
        const res = await fetch(url);
        const body = (await res.json()) as { data: VendorShareStats | null; error: { message: string } | null };
        if (!res.ok || !body.data) {
          setError(body.error?.message ?? t('share.loadFailed'));
          return;
        }
        setStats(body.data);
      } catch {
        setError(t('share.loadFailed'));
      } finally {
        setLoading(false);
      }
    })();
  }, [t, vendorId]);

  if (loading) {
    return (
      <div className="px-6 py-8">
        <p className="text-sm text-muted-foreground">{t('share.loading')}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-6 py-8">
        <p className="text-sm text-rose-600 dark:text-rose-300">{error}</p>
      </div>
    );
  }

  if (!stats) return null;

  const listings = [...stats.listings].sort((a, b) => b[sortKey] - a[sortKey]);
  const hasAnyData = listings.length > 0 || stats.totals.shares > 0 || stats.totals.clicks > 0 || stats.totals.orders > 0;

  if (!hasAnyData) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-sm text-muted-foreground">{t('share.empty')}</p>
      </div>
    );
  }

  return (
    <div>
      {/* Flat hairline-divided metric strip aligned with Dashboard KPI strip */}
      <div className="grid grid-cols-1 border-b border-[#F1F3F7] dark:border-border sm:grid-cols-3">
        <div className="px-5 py-4 sm:px-6 sm:py-5">
          <p className="text-xs font-medium text-muted-foreground">{t('share.totalShares')}</p>
          <p className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">{stats.totals.shares.toLocaleString()}</p>
        </div>
        <div className="relative border-t border-[#F1F3F7] px-5 py-4 dark:border-border sm:border-t-0 sm:px-6 sm:py-5 sm:before:pointer-events-none sm:before:absolute sm:before:inset-y-4 sm:before:left-0 sm:before:w-px sm:before:bg-[#F1F3F7] sm:before:content-[''] dark:sm:before:bg-border">
          <p className="text-xs font-medium text-muted-foreground">{t('share.clicksFromShares')}</p>
          <p className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-primary sm:text-[1.625rem]">{stats.totals.clicks.toLocaleString()}</p>
        </div>
        <div className="relative border-t border-[#F1F3F7] px-5 py-4 dark:border-border sm:border-t-0 sm:px-6 sm:py-5 sm:before:pointer-events-none sm:before:absolute sm:before:inset-y-4 sm:before:left-0 sm:before:w-px sm:before:bg-[#F1F3F7] sm:before:content-[''] dark:sm:before:bg-border">
          <p className="text-xs font-medium text-muted-foreground">{t('share.ordersFromShares')}</p>
          <p className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">{stats.totals.orders.toLocaleString()}</p>
        </div>
      </div>

      {/* Header + UnderlineTabs sort */}
      <div className="flex flex-col gap-3 border-b border-[#F1F3F7] px-5 pt-3.5 dark:border-border sm:flex-row sm:items-end sm:justify-between sm:px-6">
        <h3 className="pb-2.5 text-sm font-semibold text-foreground">{t('share.byListing')}</h3>
        <UnderlineTabs<SortKey>
          ariaLabel={t('share.byListing')}
          className="border-b-0"
          value={sortKey}
          onChange={setSortKey}
          options={(['shares', 'clicks', 'orders'] as SortKey[]).map((key) => ({
            value: key,
            label: t(`share.sort.${key}`),
          }))}
        />
      </div>

      {listings.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">{t('share.empty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-[#F1F3F7] bg-[#F9FAFC] dark:border-border dark:bg-muted/50">
              <tr className="text-xs font-medium text-muted-foreground">
                <th className="px-6 py-3">{t('share.listing')}</th>
                <th className="px-6 py-3 text-right">{t('share.shares')}</th>
                <th className="px-6 py-3">{t('share.topPlatform')}</th>
                <th className="px-6 py-3 text-right">{t('share.clicks')}</th>
                <th className="px-6 py-3 text-right">{t('share.orders')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F7] dark:divide-border">
              {listings.map((listing) => (
                <ListingRow
                  key={`${listing.listingType}-${listing.listingId}`}
                  listing={listing}
                  expanded={expanded === listing.listingId}
                  onToggle={() => setExpanded(expanded === listing.listingId ? null : listing.listingId)}
                  translate={t}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!stats.sourceTrackingActive && listings.length > 0 && (
        <p className="border-t border-[#F1F3F7] px-6 py-3 text-xs text-muted-foreground dark:border-border">
          {t('share.trackingNotice')}
        </p>
      )}
    </div>
  );
}

function ListingRow({ listing, expanded, onToggle, translate }: { listing: ListingShareStat; expanded: boolean; onToggle: () => void; translate: (key: string) => string }) {
  const hasBreakdown = listing.platformBreakdown.length > 0;
  return (
    <>
      <tr className="transition-colors duration-150 hover:bg-primary/[0.02]">
        <td className="px-6 py-3.5">
          <button
            type="button"
            onClick={hasBreakdown ? onToggle : undefined}
            disabled={!hasBreakdown}
            className="flex items-center gap-2 rounded-lg px-1.5 py-0.5 -mx-1.5 text-left font-medium text-foreground transition-[background-color,color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-muted/60 hover:text-primary active:scale-[0.98] motion-reduce:active:scale-100 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-foreground disabled:active:scale-100"
          >
            {hasBreakdown ? (
              expanded ? <AltArrowDownIcon size={14} className="shrink-0 text-muted-foreground transition-transform duration-150" /> : <AltArrowRightIcon size={14} className="shrink-0 text-muted-foreground transition-transform duration-150" />
            ) : (
              <span className="w-[14px] shrink-0" />
            )}
            {listing.listingName}
          </button>
          <p className="mt-0.5 pl-[22px] text-xs text-muted-foreground capitalize">{listing.listingType}</p>
        </td>
        <td className="px-6 py-3.5 text-right font-mono tabular-nums text-foreground">{listing.shares}</td>
        <td className="px-6 py-3.5 text-foreground">{listing.topPlatform ? platformLabel(listing.topPlatform, translate) : '—'}</td>
        <td className="px-6 py-3.5 text-right font-mono tabular-nums text-foreground">{listing.clicks}</td>
        <td className="px-6 py-3.5 text-right font-mono tabular-nums text-foreground">{listing.orders}</td>
      </tr>
      {expanded && hasBreakdown && (
        <tr className="bg-muted/40">
          <td colSpan={5} className="px-6 py-4 pl-[52px]">
            <ul className="space-y-1.5">
              {listing.platformBreakdown.map((p) => (
                <li key={p.platform} className="flex items-center gap-3 text-xs">
                  <span className="w-28 shrink-0 text-muted-foreground">{platformLabel(p.platform, translate)}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${Math.max(6, (p.count / listing.platformBreakdown[0].count) * 100)}%` }}
                    />
                  </span>
                  <span className="w-6 shrink-0 text-right font-mono tabular-nums text-foreground">{p.count}</span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
