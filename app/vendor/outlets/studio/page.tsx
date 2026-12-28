'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import OutletPageBuilder from '@/components/vendor/outlet-page-builder';
import { outletShortName } from '@/lib/outlet-display';
import { requestErrorMessage } from '@/lib/request-error-message';
import { getOutletManagerDestination, getOutletManagerEditorDestination } from '@/lib/vendor/outlet-manager-navigation';

interface StudioOutletRecord {
  id: string;
  name: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
  email?: string | null;
  operating_hours?: unknown;
  wheelchair_accessible?: boolean | null;
  pet_friendly?: boolean | null;
  isAccommodationOutlet?: boolean;
}

function StudioLoadingFallback() {
  const { t } = useTranslation('vendor');
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-[#F6F7F9] text-sm text-[#6B7280] dark:bg-background dark:text-muted-foreground">
      {t('studio.loading')}
    </div>
  );
}

function VendorOutletStudioContent() {
  const { t } = useTranslation('vendor');
  const { user, loading: authLoading, isOutletManager, isVendorOwner } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const vendorId = user?.activeVendorId;
  const requestedOutletId = searchParams.get('outletId');
  const readOnly = !(isOutletManager || isVendorOwner);
  // The shop preview is a manager page; an owner, even one who also manages an outlet, returns to the list.
  const backLabel = isOutletManager && !isVendorOwner ? 'shop' : 'outlets';

  const requestKey = vendorId ? `${vendorId}:${requestedOutletId ?? ''}` : '';
  const [outlet, setOutlet] = useState<StudioOutletRecord | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!vendorId) return;
    let active = true;

    async function loadStudioOutlet() {
      const response = await fetch(`/api/vendors/${vendorId}/outlets?page=1&pageSize=100`, {
        cache: 'no-store',
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error?.message || t('ui.outlets.loadFailed'));
      }
      const items: StudioOutletRecord[] = payload.data?.items || [];
      let matched: StudioOutletRecord | undefined = requestedOutletId
        ? items.find((item) => item.id === requestedOutletId)
        : items[0];

      // If an explicit outletId wasn't in the first 100 items, fetch it directly
      // instead of silently opening a different outlet.
      if (requestedOutletId && !matched) {
        const directRes = await fetch(
          `/api/vendors/${vendorId}/outlets/${encodeURIComponent(requestedOutletId)}`,
          { cache: 'no-store' },
        );
        const directPayload = await directRes.json().catch(() => ({}));
        if (!directRes.ok || !directPayload.data) {
          throw new Error(directPayload.error?.message || t('ui.outlets.loadFailed'));
        }
        matched = directPayload.data as StudioOutletRecord;
      }

      if (!active) return;
      if (!matched) {
        setError(t('ui.outlets.noAssignedOutlet'));
        return;
      }
      setError('');
      setOutlet(matched);
    }

    loadStudioOutlet()
      .catch((reason) => {
        if (active) {
          setError(
            requestErrorMessage(reason, t('ui.outlets.loadFailed')),
          );
        }
      })
      .finally(() => {
        if (active) setLoadedKey(requestKey);
      });

    return () => {
      active = false;
    };
  }, [requestKey, requestedOutletId, t, vendorId]);

  const loading = authLoading || (Boolean(vendorId) && loadedKey !== requestKey);

  const handleBackToShop = () => {
    if (backLabel === 'outlets') {
      router.push('/vendor/outlets');
      return;
    }
    const outletId = outlet?.id ?? requestedOutletId;
    router.push(
      outlet?.isAccommodationOutlet
        ? getOutletManagerEditorDestination(true, outletId)
        : getOutletManagerDestination(true, outletId),
    );
  };

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F6F7F9] text-sm text-[#6B7280] dark:bg-background dark:text-muted-foreground">
        {t('builder.loading')}
      </div>
    );
  }

  if (!vendorId || error || !outlet) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-[#F6F7F9] p-6 text-center dark:bg-background">
        <p className="max-w-md text-sm font-medium text-[#B91C1C] dark:text-red-300">
          {error || t('ui.outlets.noAssignedOutlet')}
        </p>
        <button
          type="button"
          onClick={handleBackToShop}
          className="vp-btn-primary inline-flex h-11 items-center px-4 text-xs font-semibold"
        >
          {backLabel === 'outlets' ? t('studio.backToOutlets') : t('studio.backToShop')}
        </button>
      </div>
    );
  }

  return (
    <OutletPageBuilder
      standalone
      readOnly={readOnly}
      canDraftWithAi={isVendorOwner}
      backLabel={backLabel}
      vendorId={vendorId}
      outletId={outlet.id}
      outletName={outletShortName(outlet.name)}
      outletAddress={outlet.address}
      outletCity={outlet.city}
      outletState={outlet.state}
      outletPhone={outlet.phone}
      outletEmail={outlet.email}
      outletOperatingHours={outlet.operating_hours}
      outletWheelchairAccessible={outlet.wheelchair_accessible}
      outletPetFriendly={outlet.pet_friendly}
      onClose={handleBackToShop}
    />
  );
}

export default function VendorOutletStudioPage() {
  return (
    <Suspense fallback={<StudioLoadingFallback />}>
      <VendorOutletStudioContent />
    </Suspense>
  );
}
