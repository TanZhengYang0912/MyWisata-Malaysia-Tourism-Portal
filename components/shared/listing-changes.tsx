'use client';

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { productImageUrl } from '@/lib/storage/product-image';

type Listing = Record<string, unknown>;

/** One row each, in the order a customer meets them on the listing page. */
const FIELDS = [
  'name', 'cover_url', 'gallery', 'description', 'category_id', 'type_slugs', 'tags', 'product_type', 'requires_booking', 'default_capacity',
  'ticket_entry_policy', 'ticket_entry_limit', 'ticket_validity_days', 'digital_asset_url',
] as const;
type Field = (typeof FIELDS)[number];

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

function Photo({ url, alt }: { url: string; alt: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-primary">
      {/* eslint-disable-next-line @next/next/no-img-element -- photos are shown as uploaded */}
      <img src={url} alt={alt} className="h-24 w-32 object-cover" />
    </a>
  );
}

/** The changed fields of a listing update: what customers see now next to what is proposed. */
export function ListingChanges({ live, proposed, productTypeLabel, typeSlugLabel }: {
  live: Listing;
  proposed: Listing;
  productTypeLabel: (value: string) => string;
  typeSlugLabel: (value: string) => string;
}) {
  const { t } = useTranslation('common');
  const labels = { live: t('listingChanges.live'), proposed: t('listingChanges.proposed') };

  function display(field: Field, listing: Listing, isLive: boolean): ReactNode {
    const value = listing[field];
    switch (field) {
      case 'cover_url': {
        const url = productImageUrl(text(value) || null);
        return url && <Photo url={url} alt={`${t('listingChanges.fields.cover_url')}, ${isLive ? labels.live : labels.proposed}`} />;
      }
      case 'gallery': {
        // Photos are only ever added.
        if (isLive) return null;
        return (
          <span className="flex flex-wrap gap-2">
            {((value ?? []) as { url: string }[]).map(({ url }, index) => (
              <Photo key={url} url={productImageUrl(url) ?? url} alt={t('listingChanges.photo', { number: index + 1 })} />
            ))}
          </span>
        );
      }
      case 'category_id': return text((listing.categories as { name?: string } | null | undefined)?.name);
      case 'type_slugs': return ((value ?? []) as string[]).map(typeSlugLabel).join(', ');
      case 'tags': return ((value ?? []) as string[]).filter((tag) => tag !== 'featured').join(', ');
      case 'product_type': return value ? productTypeLabel(text(value)) : '';
      case 'requires_booking': return t(value ? 'listingChanges.yes' : 'listingChanges.no');
      case 'ticket_entry_policy': return value ? t(`listingChanges.entryPolicies.${text(value)}`) : '';
      // The address says little to a reader, so the file name is shown when there is one.
      case 'digital_asset_url': {
        const url = text(value);
        if (!url) return null;
        const isSafe = /^https?:\/\//i.test(url);
        const name = text(listing.digital_asset_name) || url;
        return isSafe ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{name}</a> : name;
      }
      default: return text(value);
    }
  }

  const next: Listing = { ...live, ...proposed };
  // Types follow a new category even when both lists are the same.
  const changed = FIELDS.filter((field) => (field in proposed || (field === 'digital_asset_url' && 'digital_asset_name' in proposed))
    && (field !== 'type_slugs' || JSON.stringify(proposed[field]) !== JSON.stringify(live[field] ?? [])));

  return (
    <dl className="divide-y divide-border">
      {changed.map((field) => (
        <div key={field} className="py-3 first:pt-0 last:pb-0">
          <dt className="text-xs font-semibold text-foreground">{t(`listingChanges.fields.${field}`)}</dt>
          <dd className={field === 'gallery' ? 'mt-1.5' : 'mt-1.5 grid gap-3 sm:grid-cols-2 sm:gap-5'}>
            {field === 'gallery' ? display(field, next, false) : [live, next].map((listing) => {
              const isLive = listing === live;
              return (
                <div key={isLive ? 'live' : 'proposed'} className="min-w-0">
                  <p className="text-xs text-muted-foreground">{isLive ? labels.live : labels.proposed}</p>
                  <div className={`mt-0.5 max-h-48 overflow-y-auto whitespace-pre-line break-words text-sm ${isLive ? 'text-muted-foreground' : 'font-medium text-foreground'}`}>
                    {display(field, listing, isLive) || t('listingChanges.empty')}
                  </div>
                </div>
              );
            })}
          </dd>
        </div>
      ))}
    </dl>
  );
}
