import { type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, databaseUuidSchema } from '@/lib/validation/schemas';
import { activeEventStaffLocationIds } from '@/lib/events/event-staff';
import { vendorNotApproved } from '@/lib/vendor/approval-gate';
import { getRequestShop } from '@/lib/vendor/workspace';

export type VendorRole = 'vendor_owner' | 'outlet_manager' | 'event_staff';

export interface VendorAuthorizationOptions {
  /**
   * Event vendors (vendors.kind = 'event') sell only at events. Every vendor
   * route rejects them unless it opts in here; the allowlist is pinned by
   * app/api/__tests__/event-vendor-access.contract.test.ts.
   */
  allowEventVendor?: boolean;
  /** Require an approved merchant before exposing operational data or mutations. */
  requireApproved?: boolean;
  /**
   * The owner of a suspended vendor may view the account and complete orders
   * customers already paid for, or leave an event. Handlers for those opt in here;
   * the allowlist is pinned by app/api/__tests__/event-vendor-access.contract.test.ts.
   * With requireApproved, approved and suspended owners pass. Managers and
   * event staff of a suspended vendor are always refused.
   */
  allowSuspended?: boolean;
  /**
   * Event staff (event_staff_members) may scan one vendor's event pickups at their stalls.
   * Only the scanner resolve and fulfil-event-pickup routes opt in; the
   * allowlist is pinned by app/api/__tests__/event-staff-access.contract.test.ts.
   */
  allowEventStaff?: boolean;
  /**
   * Skip fetching the owner's outlet IDs on routes that only verify vendor-level
   * ownership (e.g. event poster uploads), saving a sequential database round trip.
   * Defaults to true.
   */
  includeOutlets?: boolean;
}

const EVENT_VENDOR_FORBIDDEN = () => apiFail('EVENT_VENDOR_FORBIDDEN', 'This feature is not available to event vendors', 403);
const VENDOR_SUSPENDED = () => apiFail('VENDOR_SUSPENDED', 'This vendor account is suspended. You can still view it and complete orders customers have already paid for.', 403);

function authDbFail(context: string, error: { message?: string } | Error | null | undefined) {
  console.error(`[vendor-auth] ${context}:`, error?.message ?? error);
  return apiFail('DB_ERROR', 'Unable to verify merchant access', 500);
}

export interface VendorAccess {
  userId: string;
  vendorId: string;
  role: VendorRole;
  outletIds: string[];
  isOwner: boolean;
  isOutletManager: boolean;
  /** Stalls (event locations) an event_staff caller may scan for; empty for owners and managers. */
  eventLocationIds: string[];
  authDb: SupabaseClient;
  serviceDb: SupabaseClient;
}

const WORKSPACE_REQUIRED = () => apiFail('WORKSPACE_REQUIRED', 'Choose the shop or outlet you are working in first', 409);

type AccessResult = { ok: true; access: VendorAccess } | { ok: false; response: Response };
type ManagerAssignment = { outlet_id: string; outlets: { vendor_id: string } | { vendor_id: string }[] | null };

function relation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

/**
 * A manager works in one outlet at a time: the one the page names. Without a name only a single
 * assigned outlet is used. Otherwise `choose` is true and nothing is in scope, so a change can never
 * reach an outlet the page does not show.
 */
async function getManagerOutletIds(authDb: SupabaseClient, userId: string, vendorId: string, shop: string | null): Promise<{ outletIds: string[]; choose: boolean; error: Error | null }> {
  const { data: assignments, error } = await authDb
    .from('outlet_managers')
    .select('outlet_id,outlets(vendor_id)')
    .eq('user_id', userId);
  if (error) return { outletIds: [], choose: false, error };

  const assigned = [...new Set(((assignments || []) as ManagerAssignment[])
    .filter((assignment) => relation(assignment.outlets)?.vendor_id === vendorId && Boolean(assignment.outlet_id))
    .map((assignment) => String(assignment.outlet_id)))];
  const outletIds = shop ? assigned.filter((id) => `outlet:${id}` === shop) : assigned.length === 1 ? assigned : [];
  return { outletIds, choose: assigned.length > 0 && outletIds.length === 0, error: null };
}

/**
 * Last resort for a caller who is neither owner nor assigned manager: a live
 * event staff membership. Runs only after those stronger roles were ruled out,
 * so an owner or manager never comes back as staff. Returns null when the
 * caller is not staff, so the caller's original rejection stands.
 */
async function eventStaffAccess(
  authDb: SupabaseClient,
  userId: string,
  vendorId: string,
  options: VendorAuthorizationOptions,
): Promise<AccessResult | null> {
  const serviceDb = createServiceClient() as SupabaseClient;
  const staff = await activeEventStaffLocationIds(serviceDb, userId, vendorId);
  if (staff.error) return { ok: false, response: authDbFail('event staff lookup failed', staff.error) };
  if (!staff.locationIds.length) return null;
  const { data: vendor, error } = await serviceDb.from('vendors').select('id,status,kind').eq('id', vendorId).maybeSingle();
  if (error) return { ok: false, response: authDbFail('event staff vendor lookup failed', error) };
  if (vendor?.kind === 'event' && !options.allowEventVendor) return { ok: false, response: EVENT_VENDOR_FORBIDDEN() };
  if (!vendor || vendor.status !== 'approved') return { ok: false, response: apiFail('FORBIDDEN', 'Vendor is not available in your assigned scope', 403) };
  return {
    ok: true,
    access: {
      userId,
      vendorId,
      role: 'event_staff',
      outletIds: [],
      isOwner: false,
      isOutletManager: false,
      eventLocationIds: staff.locationIds,
      authDb,
      serviceDb,
    },
  };
}

/**
 * Resolve the caller's role and data scope before any service-role query.
 * The service client is only returned after the caller is scoped to this vendor.
 */
export async function authorizeVendor(
  vendorId: string,
  allowedRoles: VendorRole[] = ['vendor_owner', 'outlet_manager'],
  options: VendorAuthorizationOptions = {},
): Promise<AccessResult> {
  const authDb = (await createClient()) as SupabaseClient;
  const { data: { user } } = await authDb.auth.getUser();
  if (!user) return { ok: false, response: apiFail('UNAUTHORIZED', 'Sign in required', 401) };
  // A malformed id would reach the uuid column and come back as a database error, i.e. a 500
  // from every vendor route. It is a client error.
  if (!databaseUuidSchema.safeParse(vendorId).success) return { ok: false, response: apiFail('VALIDATION_FAILED', 'vendorId must be a valid UUID', 400) };

  const { data: vendor, error: vendorError } = await authDb
    .from('vendors')
    .select('id,owner_id,status,kind')
    .eq('id', vendorId)
    .maybeSingle();
  if (vendorError) return { ok: false, response: authDbFail('vendor lookup failed', vendorError) };
  if (vendor?.kind === 'event' && !options.allowEventVendor) return { ok: false, response: EVENT_VENDOR_FORBIDDEN() };

  const shop = await getRequestShop();
  const refuseManager = async (choose: boolean): Promise<AccessResult> => {
    const staffAccess = options.allowEventStaff ? await eventStaffAccess(authDb, user.id, vendorId, options) : null;
    return staffAccess ?? { ok: false, response: choose ? WORKSPACE_REQUIRED() : apiFail('FORBIDDEN', 'You are not assigned to an outlet in this vendor', 403) };
  };
  if (!vendor) {
    if (!allowedRoles.includes('outlet_manager')) return { ok: false, response: apiFail('NOT_FOUND', 'Vendor not found', 404) };

    const managerScope = await getManagerOutletIds(authDb, user.id, vendorId, shop);
    if (managerScope.error) return { ok: false, response: authDbFail('manager scope lookup failed', managerScope.error) };
    if (!managerScope.outletIds.length) return refuseManager(managerScope.choose);

    // RLS can hide a manager's vendor row. The assignment is the caller-side
    // proof of scope; use the service client only after that proof to verify
    // the vendor is still approved and to serve the scoped downstream query.
    const serviceDb = createServiceClient() as SupabaseClient;
    const { data: scopedVendor, error: scopedVendorError } = await serviceDb
      .from('vendors')
      .select('id,status,kind')
      .eq('id', vendorId)
      .maybeSingle();
    if (scopedVendorError) return { ok: false, response: authDbFail('scoped vendor lookup failed', scopedVendorError) };
    if (scopedVendor?.kind === 'event' && !options.allowEventVendor) return { ok: false, response: EVENT_VENDOR_FORBIDDEN() };
    if (!scopedVendor || scopedVendor.status !== 'approved') return { ok: false, response: apiFail('FORBIDDEN', 'Vendor is not available in your assigned scope', 403) };

    return {
      ok: true,
      access: {
        userId: user.id,
        vendorId,
        role: 'outlet_manager',
        outletIds: managerScope.outletIds,
        isOwner: false,
        isOutletManager: true,
        eventLocationIds: [],
        authDb,
        serviceDb,
      },
    };
  }
  // The page of one outlet never acts on the whole shop, also when its manager owns the shop.
  if (vendor.owner_id === user.id && allowedRoles.includes('vendor_owner') && !shop?.startsWith('outlet:')) {
    if (shop && shop !== `owner:${vendor.id}`) return { ok: false, response: WORKSPACE_REQUIRED() };
    if (vendor.status === 'suspended') {
      if (!options.allowSuspended) return { ok: false, response: VENDOR_SUSPENDED() };
    } else if (options.requireApproved && vendor.status !== 'approved') {
      return { ok: false, response: vendorNotApproved() };
    }
    let outletIds: string[] = [];
    if (options.includeOutlets !== false) {
      const { data: outlets, error } = await authDb.from('outlets').select('id').eq('vendor_id', vendorId);
      if (error) return { ok: false, response: authDbFail('owner outlets lookup failed', error) };
      outletIds = (outlets || []).map((outlet: { id: string }) => outlet.id);
    }
    return {
      ok: true,
      access: {
        userId: user.id,
        vendorId,
        role: 'vendor_owner',
        outletIds,
        isOwner: true,
        isOutletManager: false,
        eventLocationIds: [],
        authDb,
        serviceDb: createServiceClient() as SupabaseClient,
      },
    };
  }

  if (vendor.status !== 'approved') return { ok: false, response: apiFail('INVALID_STATE', 'Vendor is not approved', 403) };

  if (!allowedRoles.includes('outlet_manager')) {
    return { ok: false, response: apiFail('FORBIDDEN', 'Vendor owner permission required', 403) };
  }

  const managerScope = await getManagerOutletIds(authDb, user.id, vendorId, shop);
  if (managerScope.error) return { ok: false, response: authDbFail('manager scope lookup failed', managerScope.error) };
  // An owner only gets here from the page of an outlet.
  if (!managerScope.outletIds.length) return refuseManager(managerScope.choose || vendor.owner_id === user.id);

  return {
    ok: true,
    access: {
      userId: user.id,
      vendorId,
      role: 'outlet_manager',
      outletIds: managerScope.outletIds,
      isOwner: false,
      isOutletManager: true,
      eventLocationIds: [],
      authDb,
      serviceDb: createServiceClient() as SupabaseClient,
    },
  };
}

export async function authorizeOutlet(
  vendorId: string,
  outletId: string,
  allowedRoles: VendorRole[] = ['vendor_owner', 'outlet_manager'],
  options: VendorAuthorizationOptions = {},
) {
  const result = await authorizeVendor(vendorId, allowedRoles, options);
  if (!result.ok) return result;
  if (!result.access.outletIds.includes(outletId)) {
    return { ok: false as const, response: apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403) };
  }
  return result;
}

/**
 * Product operations belong to assigned managers after vendor approval.
 * A route that passes allowOwnerContent must itself limit owners to OWNER_LISTING_FIELDS.
 */
export async function authorizeVendorProductWrite(
  vendorId: string,
  options: { allowOwnerContent?: boolean } = {},
): Promise<AccessResult> {
  const result = await authorizeVendor(vendorId, undefined, { requireApproved: true });
  if (!result.ok || !result.access.isOwner || options.allowOwnerContent) return result;
  return { ok: false, response: apiFail('FORBIDDEN', 'Product changes require an assigned outlet manager', 403) };
}
