'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ListingChanges } from '@/components/shared/listing-changes';
import { StatusBadge } from '@/components/vendor/status-badge';
import { Button } from '@/components/ui/button';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import { requestErrorMessage } from '@/lib/request-error-message';
import { isOpenListingVersion, type ListingVersion } from '@/lib/vendor/listing-version';

/** Shown next to the listing's own status, which stays Active while its update is reviewed. */
export function ListingUpdateBadge({ update }: { update?: ListingVersion | null }) {
  const { t } = useTranslation('vendor');
  if (!update || !isOpenListingVersion(update)) return null;
  return <StatusBadge status={update.status} label={t(`listingUpdate.status.${update.status}`)} />;
}

/** The shop's own view of the change that waits beside the approved listing. */
export function ListingUpdatePanel({ vendorId, product, update, canEdit, onEdit, onWithdrawn }: {
  vendorId: string;
  product: Record<string, unknown> & { id: string; sold_elsewhere?: boolean };
  update: ListingVersion;
  canEdit: boolean;
  onEdit: () => void;
  onWithdrawn: () => void;
}) {
  const { t } = useTranslation('vendor');
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();
  const [withdrawing, setWithdrawing] = useState(false);
  const isOpen = isOpenListingVersion(update);

  async function withdraw() {
    if (!await confirm(t('listingUpdate.withdrawConfirm'), { confirmLabel: t('listingUpdate.withdraw') })) return;
    setWithdrawing(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${product.id}/version?${new URLSearchParams({ expectedVersion: update.updated_at })}`, { method: 'DELETE' });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || t('listingUpdate.withdrawFailed'));
      showFeedback('success', t('listingUpdate.withdrawn'));
    } catch (error) {
      showFeedback('error', requestErrorMessage(error, t('listingUpdate.withdrawFailed')));
    } finally {
      setWithdrawing(false);
      // After a refusal the update was decided or changed meanwhile, so the page reloads either way.
      onWithdrawn();
    }
  }

  return (
    <section aria-labelledby="listing-update-title" className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="listing-update-title" className="text-base font-semibold tracking-[-0.01em] text-foreground">{t('listingUpdate.title')}</h2>
        <StatusBadge status={update.status} label={t(`listingUpdate.status.${update.status}`)} />
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">{t(`listingUpdate.description.${update.status}`)}</p>
      {update.review_note && update.status !== 'pending_review' && (
        <p className="mt-2 whitespace-pre-line break-words text-sm text-amber-800 dark:text-amber-300">{t('ui.products.reviewNote', { note: update.review_note })}</p>
      )}
      {isOpen && (
        <>
          <div className="mt-4">
            <ListingChanges
              live={product}
              proposed={update.proposed}
              productTypeLabel={(value) => t(`productForm.types.${value}`, value)}
              typeSlugLabel={(value) => t(`taxonomy.productTypes.options.${value}`, value)}
            />
          </div>
          {canEdit && !product.sold_elsewhere && (
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Button type="button" onClick={onEdit} disabled={withdrawing} className="h-10 rounded-full px-4 text-sm font-semibold">{t('listingUpdate.edit')}</Button>
              <Button type="button" variant="outline" onClick={() => void withdraw()} disabled={withdrawing} className="h-10 rounded-full px-4 text-sm font-semibold">
                {t(withdrawing ? 'listingUpdate.withdrawing' : 'listingUpdate.withdraw')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
