/**
 * The shop or outlet a person works in right now. Readable by the page, because it is a preference:
 * it can only narrow what the person may already see, and every request is still authorised.
 */
export const WORKSPACE_COOKIE = 'mw_workspace';
/** Assign to document.cookie to forget the choice. */
export const CLEARED_WORKSPACE_COOKIE = `${WORKSPACE_COOKIE}=; path=/; max-age=0`;
/** Tells the other tabs of this browser that the choice changed. */
export const WORKSPACE_CHANNEL = 'mw-workspace';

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
  /** False for a manager of a shop that is not approved. */
  canEnter: boolean;
};

/** The chosen entry, or the only one. Null means the person still has to choose, or has none. */
export function pickWorkspace(list: VendorWorkspace[], cookieValue: string | null): VendorWorkspace | null {
  const chosen = list.find((workspace) => workspace.key === cookieValue && workspace.canEnter);
  return chosen ?? (list.length === 1 ? list[0] : null);
}

/** The choice this browser holds now, read in the page. */
export function readWorkspaceCookie(cookie: string): string | null {
  const entry = cookie.split('; ').find((part) => part.startsWith(`${WORKSPACE_COOKIE}=`));
  return entry ? decodeURIComponent(entry.slice(WORKSPACE_COOKIE.length + 1)) : null;
}

/** Only a page of this portal, never the picker itself. */
export function safeNextPath(next: string | null): string | null {
  if (!next?.startsWith('/vendor/') || next.includes('\\') || next.startsWith('/vendor/choose')) return null;
  return next;
}
