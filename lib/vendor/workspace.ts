import { headers } from 'next/headers';
import { createServiceClient } from '@/lib/supabase/service';
import { vendorImageUrl } from '@/lib/storage/vendor-image';
import { pickWorkspace, TAB_SHOP_HEADER, type VendorWorkspace } from '@/lib/vendor/workspace-key';

type VendorRow = { id: string; name: string | null; kind: string | null; status: string; logo_url: string | null };
type Onboarding = { status: string; information_due_at: string | null };
type OwnedVendorRow = VendorRow & { vendor_onboarding_profiles?: Onboarding | Onboarding[] | null };
type OutletRow = { id: string; name: string | null; status: string | null; vendors: VendorRow | VendorRow[] | null };
type AssignmentRow = { outlets: OutletRow | OutletRow[] | null };

const single = <T>(value: T | T[] | null): T | null => (Array.isArray(value) ? value[0] ?? null : value);

function vendorFields(vendor: VendorRow) {
  const logo = vendor.logo_url?.trim();
  return {
    vendorId: vendor.id,
    vendorName: vendor.name ?? '',
    vendorKind: vendor.kind === 'event' ? 'event' as const : 'shop' as const,
    vendorStatus: vendor.status,
    logoUrl: logo ? vendorImageUrl(logo) : null,
  };
}

/**
 * Every shop this person owns, then every outlet they manage. Uses the service client because row
 * access hides a suspended shop from its manager; both reads are limited to the caller's own rows.
 * Call it only with the id of the signed-in user.
 */
export async function listVendorWorkspaces(userId: string): Promise<VendorWorkspace[]> {
  const db = createServiceClient();
  const [owned, managed] = await Promise.all([
    db.from('vendors').select('id,name,kind,status,logo_url,vendor_onboarding_profiles(status,information_due_at)').eq('owner_id', userId),
    db.from('outlet_managers')
      .select('outlets(id,name,status,vendors!outlets_vendor_id_fkey(id,name,kind,status,logo_url))')
      .eq('user_id', userId),
  ]);
  const error = owned.error ?? managed.error;
  if (error) throw new Error(`vendor workspaces unavailable: ${error.message}`);

  const byName = (a: VendorWorkspace, b: VendorWorkspace) => a.vendorName.localeCompare(b.vendorName)
    || (a.outletName ?? '').localeCompare(b.outletName ?? '') || a.key.localeCompare(b.key);
  const owners = ((owned.data ?? []) as OwnedVendorRow[]).map((vendor): VendorWorkspace => {
    const onboarding = single(vendor.vendor_onboarding_profiles ?? null);
    return {
      key: `owner:${vendor.id}`, role: 'vendor_owner', ...vendorFields(vendor),
      outletId: null, outletName: null, outletClosed: false, canEnter: true,
      informationDueAt: vendor.status === 'approved' && onboarding?.status === 'needs_information' ? onboarding.information_due_at : null,
    };
  });
  const managers = ((managed.data ?? []) as unknown as AssignmentRow[]).flatMap((row): VendorWorkspace[] => {
    const outlet = single(row.outlets);
    const vendor = outlet && single(outlet.vendors);
    if (!outlet || !vendor) return [];
    return [{
      key: `outlet:${outlet.id}`, role: 'outlet_manager', ...vendorFields(vendor),
      outletId: outlet.id, outletName: outlet.name, outletClosed: outlet.status === 'closed',
      informationDueAt: null,
      canEnter: vendor.status === 'approved',
    }];
  });
  return [...owners.sort(byName), ...managers.sort(byName)];
}

/** The shop the calling page was opened for. A full page load names none. */
export async function getRequestShop(): Promise<string | null> {
  return (await headers()).get(TAB_SHOP_HEADER);
}

/**
 * The shop a portal page works for: approved or suspended for its owner, approved for a manager.
 * Null when there is none, or when the person still has to choose one.
 */
export async function getActiveVendorWorkspace(userId: string): Promise<VendorWorkspace | null> {
  const [list, shop] = await Promise.all([listVendorWorkspaces(userId), getRequestShop()]);
  const workspace = pickWorkspace(list, shop);
  if (!workspace?.canEnter) return null;
  return workspace.vendorStatus === 'approved' || workspace.vendorStatus === 'suspended' ? workspace : null;
}
