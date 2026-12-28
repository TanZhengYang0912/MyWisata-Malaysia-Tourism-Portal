'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { formatMYR } from '@/lib/i18n/format';
import { requestErrorMessage } from '@/lib/request-error-message';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';

export interface RegistrationListing {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  productId: string | null;
  itemKind: 'product' | 'service';
  dailyQuantity: number;
  active: boolean;
}

interface Props {
  vendorId: string;
  listings: RegistrationListing[];
  onSaved: () => Promise<void>;
}

/**
 * Daily quantity and on/off controls for listings on a pending or approved stall.
 * Price is fixed once submitted; changing it needs a resubmission.
 */
export function EventListingsManager({ vendorId, listings, onSaved }: Props) {
  const { t } = useTranslation('vendor');
  const readOnly = useVendorReadOnly();
  const { showFeedback } = useActionFeedback();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  async function save(listing: RegistrationListing, patch: { dailyQuantity?: number; active?: boolean }) {
    const dailyQuantity = patch.dailyQuantity ?? listing.dailyQuantity;
    if (!Number.isInteger(dailyQuantity) || dailyQuantity < 0 || dailyQuantity > 10000) {
      showFeedback('error', t('ui.events.listing.quantityInvalid'));
      return;
    }
    setSavingId(listing.id);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/campaign-listings/${listing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyQuantity, active: patch.active ?? listing.active }),
      });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? t('ui.events.listing.saveError'));
      showFeedback('success', t('ui.events.listing.saved'));
      if (patch.dailyQuantity !== undefined) {
        setQuantities((prev) => {
          const next = { ...prev };
          delete next[listing.id];
          return next;
        });
      }
      await onSaved();
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.events.listing.saveError')));
    } finally {
      setSavingId(null);
    }
  }

  if (listings.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {t('ui.events.listing.empty')}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 pb-1">
        <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {t('ui.events.listing.manageTitle')}
        </h3>
      </div>

      <ul className="divide-y divide-border/60">
        {listings.map((listing) => {
          const draft = quantities[listing.id];
          const hasDraftChange = draft !== undefined && draft.trim() !== String(listing.dailyQuantity);
          const busy = savingId === listing.id;
          return (
            <li
              key={listing.id}
              className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between sm:gap-5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {listing.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={listing.imageUrl}
                    alt=""
                    className={`size-10 shrink-0 rounded-xl object-cover ${listing.active ? '' : 'opacity-50 grayscale'}`}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      listing.active
                        ? 'truncate text-sm font-semibold text-foreground'
                        : 'truncate text-sm font-medium text-muted-foreground line-through'
                    }
                  >
                    {listing.name}
                  </p>
                  <p className="mt-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                    {listing.price === 0 ? t('ui.events.listing.free') : formatMYR(listing.price)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 sm:shrink-0 sm:justify-end">
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <span className="whitespace-nowrap">{t('ui.events.listing.perDay')}</span>
                    <Input
                      type="number"
                      min={0}
                      max={10000}
                      step={1}
                      disabled={readOnly}
                      value={draft ?? String(listing.dailyQuantity)}
                      onChange={(e) => setQuantities((prev) => ({ ...prev, [listing.id]: e.target.value }))}
                      className="h-9 w-22 rounded-lg border-border/75 bg-background/75 px-2.5 text-right text-sm font-semibold tabular-nums text-foreground shadow-none transition-colors hover:border-border focus-visible:border-primary focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-primary/20 dark:bg-white/[0.04]"
                      aria-label={t('ui.events.listing.perDayFor', { name: listing.name })}
                    />
                  </label>
                  {hasDraftChange && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      className="h-9 rounded-full px-3.5"
                      onClick={() => void save(listing, { dailyQuantity: draft.trim() === '' ? Number.NaN : Number(draft) })}
                    >
                      {t('ui.events.listing.save')}
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2.5 pl-1">
                  <span className="w-12 text-right text-xs font-medium text-muted-foreground">
                    {listing.active ? t('ui.events.listing.activeLabel') : t('ui.events.listing.pausedLabel')}
                  </span>
                  <Switch
                    checked={listing.active}
                    disabled={busy || readOnly}
                    onCheckedChange={(checked) => void save(listing, { active: checked })}
                    aria-label={t('ui.events.listing.toggleAria', { name: listing.name })}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
