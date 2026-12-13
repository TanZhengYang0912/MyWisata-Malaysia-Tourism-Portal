import { recipientEmailLocale } from '@/lib/email/locale';
// P4 — Member 4: AI-drafted vendor approval (welcome) email.
// POST /api/admin/vendors/[id]/approval-email/draft — no body (vendor id
// comes from the URL). Returns a draft { subject, body } for the admin's
// "Send approval email" modal to prefill; never saves anything or sends
// any email itself (see lib/vendors/approval-draft.ts's header). Gated on
// super_admin, same as the Send route this feeds into.

import { z } from 'zod';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiOk, apiFail, databaseUuidSchema } from '@/lib/validation/schemas';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { draftVendorApprovalEmail } from '@/lib/vendors/approval-draft';

const schema = z.object({ email: z.string().trim().email().optional(), localeOnly: z.boolean().optional() }).strict();

interface Props { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Props) {
  const { id: vendorId } = await params;
  const { response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;
  if (!databaseUuidSchema.safeParse(vendorId).success) {
    return apiFail('INVALID_ID', 'Vendor id is invalid', 422);
  }

  const parsed = await parseBody(request, schema);
  if (!parsed.ok) return parsed.response;

  const service = createServiceClient();
  const { data: vendor, error } = await service
    .from('vendors')
    .select('id, name, status, description, business_type, users!vendors_owner_id_fkey(full_name, email), vendor_onboarding_profiles(contact_name, contact_email, business_address)')
    .eq('id', vendorId)
    .maybeSingle();
  if (error) {
    console.error('[vendor-approval-email-draft] lookup failed:', error);
    return apiFail('DB_ERROR', 'Unable to load vendor details', 500);
  }
  if (!vendor) return apiFail('NOT_FOUND', 'Vendor not found', 404);
  if (vendor.status !== 'approved') {
    return apiFail('VENDOR_NOT_APPROVED', 'Only approved vendors can be drafted an approval email', 409);
  }

  const owner = Array.isArray(vendor.users) ? vendor.users[0] : vendor.users;
  const onboarding = Array.isArray(vendor.vendor_onboarding_profiles)
    ? vendor.vendor_onboarding_profiles[0]
    : vendor.vendor_onboarding_profiles;

  let locale;
  try { locale = await recipientEmailLocale(service, parsed.data.email ?? owner?.email ?? ''); }
  catch { return apiFail('EMAIL_LANGUAGE_UNAVAILABLE', 'Unable to resolve recipient language.', 503); }
  if (parsed.data.localeOnly) return apiOk({ locale });

  const draft = await draftVendorApprovalEmail({
    locale,
    vendorName: vendor.name,
    businessType: vendor.business_type,
    description: vendor.description,
    contactName: onboarding?.contact_name ?? owner?.full_name ?? null,
    address: onboarding?.business_address ?? null,
  });
  if (draft && 'error' in draft) return apiFail('PERSONAL_DATA_WITHHELD', 'The full draft request was not sent to AI because it may contain personal details. Remove phone, email, identity, bank, or private-address details, or write the email manually.', 422);
  if (!draft) return apiFail('DRAFT_UNAVAILABLE', 'Could not draft an approval email right now — try again, or write one manually.', 502);

  return apiOk({ ...draft, locale });
}
