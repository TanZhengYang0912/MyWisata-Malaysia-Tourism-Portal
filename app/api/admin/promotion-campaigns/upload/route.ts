import crypto from 'node:crypto';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { validateMagicBytes } from '@/lib/kyc/magic-bytes';

// Admin event-poster upload, reusing the event-posters bucket (20260928030000
// migration) under a campaigns/ prefix. Unlike the vendor-scoped upload route
// (app/api/vendors/[vendorId]/event-promotions/upload), admin isn't uploading
// under a vendor's own folder, so this goes through the service client rather
// than the bucket's vendor-ownership storage policy.
const BUCKET = 'event-posters';
const MAX_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function safeName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'poster';
}

export async function POST(request: Request) {
  const auth = await requireStaffPermission('admin.promotion_campaign.manage');
  if (auth.response) return auth.response;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return apiFail('INVALID_REQUEST', 'Upload request must be valid multipart form data.', 400);
  }
  const file = formData.get('file');
  if (!(file instanceof File)) return apiFail('INVALID_FILE', 'Choose a poster image to upload.', 422);
  if (!IMAGE_TYPES.has(file.type)) return apiFail('INVALID_FILE_TYPE', 'Upload a JPG, PNG, or WebP image.', 422);
  if (file.size > MAX_BYTES) return apiFail('FILE_TOO_LARGE', 'Files must be 10 MB or smaller.', 422);
  // The declared type comes from the browser; check the bytes really are that kind of image.
  const bytes = await file.arrayBuffer();
  if (!(await validateMagicBytes(bytes, file.type))) return apiFail('INVALID_FILE_CONTENT', 'This file is not a valid JPG, PNG, or WebP image.', 422);

  // Home event card photos (app/api/admin/home-event-cards) live under their own prefix so their cleanup never touches posters.
  const folder = formData.get('purpose') === 'home-card' ? 'home-cards' : 'campaigns';
  const service = createServiceClient();
  const path = [folder, crypto.randomUUID() + '-' + safeName(file.name)].join('/');
  const { error } = await service.storage.from(BUCKET).upload(path, bytes, {
    contentType: file.type,
    cacheControl: '3600',
    upsert: false,
  });
  if (error) {
    console.error('[promotion-campaigns/upload] storage upload failed:', error);
    return apiFail('UPLOAD_FAILED', 'Unable to upload campaign poster', 500);
  }

  const { data: publicUrl } = service.storage.from(BUCKET).getPublicUrl(path);
  return apiOk({ url: publicUrl.publicUrl, path });
}
