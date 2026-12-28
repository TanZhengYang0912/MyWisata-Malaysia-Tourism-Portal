'use client';

import { useTranslation } from 'react-i18next';
import { StatusBadge } from '@/components/shared/status-badge';
import type { SimilarListing } from '@/lib/vendor/similar-listings';

/** A hint for the reviewer. It never blocks a decision. */
export function SimilarListings({ listings }: { listings: SimilarListing[] | null }) {
  const { t } = useTranslation('admin');
  return (
    <section aria-labelledby="similar-listings-title" className="rounded-xl bg-muted p-4">
      <h3 id="similar-listings-title" className="font-semibold text-foreground">{t('catalogue.similar.title')}</h3>
      {!listings ? (
        <p className="mt-1 text-muted-foreground">{t('catalogue.similar.failed')}</p>
      ) : listings.length === 0 ? (
        <p className="mt-1 text-muted-foreground">{t('catalogue.similar.none')}</p>
      ) : (
        <>
          <p className="mt-1 text-xs text-muted-foreground">{t('catalogue.similar.hint')}</p>
          <ul className="mt-2 divide-y divide-border">
            {listings.map((listing) => (
              <li key={listing.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 last:pb-0">
                <div className="min-w-0">
                  <p className="break-words font-medium text-foreground">{listing.name}</p>
                  <p className="break-all text-xs text-muted-foreground">{listing.display_id || listing.id}</p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={listing.review_status === 'approved' ? listing.status : listing.review_status} />
                  <span className="tabular-nums text-foreground">{t('catalogue.similar.score', { percent: Math.round(listing.score * 100) })}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
