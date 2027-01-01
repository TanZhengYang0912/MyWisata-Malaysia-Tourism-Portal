'use client';

import { useAuth as useProviderAuth } from '@/components/providers/auth';
import { workspaceLabel } from '@/lib/vendor/workspace-key';
import type { AuthUser } from '@/types';

export function useAuth() {
  const {
    currentUser,
    roles,
    isCustomer,
    isInternalStaff,
    vendorHomeHref,
    activeVendorId,
    activeVendorKind,
    activeOutletIds,
    activeOutletName,
    activeVendorStatus,
    activeOutletClosed,
    workspaces,
    activeWorkspaceKey,
    workspaceChoiceNeeded,
    verificationFacts,
    loading,
    refreshUser,
    revalidateUser,
  } = useProviderAuth();
  const user: AuthUser | null = currentUser ? {
    id: currentUser.id,
    email: currentUser.email,
    fullName: currentUser.name,
    avatarUrl: null,
    kycStatus: verificationFacts?.kycStatus ?? 'unverified',
    emailVerified: verificationFacts?.emailVerified ?? false,
    phoneVerified: verificationFacts?.phoneVerified ?? false,
    profileComplete: verificationFacts?.profileComplete ?? false,
    roles: roles as AuthUser['roles'],
    activeVendorId: activeVendorId ?? null,
    vendorName: currentUser.vendorName ?? null,
    vendorKind: activeVendorKind ?? currentUser.vendorKind ?? null,
    vendorLogoUrl: currentUser.vendorLogoUrl ?? null,
    activeOutletIds: activeOutletIds ?? [],
    activeOutletName,
    activeVendorStatus,
    activeOutletClosed,
  } : null;

  const isAdmin = user?.roles.includes('super_admin') ?? false;
  const isApprover = user?.roles.includes('approver') ?? false;
  const isVendorOwner = !isInternalStaff && (user?.roles.includes('vendor_owner') ?? false);
  const isOutletManager = !isInternalStaff && (user?.roles.includes('outlet_manager') ?? false);
  // Event vendors sell only at events: their own portal, never shop pages.
  const isEventVendor = !isInternalStaff && ((user?.roles.includes('event_vendor') ?? false) || activeVendorKind === 'event');
  const isVendor = isVendorOwner || isOutletManager || isEventVendor;
  const activeWorkspace = workspaces?.find(({ key }) => key === activeWorkspaceKey) ?? null;
  const isKyc = user?.kycStatus === 'approved';
  const canEarn = isKyc && !!user?.profileComplete;

  return {
    user,
    loading,
    isAdmin,
    isApprover,
    isInternalStaff,
    isCustomer,
    isVendor,
    isVendorOwner,
    isOutletManager,
    isEventVendor,
    vendorHomeHref,
    workspaces: workspaces ?? [],
    activeWorkspaceKey: activeWorkspaceKey ?? null,
    activeWorkspace,
    /** "Shop, outlet" for a person with several, who has to see which one this tab shows. */
    shopLabel: activeWorkspace && workspaces.length > 1 ? workspaceLabel(activeWorkspace) : null,
    workspaceChoiceNeeded: workspaceChoiceNeeded ?? false,
    isKyc,
    canEarn,
    refreshUser,
    revalidateUser,
  };
}
