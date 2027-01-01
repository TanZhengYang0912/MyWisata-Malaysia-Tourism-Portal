/**
 * Names the shop or outlet a page works for, on every request of that page. It is a preference: it can
 * only narrow what the person may already see, and every request is still authorised.
 */
export const TAB_SHOP_HEADER = 'x-mw-shop';

export type VendorWorkspace = {
  /** Vendor id for an owner, outlet id for a manager. */
  key: `owner:${string}` | `outlet:${string}`;
  role: 'vendor_owner' | 'outlet_manager';
  vendorId: string;
  vendorName: string;
  vendorKind: 'shop' | 'event';
  vendorStatus: string;
  logoUrl: string | null;
  outletId: string | null;
  outletName: string | null;
  outletClosed: boolean;
  /** Until when an approved shop has to send the documents staff asked its owner for. */
  informationDueAt: string | null;
  /** False for a manager of a shop that is not approved. */
  canEnter: boolean;
};

/**
 * The entry a request names, and never another one; without a name the only entry. Null means the
 * person has to choose, has no shop, or lost the one the page was opened for.
 */
export function pickWorkspace(list: VendorWorkspace[], key: string | null): VendorWorkspace | null {
  if (key) return list.find((workspace) => workspace.key === key) ?? null;
  return list.length === 1 ? list[0] : null;
}

/** "Batik House, Ipoh" for an outlet, "Batik House" for a whole shop. */
export function workspaceLabel({ vendorName, outletName }: Pick<VendorWorkspace, 'vendorName' | 'outletName'>): string {
  return [vendorName, outletName].filter(Boolean).join(', ');
}

/** Only a page of this portal, never the picker itself. */
export function safeNextPath(next: string | null): string | null {
  if (!next?.startsWith('/vendor/') || next.includes('\\') || next.startsWith('/vendor/choose')) return null;
  return next;
}
