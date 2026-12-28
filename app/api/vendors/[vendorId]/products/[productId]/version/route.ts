import { z } from 'zod';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { authorizeVendorProductWrite } from '@/lib/vendor-authorization';
import { withdrawListingVersion } from '@/lib/vendor/listing-version';
import { getScopedProduct, isListingSoldElsewhere } from '@/lib/vendor/product-scope';

interface Props { params: Promise<{ vendorId: string; productId: string }> }

/** Withdraws the update that waits for review. The approved listing stays as it is. */
export async function DELETE(request: Request, { params }: Props) {
  const { vendorId, productId } = await params;
  const access = await authorizeVendorProductWrite(vendorId, { allowOwnerContent: true });
  if (!access.ok) return access.response;
  const expectedVersion = z.iso.datetime({ offset: true }).safeParse(new URL(request.url).searchParams.get('expectedVersion'));
  if (!expectedVersion.success) return apiFail('INVALID_REQUEST', 'Refresh the listing and try again.', 400);

  const db = access.access.serviceDb;
  const { data: product } = await getScopedProduct<{ id: string }>(db, vendorId, productId, access.access.outletIds, 'id');
  if (!product) return apiFail('NOT_FOUND', 'Product not found in an assigned outlet', 404);
  try {
    if (await isListingSoldElsewhere(db, productId, access.access.outletIds)) return apiFail('SHARED_LISTING', 'This listing is also sold at other outlets, so its update cannot be withdrawn here.', 409);
  } catch {
    return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
  }

  const result = await withdrawListingVersion(db, {
    productId, vendorId, userId: access.access.userId, expectedUpdatedAt: expectedVersion.data,
  });
  if (result === 'forbidden') return apiFail('FORBIDDEN', 'Your outlet permission changed. Refresh and try again.', 403);
  if (result === 'conflict') return apiFail('INVALID_STATE', 'This update was already reviewed or changed. Refresh and try again.', 409);
  if (result === 'failed') return apiFail('DB_ERROR', 'Unable to withdraw the update', 500);
  return apiOk({ id: productId });
}
