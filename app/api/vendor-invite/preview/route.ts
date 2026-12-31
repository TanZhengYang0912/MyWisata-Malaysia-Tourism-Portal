import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { buildVendorInvitePreview } from '@/lib/recommendations/vendor-invite-preview';
import { resolveActiveVendorInvite } from '@/lib/recommendations/vendor-invite-access';
import { CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE, isVendorBusinessType } from '@/lib/validation/vendor-schemas';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const previewSchema = z.object({ token: z.string().trim().min(16).max(200) }).strict();

type RecommendationRow = {
  id: string;
  vendor_name: string;
  status: string;
  description: string | null;
  why_recommend: string | null;
  location_name: string | null;
  formatted_address: string | null;
  vendor_address: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  category_id: string | null;
  business_type: string | null;
  resolved_place_id: string | null;
  latitude: number | null;
  longitude: number | null;
  categories: { id: string; name: string; slug: string } | Array<{ id: string; name: string; slug: string }> | null;
};

function category(value: RecommendationRow['categories']) {
  return Array.isArray(value) ? value[0] ?? null : value;
}

/** Whether the signed-in user is the invitee, and their verified phone if so. */
async function resolveInviteAccount(inviteEmail: string) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  const authenticated = Boolean(user);
  const emailMatched = Boolean(
    user?.email
    && inviteEmail
    && user.email.trim().toLowerCase() === inviteEmail.trim().toLowerCase(),
  );
  let phoneVerified = false;
  let verifiedPhone: string | null = null;
  if (user && emailMatched) {
    const { data: profile, error: profileError } = await db
      .from('users')
      .select('phone,phone_verified_at')
      .eq('id', user.id)
      .maybeSingle();
    if (profileError) throw new Error('verification_status_unavailable');
    phoneVerified = Boolean(profile?.phone_verified_at);
    verifiedPhone = phoneVerified ? profile?.phone ?? null : null;
  }
  return { authenticated, emailMatched, phoneVerified, verifiedPhone };
}

export async function POST(request: Request) {
  const parsed = await parseBody(request, previewSchema);
  if (!parsed.ok) return parsed.response;

  const service = createServiceClient();
  const resolution = await resolveActiveVendorInvite(service, parsed.data.token);
  if (!resolution.ok) return apiFail(resolution.error.code, resolution.error.message, resolution.error.status);
  const { invite } = resolution;
  let account;
  try {
    account = await resolveInviteAccount(invite.email);
  } catch {
    return apiFail('VERIFICATION_STATUS_UNAVAILABLE', 'Unable to verify phone status right now.', 503);
  }

  if (invite.vendorKind === 'event') {
    // Event invites are issued by admin: no recommendation, photos or categories to show.
    return apiOk(buildVendorInvitePreview({
      vendorKind: 'event',
      inviteEmail: invite.email,
      ...account,
      categories: [],
      recommendation: {
        vendorName: invite.businessName,
        description: null,
        whyRecommend: null,
        categoryId: null,
        categoryName: null,
        locationName: null,
        formattedAddress: null,
        fallbackAddress: null,
        latitude: null,
        longitude: null,
        contactEmail: null,
        contactPhone: null,
      },
      images: [],
    }));
  }

  const { data: recommendation, error: recommendationError } = await service
    .from('vendor_recommendations')
    .select('id,vendor_name,status,description,why_recommend,location_name,formatted_address,vendor_address,contact_email,contact_phone,category_id,business_type,resolved_place_id,latitude,longitude,categories(id,name,slug)')
    .eq('id', invite.recommendationId)
    .maybeSingle();
  if (recommendationError || !recommendation || !['approved', 'invited'].includes(recommendation.status)) {
    return apiFail('RECOMMENDATION_NOT_READY', 'This recommendation is not ready for vendor claim.', 409);
  }

  const { data: categories, error: categoriesError } = await service
    .from('categories')
    .select('id,name,slug')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });
  if (categoriesError) {
    console.error('[vendor-invite/preview] categories lookup failed', categoriesError.message);
    return apiFail('CATEGORIES_UNAVAILABLE', 'Unable to load business categories right now.', 503);
  }

  const { data: imageRows, error: imagesError } = await service
    .from('recommendation_images')
    .select('id,storage_path,sort_order')
    .eq('recommendation_id', invite.recommendationId)
    .eq('is_staged', false)
    .is('removed_at', null)
    .order('sort_order', { ascending: true });
  if (imagesError) {
    console.warn('[vendor-invite/preview] images lookup failed', imagesError.message);
  }

  const row = recommendation as unknown as RecommendationRow;
  const recommendationCategory = category(row.categories);
  const categorySlug = recommendationCategory?.slug;
  const resolvedBusinessType = isVendorBusinessType(row.business_type)
    ? row.business_type
    : categorySlug && categorySlug in CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE
      ? CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE[categorySlug as keyof typeof CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE]
      : null;
  const [signedImages, resolvedPlaceResult] = await Promise.all([
    Promise.all(
      ((imageRows ?? []) as Array<{ id: string; storage_path: string }>).map(async (image) => {
        const { data } = await service.storage
          .from('recommendation-images')
          .createSignedUrl(image.storage_path, 600);
        return data?.signedUrl ? { id: image.id, signedUrl: data.signedUrl } : null;
      }),
    ),
    row.resolved_place_id
      ? service.from('places').select('name').eq('id', row.resolved_place_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return apiOk(buildVendorInvitePreview({
    inviteEmail: invite.email,
    ...account,
    categories: (categories ?? []) as Array<{ id: string; name: string; slug: string }>,
    recommendation: {
      vendorName: row.vendor_name,
      description: row.description,
      whyRecommend: row.why_recommend,
      categoryId: row.category_id,
      categoryName: recommendationCategory?.name ?? null,
      businessType: resolvedBusinessType,
      locationName: row.location_name,
      formattedAddress: row.formatted_address,
      fallbackAddress: row.vendor_address,
      resolvedPlaceName: (resolvedPlaceResult.data as { name?: string | null } | null)?.name ?? null,
      latitude: row.latitude,
      longitude: row.longitude,
      contactEmail: row.contact_email,
      contactPhone: row.contact_phone,
    },
    images: signedImages.filter((image): image is NonNullable<typeof image> => image != null),
  }));
}
