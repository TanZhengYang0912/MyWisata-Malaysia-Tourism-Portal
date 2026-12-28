import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { staffAssurance } from '@/lib/auth/staff-assurance';
import { staffPasskeyEnforcementEnabled } from '@/lib/auth/staff-passkey-config';
import { staffMfaRequiredForSession } from '@/lib/auth/staff-mfa';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { AuthUser } from '@/types';
import type { RoleName } from '@/lib/constants';
import { resolveServerCustomerCapabilities } from '@/lib/auth/customer-capabilities.server';
import type { VerificationFacts } from '@/lib/entitlements/types';
import { computeProfileVerification } from '@/lib/verification/eligibility';
import { isStaffPermissionKey, parseStaffModules, usableStaffModules, type StaffModule, type StaffPermissionKey } from '@/lib/staff-permissions/types';
import { vendorImageUrl } from '@/lib/storage/vendor-image';

export const dynamic = 'force-dynamic';

type RoleRow = {
  vendor_id: string | null;
  outlet_id: string | null;
  roles?: { name: RoleName } | { name: RoleName }[] | null;
  outlets?: { vendor_id: string | null; name?: string | null } | { vendor_id: string | null; name?: string | null }[] | null;
};

type ManagerAssignmentRow = {
  outlet_id: string;
  outlets?: { vendor_id: string | null; name?: string | null; status?: string | null } | { vendor_id: string | null; name?: string | null; status?: string | null }[] | null;
};

type ProfileRow = {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  kyc_status: string | null;
  tier: string | null;
  email_verified_at: string | null;
  phone_verified_at: string | null;
  profile_completed_at: string | null;
  city: string | null;
  country: string | null;
  preferred_locale: string | null;
  phone: string | null;
  status: string | null;
};

export async function GET() {
  const supabase = await createClient();
  const { data: { user: authUser } } = await supabase.auth.getUser();
  if (!authUser) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });

  const [{ data: profile, error: profileError }, { data: roleRows, error: rolesError }, { data: managerRows, error: managerError }] = await Promise.all([
    supabase.from('users').select('id,email,full_name,avatar_url,bio,kyc_status,tier,email_verified_at,phone_verified_at,profile_completed_at,city,country,preferred_locale,phone,status').eq('id', authUser.id).maybeSingle(),
    supabase.from('user_roles').select('vendor_id,outlet_id,roles(name),outlets(vendor_id,name)').eq('user_id', authUser.id),
    supabase.from('outlet_managers').select('outlet_id,outlets(vendor_id,name,status)').eq('user_id', authUser.id),
  ]);
  if (profileError || rolesError || managerError) {
    console.error('[auth/me] account bootstrap query failed', {
      profile: Boolean(profileError), roles: Boolean(rolesError), managers: Boolean(managerError),
    });
    return NextResponse.json({ error: 'Unable to load account details right now. Please retry.' }, { status: 503 });
  }

  const profileRow = profile as ProfileRow | null;
  if (!profileRow) return NextResponse.json({ error: 'Profile unavailable' }, { status: 500 });
  const rows = (roleRows || []) as RoleRow[];
  const roles = rows.map((row) => {
    const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
    return role?.name;
  }).filter((role): role is RoleName => Boolean(role));
  if (roles.length === 0) {
    return NextResponse.json({ error: 'Role assignment pending' }, { status: 403 });
  }
  const capabilitiesPromise = resolveServerCustomerCapabilities(authUser.id);
  let staffRoleNames: string[] = [];
  let staffPermissionKeys: StaffPermissionKey[] = [];
  let staffModules: StaffModule[] = [];
  let staffPermissionExpiresAt: string | null = null;
  let staffVerified = false;
  let staffMfaRequired = false;
  const staffPasskeyRequired = staffPasskeyEnforcementEnabled();
  if (roles.some((role) => ['admin', 'approver', 'staff', 'super_admin'].includes(role))) {
    try { staffMfaRequired = await staffMfaRequiredForSession(supabase, authUser.id); }
    catch { return NextResponse.json({ error: 'Staff authentication unavailable' }, { status: 503 }); }
    if (staffPasskeyRequired) {
      try { staffVerified = (await staffAssurance(supabase)).verified; }
      catch { return NextResponse.json({ error: 'Staff verification unavailable' }, { status: 503 }); }
    }
    const { data: staffAccess, error: staffAccessError } = await supabase.rpc('get_my_staff_access');
    if (staffAccessError) return NextResponse.json({ error: 'Staff access unavailable' }, { status: 503 });
    const access = staffAccess && typeof staffAccess === 'object' ? staffAccess as Record<string, unknown> : {};
    staffRoleNames = Array.isArray(access.roleNames)
      ? access.roleNames.filter((name): name is string => typeof name === 'string')
      : [];
    staffPermissionKeys = Array.isArray(access.permissionKeys)
      ? access.permissionKeys.filter((key): key is StaffPermissionKey => typeof key === 'string' && isStaffPermissionKey(key))
      : [];
    const listedModules = parseStaffModules(access.modules);
    const awaitingVerification = staffMfaRequired || (staffPasskeyRequired && !staffVerified);
    staffModules = awaitingVerification ? listedModules : usableStaffModules(listedModules, staffPermissionKeys);
    const jitExpiresAt = access.jitExpiresAt;
    if (typeof jitExpiresAt === 'string' && Number.isFinite(Date.parse(jitExpiresAt))) {
      staffPermissionExpiresAt = jitExpiresAt;
    }
  }
  const managerAssignments = (managerRows || []) as ManagerAssignmentRow[];
  const vendorIds = [...new Set([
    ...rows.flatMap((row) => {
      const outlet = Array.isArray(row.outlets) ? row.outlets[0] : row.outlets;
      return [row.vendor_id, outlet?.vendor_id];
    }),
    ...managerAssignments.map((row) => {
      const outlet = Array.isArray(row.outlets) ? row.outlets[0] : row.outlets;
      return outlet?.vendor_id;
    }),
  ].filter((id): id is string => Boolean(id)))];
  const activeVendorId = vendorIds[0] || null;
  let activeVendorName: string | null = null;
  let activeVendorKind: 'shop' | 'event' | null = null;
  let activeVendorSuspended = false;
  let activeVendorLogoUrl: string | null = null;
  if (activeVendorId) {
    const { data: activeVendor, error: activeVendorError } = await supabase
      .from('vendors')
      .select('name, kind, logo_url, status')
      .eq('id', activeVendorId)
      .maybeSingle();
    if (activeVendorError) {
      console.error('[auth/me] active vendor lookup failed', { vendorId: activeVendorId });
      return NextResponse.json({ error: 'Unable to load account details right now. Please retry.' }, { status: 503 });
    }
    if (roles.some((role) => role === 'vendor_owner' || role === 'event_vendor')) {
      activeVendorName = activeVendor?.name || null;
    }
    // Outlet managers can only read an approved vendor, so no row means the same to them.
    activeVendorSuspended = activeVendor?.status !== 'approved';
    activeVendorKind = activeVendor?.kind === 'event' ? 'event' : activeVendor?.kind === 'shop' ? 'shop' : null;
    const rawLogoUrl = activeVendor?.logo_url?.trim() || null;
    activeVendorLogoUrl = rawLogoUrl ? vendorImageUrl(rawLogoUrl) : null;
  }
  // Every vendor route checks one vendor, so an outlet of another vendor would only be refused there.
  const assignedOutlets = managerAssignments
    .map((row) => ({ id: row.outlet_id, outlet: Array.isArray(row.outlets) ? row.outlets[0] : row.outlets }))
    .filter(({ outlet }) => !outlet?.vendor_id || outlet.vendor_id === activeVendorId);
  const profileVerification = computeProfileVerification({
    fullName: profileRow.full_name,
    avatarUrl: profileRow.avatar_url,
    bio: profileRow.bio,
    profileCompletedAt: profileRow.profile_completed_at,
    city: profileRow.city,
    country: profileRow.country,
  });
  const verificationFacts: VerificationFacts = {
    emailVerified: Boolean(profileRow.email_verified_at),
    phoneVerified: Boolean(profileRow.phone_verified_at),
    profileComplete: Boolean(profileRow.profile_completed_at) && profileVerification.complete,
    kycStatus: profileRow.kyc_status === 'pending' || profileRow.kyc_status === 'approved' || profileRow.kyc_status === 'rejected'
      ? profileRow.kyc_status
      : 'unverified',
    accountStatus: profileRow.status === 'active' || profileRow.status === 'deleted'
      ? profileRow.status
      : 'suspended',
    roles,
  };
  const capabilities = await capabilitiesPromise;
  const entitlementGeneration = Math.max(
    0,
    ...Object.values(capabilities).map((decision) => decision.entitlementGeneration ?? 0),
  );

  return NextResponse.json({
    user: {
      id: authUser.id,
      email: authUser.email || profileRow?.email || '',
      fullName: profileRow?.full_name || null,
      avatarUrl: profileRow?.avatar_url || null,
      kycStatus: verificationFacts.kycStatus,
      tier: profileRow?.tier || 'email_unverified',
      emailVerified: verificationFacts.emailVerified,
      phoneVerified: verificationFacts.phoneVerified,
      profileComplete: verificationFacts.profileComplete,
      verificationFacts,
      roles,
      activeVendorId,
      activeVendorName,
      activeVendorKind,
      activeVendorSuspended,
      activeVendorLogoUrl,
      activeOutletIds: [...new Set(assignedOutlets.map(({ id }) => id))],
      // One name would be wrong for a manager of several outlets.
      activeOutletName: assignedOutlets.length === 1 ? assignedOutlets[0].outlet?.name || null : null,
      activeOutletClosed: assignedOutlets.length > 0 && assignedOutlets.every(({ outlet }) => outlet?.status === 'closed'),
      city: profileRow?.city || null,
      country: profileRow?.country || null,
      preferredLocale: profileRow?.preferred_locale || null,
      phone: profileRow?.phone || null,
      status: verificationFacts.accountStatus,
      capabilities,
      entitlementGeneration,
      staffRoleNames,
      staffPermissionKeys,
      staffModules,
      staffPermissionExpiresAt,
      staffVerified,
      staffPasskeyRequired,
      staffMfaRequired,
    },
  });
}
