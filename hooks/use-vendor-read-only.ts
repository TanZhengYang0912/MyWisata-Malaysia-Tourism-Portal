'use client';

import { useAuth } from '@/hooks/use-auth';

/**
 * True for the owner of a suspended shop: they see every page and hand over paid orders, but add, edit,
 * sell and message nothing. The server already refuses those writes; this only hides their controls.
 */
export function useVendorReadOnly(): boolean {
  const { user, isVendorOwner, isEventVendor } = useAuth();
  return (isVendorOwner || isEventVendor) && user?.activeVendorStatus === 'suspended';
}
