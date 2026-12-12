'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import OutletPageBuilder from '@/components/vendor/outlet-page-builder';
import { outletShortName } from '@/lib/outlet-display';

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
    <div className="flex h-screen w-screen items-center justify-center bg-[#F6F7F9] text-sm text-[#6B7280]">
      {t('studio.loading')}
    </div>
  );
}

function VendorOutletStudioContent() {
  const { t } = useTranslation('vendor');
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const vendorId = user?.activeVendorId;
  const requestedOutletId = searchParams.get('outletId');

  const requestKey = vendorId ? `${vendorId}:${requestedOutletId ?? ''}` : '';
  const [outlet, setOutlet] = useState<StudioOutletRecord | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!vendorId) return;
    let active = true;

    fetch(`/api/vendors/${vendorId}/outlets?page=1&pageSize=50`, {
      cache: 'no-store',
    })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error?.message || t('ui.outlets.loadFailed'));
        }
        const items: StudioOutletRecord[] = payload.data?.items || [];
        const matched = requestedOutletId
          ? items.find((item) => item.id === requestedOutletId) ?? items[0]
          : items[0];
        if (!active) return;
        if (!matched) {
          setError(t('ui.outlets.noAssignedOutlet'));
          return;
        }
        setError('');
        setOutlet(matched);
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error ? reason.message : t('ui.outlets.loadFailed'),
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

  const loading = !vendorId || loadedKey !== requestKey;

  const handleBackToShop = () => {
    router.push(
      outlet?.isAccommodationOutlet
        ? '/vendor/outlets?mode=shop&edit=1'
        : '/vendor/outlets?mode=shop',
    );
  };

  if (loading || !vendorId) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F6F7F9] text-sm text-[#6B7280]">
        {t('builder.loading')}
      </div>
    );
  }

  if (error || !outlet) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-[#F6F7F9] p-6 text-center">
        <p className="max-w-md text-sm font-medium text-[#B91C1C]">
          {error || t('ui.outlets.noAssignedOutlet')}
        </p>
        <button
          type="button"
          onClick={handleBackToShop}
          className="vp-btn-primary inline-flex h-9 items-center px-4 text-xs font-semibold"
        >
          {t('studio.backToShop')}
        </button>
      </div>
    );
  }

  return (
    <OutletPageBuilder
      standalone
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
