'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import { canAccessCustomerPortal, getRoleHomePath, isInternalStaff as hasInternalStaffRole } from '@/lib/auth/role-helpers';
import type { Role } from '@/backend/core/types';

const OUTLET_MANAGER_PATHS = [
  '/vendor/dashboard',
  '/vendor/outlets',
  '/vendor/products',
  '/vendor/bookings',
  '/vendor/scanner',
  '/vendor/vouchers',
  '/vendor/orders',
  '/vendor/inbox',
  '/vendor/announcements',
  '/vendor/analytics',
];

// Event vendors sell only at events: event registration, invitations and payouts.
const EVENT_VENDOR_PATHS = [
  '/vendor/events',
  '/vendor/event-orders',
  '/vendor/scanner',
  '/vendor/announcements',
  '/vendor/wallet',
  '/vendor/suspension',
];

/** Open to everyone in the portal; the picker decides where they go next. */
const CHOOSE_PATH = '/vendor/choose';
const STUDIO_PATH = '/vendor/outlets/studio';

const onPath = (pathname: string, paths: string[]) => paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

function isAllowedOnVendorPath(
  pathname: string,
  roles: readonly Role[],
  vendorKind?: 'shop' | 'event' | null,
): boolean {
  if (hasInternalStaffRole(roles)) return false;
  if (pathname === CHOOSE_PATH) return true;
  const isEventVendor = roles.includes('event_vendor') || vendorKind === 'event';
  const isVendorOwner = roles.includes('vendor_owner');
  const isOutletManager = roles.includes('outlet_manager');
  return isEventVendor
    ? onPath(pathname, EVENT_VENDOR_PATHS)
    : isVendorOwner || (isOutletManager && onPath(pathname, OUTLET_MANAGER_PATHS));
}

function redirectDestinationForDenied(
  pathname: string,
  roles: readonly Role[],
  vendorKind?: 'shop' | 'event' | null,
): string {
  const internalStaff = hasInternalStaffRole(roles);
  const isEventVendor = !internalStaff && (roles.includes('event_vendor') || vendorKind === 'event');
  const isVendor = !internalStaff && (roles.includes('vendor_owner') || roles.includes('outlet_manager') || isEventVendor);
  const isScannerRoute = pathname === '/vendor/scanner' || pathname.startsWith('/vendor/scanner/');
  if (!isVendor) {
    return canAccessCustomerPortal(roles) ? '/customer' : getRoleHomePath(roles);
  }
  if (isEventVendor) return '/vendor/events';
  return isScannerRoute ? '/vendor/outlets' : '/vendor/dashboard';
}

export default function VendorAccessGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useTranslation('vendor');
  const { loading, user, isVendor, isVendorOwner, isOutletManager, isEventVendor, isInternalStaff, workspaces, workspaceChoiceNeeded, vendorHomeHref, revalidateUser } = useAuth();
  const mountedRef = useRef(true);
  const revalidatingRef = useRef(false);
  const revalidatedUserIdRef = useRef<string | null>(null);
  const [revalidating, setRevalidating] = useState(false);

  const choosing = pathname === CHOOSE_PATH;
  const suspendedOwner = (isVendorOwner || isEventVendor) && user?.activeVendorStatus === 'suspended';
  // Where someone has to go before this page: the picker, or away from a page that is not for them.
  const detour = loading || !user || isInternalStaff || !isVendor ? null
    : choosing ? (workspaces.length > 1 ? null : vendorHomeHref)
      : workspaceChoiceNeeded ? CHOOSE_PATH
        : suspendedOwner && pathname.startsWith(STUDIO_PATH) ? '/vendor/outlets' : null;

  const allowed = !isInternalStaff && (
    choosing ? isVendor : isEventVendor
      ? onPath(pathname, EVENT_VENDOR_PATHS)
      : isVendorOwner || (isOutletManager && onPath(pathname, OUTLET_MANAGER_PATHS))
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!detour) return;
    router.replace(detour === CHOOSE_PATH ? `${CHOOSE_PATH}?next=${encodeURIComponent(pathname + window.location.search)}` : detour);
  }, [detour, pathname, router]);

  useEffect(() => {
    if (!user || allowed) {
      revalidatedUserIdRef.current = null;
    }
  }, [allowed, user]);

  useEffect(() => {
    if (loading || allowed || detour || revalidatingRef.current) return;

    if (!user) {
      router.replace('/login');
      return;
    }

    if (isInternalStaff) {
      router.replace(redirectDestinationForDenied(pathname, user.roles as Role[], user.vendorKind));
      return;
    }

    // One-shot silent revalidation per signed-in user prevents bouncing freshly
    // approved vendors or accepted outlet managers who still hold stale client roles,
    // while guaranteeing pure customers never enter a refresh loop.
    if (!isVendor && revalidatedUserIdRef.current !== user.id) {
      const targetUserId = user.id;
      revalidatedUserIdRef.current = targetUserId;
      revalidatingRef.current = true;
      setRevalidating(true);
      void revalidateUser()
        .then((snapshot) => {
          if (!mountedRef.current || revalidatedUserIdRef.current !== targetUserId) return;
          if (!snapshot.user) {
            router.replace('/login');
            return;
          }
          if (!isAllowedOnVendorPath(pathname, snapshot.roles, snapshot.vendorKind)) {
            router.replace(redirectDestinationForDenied(pathname, snapshot.roles, snapshot.vendorKind));
          }
        })
        .finally(() => {
          revalidatingRef.current = false;
          if (mountedRef.current) setRevalidating(false);
        });
      return;
    }

    router.replace(redirectDestinationForDenied(pathname, user.roles as Role[], user.vendorKind));
  }, [allowed, detour, isInternalStaff, isVendor, loading, pathname, revalidateUser, router, user]);

  if (loading || revalidating || !user || !allowed || detour) return null;
  if (choosing) return children;
  if (suspendedOwner) {
    return (
      <>
        <div role="status" className="mb-5 flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <p>{t('shell.suspended.owner')}</p>
          {pathname !== '/vendor/suspension' && <Link href="/vendor/suspension" className="inline-flex min-h-11 shrink-0 items-center font-semibold underline underline-offset-4 sm:min-h-0">{t('shell.suspended.appeal')}</Link>}
        </div>
        {children}
      </>
    );
  }
  if (user.activeVendorStatus !== 'approved') {
    return (
      <section role="alert" className="mx-auto mt-10 max-w-xl rounded-[20px] border border-amber-200 bg-amber-50 p-6 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100 sm:p-8">
        <h1 className="text-xl font-semibold tracking-[-0.02em]">{t('shell.suspended.title')}</h1>
        <p className="mt-2 text-sm leading-6">{t('shell.suspended.manager')}</p>
      </section>
    );
  }
  if (!isOutletManager || isVendorOwner || !user.activeOutletClosed || pathname.startsWith(STUDIO_PATH)) return children;
  return (
    <>
      <p role="status" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
        {t('shell.outletClosed')}
      </p>
      {children}
    </>
  );
}
