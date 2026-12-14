'use client';

export const POSTER_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const POSTER_MAX_BYTES = 10 * 1024 * 1024;
export const POSTER_UPLOAD_TIMEOUT_MS = 30_000;

const DEFAULT_MAX_INPUT_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_LONG_SIDE = 1600;
const DEFAULT_COMPRESS_ABOVE_BYTES = 350 * 1024;
const DEFAULT_WEBP_QUALITY = 0.82;
const DEFAULT_JPEG_QUALITY = 0.84;

export type ImageUploadErrorCode = 'invalid_type' | 'too_large' | 'timeout' | 'upload_failed';

export class ImageUploadError extends Error {
  constructor(
    public readonly code: ImageUploadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ImageUploadError';
  }
}

export interface PrepareImageOptions {
  allowedTypes?: readonly string[];
  maxBytes?: number;
  maxInputBytes?: number;
  maxLongSide?: number;
  compressAboveBytes?: number;
  quality?: number;
}

function replaceExtension(name: string, mimeType: string): string {
  const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
  const base = name.replace(/\.[^./\\]+$/, '') || 'poster';
  return `${base}.${ext}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

async function decodeImage(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Image decode failed'));
      element.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

/**
 * Validates and downscales/compresses large browser-selected images before upload
 * so multi-megabyte phone photos and Canva exports upload quickly through the proxy.
 */
export async function prepareImageForUpload(
  file: File,
  options: PrepareImageOptions = {},
): Promise<File> {
  const allowedTypes = options.allowedTypes ?? POSTER_IMAGE_TYPES;
  const maxBytes = options.maxBytes ?? POSTER_MAX_BYTES;
  const maxInputBytes = Math.max(maxBytes, options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES);
  const maxLongSide = options.maxLongSide ?? DEFAULT_MAX_LONG_SIDE;
  const compressAboveBytes = options.compressAboveBytes ?? DEFAULT_COMPRESS_ABOVE_BYTES;
  const quality = options.quality ?? DEFAULT_WEBP_QUALITY;

  if (!allowedTypes.includes(file.type)) {
    throw new ImageUploadError('invalid_type', 'Upload a JPG, PNG, or WebP image.');
  }
  if (file.size > maxInputBytes) {
    throw new ImageUploadError('too_large', 'Files must be 10 MB or smaller.');
  }
  if (file.size <= compressAboveBytes && file.size <= maxBytes) {
    return file;
  }

  let candidate = file;
  if (typeof document !== 'undefined') {
    let decoded: Awaited<ReturnType<typeof decodeImage>> | null = null;
    try {
      decoded = await decodeImage(file);
      const { source, width, height } = decoded;
      if (width > 0 && height > 0) {
        const scale = Math.min(1, maxLongSide / Math.max(width, height));
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

          let encoded: Blob | null = null;
          if (allowedTypes.includes('image/webp')) {
            const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
            if (webpBlob && webpBlob.type === 'image/webp') {
              encoded = webpBlob;
            }
          }
          if (!encoded) {
            const fallbackType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
            const fallbackQuality = fallbackType === 'image/jpeg' ? Math.min(0.92, Math.max(quality, DEFAULT_JPEG_QUALITY)) : undefined;
            const fallbackBlob = await canvasToBlob(canvas, fallbackType, fallbackQuality);
            if (fallbackBlob && allowedTypes.includes(fallbackBlob.type)) {
              encoded = fallbackBlob;
            }
          }

          if (encoded && encoded.size > 0 && (encoded.size < file.size || (file.size > maxBytes && encoded.size <= maxBytes))) {
            candidate = new File([encoded], replaceExtension(file.name, encoded.type), {
              type: encoded.type,
              lastModified: file.lastModified,
            });
          }
        }
      }
    } catch {
      // Fall back to the original file if client-side canvas decoding is unavailable or fails.
    } finally {
      decoded?.cleanup();
    }
  }

  if (candidate.size > maxBytes) {
    throw new ImageUploadError('too_large', 'Files must be 10 MB or smaller.');
  }

  return candidate;
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError')
    || (typeof error === 'object' && error !== null && 'name' in error && (error as { name?: unknown }).name === 'AbortError')
  );
}

export async function uploadVendorEventPoster(
  vendorId: string,
  file: File,
  options: { timeoutMs?: number; prepare?: PrepareImageOptions } = {},
): Promise<{ url: string; path?: string }> {
  const prepared = await prepareImageForUpload(file, options.prepare);
  const formData = new FormData();
  formData.append('file', prepared);

  const timeoutMs = options.timeoutMs ?? POSTER_UPLOAD_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`/api/vendors/${vendorId}/event-promotions/upload`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({})) as {
      data?: { url?: string; path?: string };
      error?: { message?: string };
    };
    if (!response.ok || !body.data?.url) {
      if (response.status === 413) {
        throw new ImageUploadError('too_large', body.error?.message ?? 'Files must be 10 MB or smaller.');
      }
      if (response.status === 408 || response.status === 504) {
        throw new ImageUploadError('timeout', body.error?.message ?? 'Upload timed out.');
      }
      throw new ImageUploadError('upload_failed', body.error?.message ?? '');
    }
    return { url: body.data.url, path: body.data.path };
  } catch (error) {
    if (error instanceof ImageUploadError) throw error;
    if (isAbortError(error)) {
      throw new ImageUploadError('timeout', 'Upload timed out.');
    }
    throw new ImageUploadError('upload_failed', error instanceof Error ? error.message : '');
  } finally {
    clearTimeout(timer);
  }
}
