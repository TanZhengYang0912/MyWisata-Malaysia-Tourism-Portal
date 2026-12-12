'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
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
];

const onPath = (pathname: string, paths: string[]) => paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

function isAllowedOnVendorPath(
  pathname: string,
  roles: readonly Role[],
  vendorKind?: 'shop' | 'event' | null,
): boolean {
  if (hasInternalStaffRole(roles)) return false;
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
  const { loading, user, isVendor, isVendorOwner, isOutletManager, isEventVendor, isInternalStaff, revalidateUser } = useAuth();
  const mountedRef = useRef(true);
  const revalidatingRef = useRef(false);
  const revalidatedUserIdRef = useRef<string | null>(null);
  const [revalidating, setRevalidating] = useState(false);

  const allowed = !isInternalStaff && (
    isEventVendor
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
    if (!user || allowed) {
      revalidatedUserIdRef.current = null;
    }
  }, [allowed, user]);

  useEffect(() => {
    if (loading || allowed || revalidatingRef.current) return;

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
  }, [allowed, isInternalStaff, isVendor, loading, pathname, revalidateUser, router, user]);

  if (loading || revalidating || !user || !allowed) return null;
  return children;
}
