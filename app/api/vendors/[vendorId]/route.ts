import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { normalizeVendorBusinessTypes, vendorUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { AuditPersistenceError, requireAuditAndNotify } from '@/lib/audit';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { allowSuspended: true });
  if (!access.ok) return access.response;
  const { data, error } = await access.access.serviceDb.from('vendors').select('*,vendor_onboarding_profiles(information_due_at)').eq('id', vendorId).single();
  if (error || !data) return apiFail('NOT_FOUND', 'Vendor not found', 404);
  const { vendor_onboarding_profiles: profile, ...vendor } = data;
  const informationDueAt = (Array.isArray(profile) ? profile[0] : profile)?.information_due_at ?? null;
  return apiOk({ ...vendor, information_due_at: informationDueAt });
}

function sameStringArray(left: unknown, right: unknown) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner']);
  if (!access.ok) return access.response;
  const parsed = await parseBody(request, vendorUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const { data: before } = await access.access.serviceDb
    .from('vendors')
    .select('*')
    .eq('id', vendorId)
    .single();
  if (!before) return apiFail('NOT_FOUND', 'Vendor not found', 404);

  if (body.expectedUpdatedAt && before.updated_at && before.updated_at !== body.expectedUpdatedAt) {
    return apiFail(
      'PROFILE_CONFLICT',
      'Your business profile was updated in another tab or session. Refresh to load the latest changes before saving.',
      409,
    );
  }

  const updateData: Record<string, unknown> = {};
  let categoryUpdated = false;
  if (body.name !== undefined) updateData.name = body.name;
  if (body.description !== undefined) updateData.description = body.description || null;
  if (body.businessTypes !== undefined) {
    const normalized = normalizeVendorBusinessTypes({ businessTypes: body.businessTypes });
    if (before.kind === 'shop' && normalized.length === 0) {
      return apiFail('VALIDATION_FAILED', 'Select at least one business category.', 422);
    }
    updateData.business_types = normalized;
    updateData.business_type = normalized[0] ?? null;
    categoryUpdated = true;
  } else if (body.businessType !== undefined) {
    const normalized = normalizeVendorBusinessTypes({ businessType: body.businessType });
    if (before.kind === 'shop' && normalized.length === 0) {
      return apiFail('VALIDATION_FAILED', 'Select at least one business category.', 422);
    }
    updateData.business_type = normalized[0] ?? null;
    updateData.business_types = normalized;
    categoryUpdated = true;
  }
  if (body.logoUrl !== undefined) updateData.logo_url = body.logoUrl || null;
  if (body.coverUrl !== undefined) updateData.cover_url = body.coverUrl || null;
  if (body.slug !== undefined) updateData.slug = body.slug;
  if (!Object.keys(updateData).length) return apiFail('NO_CHANGES', 'No profile changes submitted', 422);

  const changedEntries = Object.entries(updateData).filter(([key, value]) => {
    const currentValue = (before as Record<string, unknown>)[key];
    if (Array.isArray(value)) return !sameStringArray(currentValue, value);
    return currentValue !== value;
  });
  if (changedEntries.length === 0) {
    return apiOk(before);
  }

  const effectiveUpdate: Record<string, unknown> = Object.fromEntries(changedEntries);
  // Always persist business_type and business_types together on any category change so concurrent
  // saves cannot leave primary and secondary categories out of sync.
  if (
    categoryUpdated
    && (Object.prototype.hasOwnProperty.call(effectiveUpdate, 'business_type')
      || Object.prototype.hasOwnProperty.call(effectiveUpdate, 'business_types'))
  ) {
    effectiveUpdate.business_type = updateData.business_type;
    effectiveUpdate.business_types = updateData.business_types;
  }

  const versionGuard = body.expectedUpdatedAt ?? before.updated_at;
  effectiveUpdate.updated_at = new Date().toISOString();

  let updateQuery = access.access.serviceDb
    .from('vendors')
    .update(effectiveUpdate)
    .eq('id', vendorId);
  if (versionGuard) {
    updateQuery = updateQuery.eq('updated_at', versionGuard);
  }

  const { data, error } = await updateQuery.select('*').maybeSingle();
  if (error) return apiFail('DB_ERROR', 'Failed to update vendor profile', 400);
  if (!data) {
    return apiFail(
      'PROFILE_CONFLICT',
      'Your business profile was updated in another tab or session. Refresh to load the latest changes before saving.',
      409,
    );
  }

  const beforeSnapshot = {
    name: before.name,
    slug: before.slug,
    description: before.description,
    business_type: before.business_type,
    business_types: before.business_types,
    logo_url: before.logo_url,
    cover_url: before.cover_url,
  };
  try {
    await requireAuditAndNotify({
      action: 'vendor.profile_updated',
      entityType: 'vendor',
      entityId: vendorId,
      beforeData: beforeSnapshot,
      afterData: effectiveUpdate,
    });
  } catch (auditError) {
    if (auditError instanceof AuditPersistenceError) {
      return apiFail('AUDIT_UNAVAILABLE', 'Unable to record vendor profile audit event', 503);
    }
    throw auditError;
  }
  // The public event list shows the vendor's name and logo.
  revalidatePublicCatalogue({ vendors: true, vendorMedia: true, promotions: true });
  return apiOk(data);
}
