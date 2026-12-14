import crypto from 'node:crypto';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { readBoundedFormData, RequestBodyError } from '@/lib/validation/request-body';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { validateMagicBytes } from '@/lib/kyc/magic-bytes';
import { MEDIA_RESERVE_FAILED, markVendorMediaObjectStored, reserveVendorMediaObject } from '@/lib/vendor/media-objects';

// Mirrors app/api/vendors/[vendorId]/media/upload/route.ts's validation shape,
// against the dedicated event-posters bucket (20260928030000 migration).
const BUCKET = 'event-posters';
const MAX_BYTES = 10 * 1024 * 1024;
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const STORAGE_UPLOAD_TIMEOUT_MS = 25_000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface Props { params: Promise<{ vendorId: string }> }

function safeName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'poster';
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new RequestBodyError('timeout')), timeoutMs);
    promise.then(resolve, reject);
  }).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], {
    allowEventVendor: true,
    includeOutlets: false,
  });
  if (!access.ok) return access.response;

  let formData: FormData;
  try {
    formData = await readBoundedFormData(request, MAX_BYTES + MULTIPART_OVERHEAD_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      if (error.code === 'too_large') return apiFail('FILE_TOO_LARGE', 'Files must be 10 MB or smaller.', 413);
      if (error.code === 'timeout') return apiFail('UPLOAD_TIMEOUT', 'Upload timed out. Please try again.', 408);
    }
    return apiFail('INVALID_FORM_DATA', 'Expected a multipart form upload.', 400);
  }
  const file = formData.get('file');
  if (!(file instanceof File)) return apiFail('INVALID_FILE', 'Choose a poster image to upload.', 422);
  if (!IMAGE_TYPES.has(file.type)) return apiFail('INVALID_FILE_TYPE', 'Upload a JPG, PNG, or WebP image.', 422);
  if (file.size > MAX_BYTES) return apiFail('FILE_TOO_LARGE', 'Files must be 10 MB or smaller.', 422);
  // The declared type comes from the browser; check the bytes really are that kind of image.
  const bytes = await file.arrayBuffer();
  if (!(await validateMagicBytes(bytes, file.type))) return apiFail('INVALID_FILE_CONTENT', 'This file is not a valid JPG, PNG, or WebP image.', 422);

  const path = [vendorId, crypto.randomUUID() + '-' + safeName(file.name)].join('/');
  const reserved = await reserveVendorMediaObject(access.access.serviceDb, { bucket: BUCKET, path, vendorId, userId: access.access.userId, purpose: 'event_poster' });
  if (!reserved.ok) return apiFail(MEDIA_RESERVE_FAILED.code, MEDIA_RESERVE_FAILED.message, MEDIA_RESERVE_FAILED.status);
  let uploadResult: { error: { message?: string } | null };
  try {
    uploadResult = await withTimeout(
      access.access.serviceDb.storage.from(BUCKET).upload(path, bytes, {
        contentType: file.type,
        cacheControl: '3600',
        upsert: false,
      }),
      STORAGE_UPLOAD_TIMEOUT_MS,
    );
  } catch (error) {
    if (error instanceof RequestBodyError && error.code === 'timeout') {
      console.error('[event-promotions/upload] storage upload timed out');
      return apiFail('UPLOAD_TIMEOUT', 'Poster upload timed out. Please try again.', 504);
    }
    console.error('[event-promotions/upload] storage upload threw:', error instanceof Error ? error.message : error);
    return apiFail('UPLOAD_FAILED', 'Unable to upload poster image.', 500);
  }
  if (uploadResult.error) {
    console.error('[event-promotions/upload] storage upload failed:', uploadResult.error.message);
    return apiFail('UPLOAD_FAILED', 'Unable to upload poster image.', 500);
  }
  await markVendorMediaObjectStored(access.access.serviceDb, reserved.objectId);

  const { data: publicUrl } = access.access.serviceDb.storage.from(BUCKET).getPublicUrl(path);
  return apiOk({ url: publicUrl.publicUrl, path });
}
