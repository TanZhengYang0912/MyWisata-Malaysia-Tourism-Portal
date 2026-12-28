import { apiFail } from '@/lib/validation/schemas';

export const vendorNotApproved = () => apiFail('VENDOR_NOT_APPROVED', 'Your vendor account must be approved before you can do this.', 403);

/** The database refuses the insert when the vendor lost its approval after the route checked it. */
export function isVendorNotApprovedError(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message?.includes('vendor_not_approved'));
}
