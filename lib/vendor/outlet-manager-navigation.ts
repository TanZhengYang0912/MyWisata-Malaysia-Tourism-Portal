export const OUTLET_MANAGER_SHOP_PAGE_HREF = '/vendor/outlets?mode=shop';
export const OUTLET_MANAGER_SHOP_EDITOR_HREF = '/vendor/outlets?mode=shop&edit=1';

function withOutlet(href: string, outletId?: string | null) {
  return outletId ? `${href}&outletId=${encodeURIComponent(outletId)}` : href;
}

/** `outletId` keeps a manager of several outlets on the same one when a page changes. */
export function getOutletManagerDestination(isOutletManager: boolean, outletId?: string | null): string {
  return isOutletManager ? withOutlet(OUTLET_MANAGER_SHOP_PAGE_HREF, outletId) : '/vendor/outlets';
}

export function getOutletManagerEditorDestination(isOutletManager: boolean, outletId?: string | null): string {
  return isOutletManager ? withOutlet(OUTLET_MANAGER_SHOP_EDITOR_HREF, outletId) : '/vendor/outlets';
}

export function isOutletManagerShopMode(
  isOutletManager: boolean,
  mode: string | null | undefined,
): boolean {
  return isOutletManager && (mode === 'shop' || mode === null || mode === undefined || mode === '');
}

export function isOutletManagerShopEditMode(
  isOutletManager: boolean,
  edit: string | null | undefined,
): boolean {
  return isOutletManager && edit === '1';
}
