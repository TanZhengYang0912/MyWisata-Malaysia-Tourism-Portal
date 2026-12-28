'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate, formatMYR } from '@/lib/i18n/format';
import type { AppLocale } from '@/lib/i18n/locale';
import type { OperatingHours } from '@/backend/core/types';
import { OPERATING_HOUR_WEEKDAYS } from '@/backend/core/types';
import { ListingChanges } from '@/components/shared/listing-changes';
import type { SimilarListing } from '@/lib/vendor/similar-listings';
import { SimilarListings } from './similar-listings';

type Named = { name?: string | null } | null;
type SubmittedItem = {
  description?: string | null;
  product_type?: string;
  base_price?: number | string;
  requires_booking?: boolean;
  default_capacity?: number | null;
  tags?: string[] | null;
  digital_asset_name?: string | null;
  categories?: Named;
  products?: Named;
  outlet_offers?: Array<{ price: number | string; outlets?: Named }>;
  product_variants?: Array<{ name: string; price_offset: number | string; is_default: boolean; is_active: boolean; inventory?: Array<{ quantity: number; reserved: number }> }>;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postcode?: string | null;
  phone?: string | null;
  operating_hours?: OperatingHours | null;
  code?: string;
  voucher_type?: string;
  discount_value?: number | string;
  min_spend?: number | string | null;
  max_uses?: number | null;
  per_customer_limit?: number | null;
  buy_quantity?: number | null;
  free_quantity?: number | null;
  valid_from?: string | null;
  valid_until?: string | null;
};
type Detail = { item: SubmittedItem; images?: string[]; proposed?: Record<string, unknown>; similar?: SimilarListing[] | null };
type Fact = { field: string; value: string };

/** The submitted content itself, so a decision is not made from the name alone. */
export function SubmissionDetails({ entityType, entityId, version, locale }: { entityType: 'outlet' | 'product' | 'product_version' | 'voucher'; entityId: string; version: string; locale: AppLocale }) {
  const { t } = useTranslation('admin');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/catalogue/reviews/detail?${new URLSearchParams({ entityType, entityId })}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !payload.data) throw new Error('review detail unavailable');
        setDetail(payload.data as Detail);
        setFailed(false);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [entityType, entityId, version]);

  if (failed) return <p role="alert" className="rounded-xl border border-destructive/30 p-4 text-destructive">{t('catalogue.submission.failed')}</p>;
  if (!detail) return <div role="status" aria-label={t('catalogue.submission.loading')} className="h-40 animate-pulse rounded-xl bg-muted" />;

  const { item, images = [], proposed, similar } = detail;
  if (proposed) {
    return (
      <div className="space-y-3">
        <section aria-labelledby="listing-update-title" className="rounded-xl bg-muted p-4">
          <h3 id="listing-update-title" className="mb-3 font-semibold text-foreground">{t('catalogue.update.title')}</h3>
          <ListingChanges
            live={item}
            proposed={proposed}
            productTypeLabel={(value) => t(`catalogue.submission.types.${value}`, value)}
            typeSlugLabel={(value) => t(`catalogue.submission.typeSlugs.${value}`, value)}
          />
        </section>
        <SimilarListings listings={similar ?? null} />
      </div>
    );
  }
  const facts = (entityType === 'product' ? productFacts() : entityType === 'outlet' ? outletFacts() : voucherFacts()).filter((fact) => fact.value);

  function productFacts(): Fact[] {
    const variants = (item.product_variants ?? []).filter((variant) => variant.is_active);
    const stock = variants.flatMap((variant) => variant.inventory ?? []).reduce((sum, row) => sum + Math.max(0, row.quantity - row.reserved), 0);
    const offers = (item.outlet_offers ?? []).map((offer) => `${offer.outlets?.name ?? ''} ${formatMYR(Number(offer.price), locale)}`.trim());
    const extras = variants.filter((variant) => !variant.is_default).map((variant) => `${variant.name} ${formatMYR(Number(item.base_price) + Number(variant.price_offset), locale)}`);
    return [
      { field: 'price', value: offers.length > 1 ? offers.join('\n') : formatMYR(Number(item.outlet_offers?.[0]?.price ?? item.base_price), locale) },
      { field: 'variants', value: extras.join('\n') },
      { field: 'category', value: item.categories?.name ?? '' },
      { field: 'type', value: item.product_type ? t(`catalogue.submission.types.${item.product_type}`, item.product_type) : '' },
      { field: 'availability', value: item.requires_booking
        ? t('catalogue.submission.capacity', { count: item.default_capacity ?? 0 })
        : item.product_type === 'digital' ? item.digital_asset_name ?? '' : t('catalogue.submission.stock', { count: stock }) },
      { field: 'tags', value: (item.tags ?? []).filter((tag) => tag !== 'featured').join(', ') },
    ];
  }

  function outletFacts(): Fact[] {
    const hours = item.operating_hours ?? {};
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
    const lines = OPERATING_HOUR_WEEKDAYS.flatMap((day, index) => {
      const value = hours[day];
      if (!value) return [];
      const periods = value.periods?.length ? value.periods : [value];
      const text = value.closed ? t('catalogue.submission.closed') : value.allDay ? '24 h' : periods.filter((period) => period.open && period.close).map((period) => `${period.open}–${period.close}`).join(', ');
      // 4 January 1970 was a Sunday, the first day in OPERATING_HOUR_WEEKDAYS.
      return text ? [`${weekday.format(new Date(Date.UTC(1970, 0, 4 + index)))} ${text}`] : [];
    });
    return [
      { field: 'address', value: [item.address, item.postcode, item.city, item.state].filter(Boolean).join(', ') },
      { field: 'phone', value: item.phone ?? '' },
      { field: 'hours', value: lines.join('\n') },
    ];
  }

  function voucherFacts(): Fact[] {
    const discount = item.voucher_type === 'bogo'
      ? t('catalogue.submission.bogo', { buy: item.buy_quantity ?? 0, free: item.free_quantity ?? 0 })
      : ['percent', 'percentage'].includes(item.voucher_type ?? '') ? `${Number(item.discount_value)}%` : formatMYR(Number(item.discount_value), locale);
    const dates = [item.valid_from, item.valid_until].map((date) => (date ? formatDate(date, locale) : '…'));
    return [
      { field: 'code', value: item.code ?? '' },
      { field: 'discount', value: discount },
      { field: 'minimumSpend', value: Number(item.min_spend) > 0 ? formatMYR(Number(item.min_spend), locale) : '' },
      { field: 'validity', value: item.valid_from || item.valid_until ? dates.join(' – ') : '' },
      { field: 'usageLimit', value: item.max_uses ? String(item.max_uses) : '' },
      { field: 'perCustomer', value: item.per_customer_limit ? String(item.per_customer_limit) : '' },
      { field: 'listing', value: item.products?.name ?? '' },
    ];
  }

  return (
    <div className="space-y-3">
      <div className="space-y-4 rounded-xl bg-muted p-4">
        {images.length > 0 ? (
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {images.map((url, index) => (
              <li key={url} className="shrink-0">
                <a href={url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  {/* eslint-disable-next-line @next/next/no-img-element -- submitted photos are shown to staff as uploaded */}
                  <img src={url} alt={t('catalogue.submission.photo', { number: index + 1 })} className="h-32 w-40 object-cover" />
                </a>
              </li>
            ))}
          </ul>
        ) : entityType !== 'voucher' && <p className="font-medium text-amber-800 dark:text-amber-300">{t('catalogue.submission.noPhotos')}</p>}
        {entityType === 'product' && (
          item.description
            ? <p className="max-h-48 overflow-y-auto whitespace-pre-line break-words text-foreground">{item.description}</p>
            : <p className="font-medium text-amber-800 dark:text-amber-300">{t('catalogue.submission.noDescription')}</p>
        )}
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {facts.map((fact) => (
            <div key={fact.field} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{t(`catalogue.submission.fields.${fact.field}`)}</dt>
              <dd className="mt-0.5 whitespace-pre-line break-words font-medium tabular-nums text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {similar !== undefined && <SimilarListings listings={similar} />}
    </div>
  );
}
