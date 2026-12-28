// P2 — Member 2 owns GET /api/vendors + POST /api/vendors

import crypto from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { normalizeVendorBusinessTypes, vendorRegisterSchema } from '@/lib/validation/vendor-schemas';
import { validateAvatarBytes, validateAvatarFileMetadata } from '@/lib/profile/avatar-validation';
import { validateVendorGalleryFiles } from '@/lib/vendor/gallery-files';
import { slugify, uniqueSlug } from '@/lib/utils';

const VENDOR_MEDIA_BUCKET = 'vendor-products';

type RegistrationImage = {
  field: 'logoFile' | 'coverFile' | 'galleryFile';
  galleryIndex?: number;
  bytes: Uint8Array;
  contentType: string;
  extension: 'jpg' | 'png' | 'webp';
};

function isDefiniteRpcRejection(error: { code?: string } | null | undefined) {
  return Boolean(error?.code && (/^[0-9A-Z]{5}$/.test(error.code) || /^PGRST\d+$/.test(error.code)));
}

async function removeRegistrationImages(serviceDb: ReturnType<typeof createServiceClient>, paths: string[]) {
  if (!paths.length) return true;
  const { error } = await serviceDb.storage.from(VENDOR_MEDIA_BUCKET).remove(paths);
  if (!error) return true;
  console.error('Vendor registration image cleanup failed', { count: paths.length, error: error.message });
  return false;
}

/**
 * The database makes the slug from the Latin letters in the name. A shop named only in Chinese or Tamil has
 * none and a very long name does not fit (its first outlet adds "-main"), so those get one here.
 */
function registrationSlug(name: string): string | null {
  const base = slugify(name);
  if (!/[\p{L}\p{N}]/u.test(name) || (base && base.length <= 80)) return null;
  return uniqueSlug(name, 'shop', 80);
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const url = new URL(request.url);
  const city     = postgrestSearchTerm(url.searchParams.get('city'));
  const category = url.searchParams.get('category')?.trim() || '';
  const q        = postgrestSearchTerm(url.searchParams.get('q'));

  let query = city
    ? supabase
      .from('vendors')
      .select('id,name,slug,description,logo_url,cover_url,business_type,business_types,status,kind,created_at, outlets!outlets_vendor_id_fkey!inner(id, name, city, lat, lng, status)')
      .eq('status', 'approved')
    : supabase
      .from('vendors')
      .select('id,name,slug,description,logo_url,cover_url,business_type,business_types,status,kind,created_at, outlets!outlets_vendor_id_fkey(id, name, city, lat, lng, status)')
      .eq('status', 'approved');

  query = query
    .eq('outlets.status', 'active')
    .eq('outlets.review_status', 'approved');

  if (q) query = query.ilike('name', `%${q}%`);
  if (city) {
    query = query.ilike('outlets.city', `%${city}%`);
  }

  const { data, error } = await query.order('created_at', { ascending: false }).limit(50);
  if (error) {
    console.error('[api/vendors] list failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to load vendors.', 500);
  }

  // If category filter, post-filter vendors that have active products in that category.
  let filtered = data ?? [];
  if (category && filtered.length > 0) {
    const vendorIds = filtered.map((v: { id: string }) => v.id);
    const { data: products, error: productsError } = await supabase
      .from('products')
      .select('vendor_id, categories!inner(slug)')
      .in('vendor_id', vendorIds)
      .eq('status', 'active')
      .eq('categories.slug', category);

    if (productsError) {
      console.error('[api/vendors] category filter failed:', productsError.message);
      return apiFail('DB_ERROR', 'Unable to load vendors.', 500);
    }

    const matchingVendorIds = new Set(
      (products ?? []).map((p: { vendor_id: string }) => p.vendor_id),
    );
    filtered = filtered.filter((v: { id: string }) => matchingVendorIds.has(v.id));
  }

  return apiOk(filtered);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  let multipart: FormData | null = null;
  let registrationRequest = request;
  if (request.headers.get('content-type')?.includes('multipart/form-data')) {
    try {
      multipart = await request.formData();
    } catch {
      return apiFail('INVALID_FORM', 'Could not parse registration form', 400);
    }

    const values: Record<string, string | string[]> = {};
    const businessTypesEntries: string[] = [];
    for (const [key, value] of multipart.entries()) {
      if (key === 'logoFile' || key === 'coverFile' || key === 'galleryFiles') continue;
      if (typeof value !== 'string') return apiFail('INVALID_FORM', 'Registration fields must be text', 400);
      if (key === 'businessTypes') {
        if (value.trim().startsWith('[')) {
          try {
            const parsedArray = JSON.parse(value);
            if (!Array.isArray(parsedArray) || parsedArray.some((item) => typeof item !== 'string')) {
              return apiFail('INVALID_FORM', 'Business categories must be text values', 400);
            }
            businessTypesEntries.push(...parsedArray);
            continue;
          } catch {
            return apiFail('INVALID_FORM', 'Business categories could not be parsed', 400);
          }
        }
        if (value.trim()) businessTypesEntries.push(value.trim());
        continue;
      }
      values[key] = value;
    }
    if (businessTypesEntries.length > 0) {
      values.businessTypes = businessTypesEntries;
    }
    registrationRequest = new Request(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    });
  }

  const parsed = await parseBody(registrationRequest, vendorRegisterSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  // One account owns one vendor. A rejected owner sends new documents for the same application.
  const { data: ownedVendors, error: ownedVendorsError } = await supabase
    .from('vendors').select('id').eq('owner_id', user.id).limit(1);
  if (ownedVendorsError) return apiFail('DB_ERROR', 'Unable to check for an existing vendor.', 500);
  if (ownedVendors?.length) return apiFail('DUPLICATE', 'You already have a vendor', 409);

  if (body.vendorKind === 'event') {
    const { data: applicant, error: applicantError } = await supabase
      .from('users')
      .select('phone_verified_at')
      .eq('id', user.id)
      .single();
    if (applicantError) return apiFail('DB_ERROR', 'Unable to verify the account before registration.', 500);
    if (!applicant?.phone_verified_at) {
      return apiFail('PHONE_VERIFICATION_REQUIRED', 'Verify your profile phone number before applying as an event vendor.', 403);
    }
  }

  const imageSlots = ['logoFile', 'coverFile'] as const;
  const registrationImages: RegistrationImage[] = [];
  if (multipart) {
    const galleryValues = multipart.getAll('galleryFiles');
    const galleryValidation = validateVendorGalleryFiles(
      galleryValues.filter((value): value is File => value instanceof File),
      { allowEmpty: true },
    );
    if (!galleryValidation.ok) {
      if (galleryValidation.reason === 'count') return apiFail('INVALID_GALLERY_COUNT', 'Choose either no gallery photos or exactly three.', 422);
      if (galleryValidation.reason === 'type') return apiFail('INVALID_IMAGE_TYPE', 'Upload a JPG, PNG, or WebP image.', 422);
      return apiFail('IMAGE_TOO_LARGE', 'Images must be 2 MB or smaller.', 422);
    }
    if (galleryValues.some((value) => !(value instanceof File))) {
      return apiFail('INVALID_IMAGE', 'Choose valid gallery image files.', 422);
    }

    const imageInputs: Array<{ field: RegistrationImage['field']; galleryIndex?: number; file: File }> = [];
    for (const field of imageSlots) {
      const value = multipart.get(field);
      if (value === null) continue;
      if (!(value instanceof File)) return apiFail('INVALID_IMAGE', 'Choose a valid image file.', 422);
      imageInputs.push({ field, file: value });
    }
    galleryValues.forEach((value, galleryIndex) => {
      imageInputs.push({ field: 'galleryFile', galleryIndex, file: value as File });
    });

    for (const input of imageInputs) {
      const metadata = validateAvatarFileMetadata(input.file);
      if (!metadata.ok) {
        return metadata.reason === 'type'
          ? apiFail('INVALID_IMAGE_TYPE', 'Upload a JPG, PNG, or WebP image.', 422)
          : apiFail('IMAGE_TOO_LARGE', 'Images must be 2 MB or smaller.', 422);
      }

      const bytes = new Uint8Array(await input.file.arrayBuffer());
      const validation = validateAvatarBytes(bytes, input.file.type);
      if (!validation.ok) return apiFail('INVALID_IMAGE_CONTENT', validation.message, 422);

      registrationImages.push({
        field: input.field,
        galleryIndex: input.galleryIndex,
        bytes,
        contentType: validation.type,
        extension: validation.type === 'image/png' ? 'png' : validation.type === 'image/webp' ? 'webp' : 'jpg',
      });
    }
  }

  const uploadedPaths: string[] = [];
  const imageUrls: Partial<Record<'logoFile' | 'coverFile', string>> = {};
  const galleryUrls: string[] = [];
  let serviceDb: ReturnType<typeof createServiceClient> | null = null;
  if (registrationImages.length) {
    try {
      serviceDb = createServiceClient();
      for (const image of registrationImages) {
        const imageLabel = image.field === 'galleryFile' ? `gallery-${image.galleryIndex}` : image.field;
        const path = `${user.id}/registrations/${crypto.randomUUID()}-${imageLabel}.${image.extension}`;
        const { error: uploadError } = await serviceDb.storage.from(VENDOR_MEDIA_BUCKET).upload(path, image.bytes, {
          contentType: image.contentType,
          cacheControl: '3600',
          upsert: false,
        });
        if (uploadError) {
          console.error('Vendor registration image upload failed', { field: imageLabel, error: uploadError.message });
          const cleaned = await removeRegistrationImages(serviceDb, uploadedPaths);
          return cleaned
            ? apiFail('IMAGE_UPLOAD_FAILED', 'Unable to upload the selected image.', 502)
            : apiFail('IMAGE_CLEANUP_FAILED', 'The image upload could not be safely cleaned up.', 500);
        }
        uploadedPaths.push(path);
        const publicUrl = serviceDb.storage.from(VENDOR_MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
        if (image.field === 'galleryFile') galleryUrls.push(publicUrl);
        else imageUrls[image.field] = publicUrl;
      }
    } catch (error) {
      console.error('Vendor registration image upload failed', error instanceof Error ? error.message : 'Unknown error');
      const cleaned = serviceDb ? await removeRegistrationImages(serviceDb, uploadedPaths) : true;
      return cleaned
        ? apiFail('IMAGE_UPLOAD_FAILED', 'Unable to upload the selected image.', 502)
        : apiFail('IMAGE_CLEANUP_FAILED', 'The image upload could not be safely cleaned up.', 500);
    }
  }

  const registrationBody = {
    ...body,
    logoUrl: imageUrls.logoFile ?? body.logoUrl,
    coverUrl: imageUrls.coverFile ?? body.coverUrl,
  };

  // One RPC, one transaction: vendor + onboarding profile + first outlet are
  // created together or not at all. It also takes a per-user advisory lock and
  // re-checks for an existing vendor inside it, so a double-clicked Register
  // cannot create two vendors. Slug collisions are resolved server-side.
  let created: unknown;
  let registrationError: { message: string; code?: string } | null = null;
  let registrationOutcomeUnknown = false;
  try {
    const resolvedBusinessTypes = normalizeVendorBusinessTypes({
      businessTypes: registrationBody.businessTypes,
      businessType: registrationBody.businessType,
    });
    const primaryBusinessType = resolvedBusinessTypes[0] ?? null;
    const registrationFunction = registrationBody.vendorKind === 'event'
      ? 'register_event_vendor_application'
      : 'register_vendor_with_outlet';
    const rpcPayload: Record<string, unknown> = {
      p_name: registrationBody.name,
      p_slug: registrationBody.slug ?? registrationSlug(registrationBody.name),
      p_description: registrationBody.description ?? null,
      p_business_type: primaryBusinessType,
      p_legal_business_name: registrationBody.legalBusinessName ?? null,
      p_registration_number: registrationBody.registrationNumber ?? null,
      p_contact_name: registrationBody.contactName ?? null,
      p_contact_email: registrationBody.contactEmail || user.email || null,
      p_contact_phone: registrationBody.contactPhone ?? null,
      p_business_address: registrationBody.businessAddress ?? null,
      p_logo_url: registrationBody.logoUrl || null,
      p_cover_url: registrationBody.coverUrl || null,
      p_gallery: galleryUrls,
      p_business_types: resolvedBusinessTypes,
    };
    const registration = await supabase.rpc(registrationFunction, rpcPayload);
    created = registration.data;
    registrationError = registration.error;
  } catch (error) {
    registrationOutcomeUnknown = true;
    console.error('Vendor registration RPC failed', error instanceof Error ? error.message : 'Unknown error');
  }

  if (registrationOutcomeUnknown || (registrationError && !isDefiniteRpcRejection(registrationError))) {
    return apiFail(
      'REGISTRATION_STATUS_UNCONFIRMED',
      'We could not confirm whether your application was saved. Refresh your vendor profile before trying again.',
      503,
    );
  }

  if (registrationError) {
    const cleaned = serviceDb ? await removeRegistrationImages(serviceDb, uploadedPaths) : true;
    if (!cleaned) return apiFail('IMAGE_CLEANUP_FAILED', 'The image upload could not be safely cleaned up.', 500);
    if (registrationError.message.includes('vendor_exists')) return apiFail('DUPLICATE', 'You already have a vendor', 409);
    if (registrationError.message.includes('unauthorized')) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
    if (registrationError.message.includes('phone_verification_required')) {
      return apiFail('PHONE_VERIFICATION_REQUIRED', 'Verify your profile phone number before applying as an event vendor.', 403);
    }
    if (registrationError.message.includes('invalid_business_type')) return apiFail('VALIDATION_ERROR', 'Choose valid business categories', 400);
    if (registrationError.message.includes('invalid_name')) return apiFail('VALIDATION_ERROR', 'Vendor name must contain letters or numbers', 400);
    return apiFail('DB_ERROR', 'Unable to complete vendor registration.', 400);
  }

  const createdRecord = (created ?? {}) as { vendor_id?: string; slug?: string | null };
  const vendorId = createdRecord.vendor_id;
  if (!vendorId) {
    return apiFail(
      'REGISTRATION_STATUS_UNCONFIRMED',
      'We could not confirm whether your application was saved. Refresh your vendor profile before trying again.',
      503,
    );
  }
  const { data } = await supabase
    .from('vendors')
    .select('id,name,slug,description,logo_url,cover_url,business_type,business_types,status,kind,created_at')
    .eq('id', vendorId)
    .maybeSingle();
  const normalizedTypes = normalizeVendorBusinessTypes({
    businessTypes: registrationBody.businessTypes,
    businessType: registrationBody.businessType,
  });
  const fallbackVendor = {
    id: vendorId,
    name: registrationBody.name,
    slug: createdRecord.slug ?? registrationBody.slug ?? null,
    description: registrationBody.description ?? null,
    logo_url: registrationBody.logoUrl || null,
    cover_url: registrationBody.coverUrl || null,
    business_type: normalizedTypes[0] ?? null,
    business_types: normalizedTypes,
    status: 'pending',
    kind: registrationBody.vendorKind,
    created_at: new Date().toISOString(),
  };
  return apiOk(data ?? fallbackVendor, { status: 201 });
}
