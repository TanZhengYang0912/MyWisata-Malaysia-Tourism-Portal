import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ImageUploadError,
  POSTER_MAX_BYTES,
  prepareImageForUpload,
  uploadVendorEventPoster,
} from '../prepare-image-upload';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('prepareImageForUpload', () => {
  it('rejects unsupported file types immediately', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'poster.pdf', { type: 'application/pdf' });
    await expect(prepareImageForUpload(file)).rejects.toMatchObject({
      name: 'ImageUploadError',
      code: 'invalid_type',
    });
  });

  it('returns small valid images unchanged without re-encoding', async () => {
    const file = new File([new Uint8Array(120 * 1024)], 'poster.png', { type: 'image/png' });
    const result = await prepareImageForUpload(file);
    expect(result).toBe(file);
  });

  it('rejects files larger than the max size when compression is unavailable', async () => {
    const oversized = new File([new Uint8Array(POSTER_MAX_BYTES + 1)], 'huge.png', { type: 'image/png' });
    await expect(prepareImageForUpload(oversized)).rejects.toMatchObject({
      name: 'ImageUploadError',
      code: 'too_large',
    });
  });

  it('downscales and compresses large images to WebP when browser canvas is available', async () => {
    const close = vi.fn();
    const drawImage = vi.fn();
    const compressedPayload = new Uint8Array(80 * 1024);
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        drawImage,
      })),
      toBlob: vi.fn((cb: (blob: Blob | null) => void, mimeType: string) => {
        cb(new Blob([compressedPayload], { type: mimeType }));
      }),
    };

    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 3200, height: 2400, close })));
    vi.stubGlobal('document', { createElement: vi.fn(() => fakeCanvas) });

    const original = new File([new Uint8Array(2 * 1024 * 1024)], 'event-banner.png', { type: 'image/png' });
    const prepared = await prepareImageForUpload(original);

    expect(fakeCanvas.width).toBe(1600);
    expect(fakeCanvas.height).toBe(1200);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(prepared.type).toBe('image/webp');
    expect(prepared.name).toBe('event-banner.webp');
    expect(prepared.size).toBe(compressedPayload.byteLength);
  });

  it('keeps the original file if re-encoding produces a larger payload', async () => {
    const close = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        drawImage: vi.fn(),
      })),
      toBlob: vi.fn((cb: (blob: Blob | null) => void, mimeType: string) => {
        cb(new Blob([new Uint8Array(900 * 1024)], { type: mimeType }));
      }),
    };

    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1200, height: 900, close })));
    vi.stubGlobal('document', { createElement: vi.fn(() => fakeCanvas) });

    const original = new File([new Uint8Array(500 * 1024)], 'already-compact.webp', { type: 'image/webp' });
    const prepared = await prepareImageForUpload(original);

    expect(prepared).toBe(original);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('uploadVendorEventPoster', () => {
  it('uploads the prepared file and returns the poster URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ data: { url: 'https://cdn.example/event-posters/v1/p.webp', path: 'v1/p.webp' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const file = new File([new Uint8Array(1024)], 'poster.webp', { type: 'image/webp' });
    const result = await uploadVendorEventPoster('vendor-1', file);

    expect(result.url).toBe('https://cdn.example/event-posters/v1/p.webp');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/vendors/vendor-1/event-promotions/upload',
      expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
    );
  });

  it('handles non-JSON proxy error responses gracefully without throwing SyntaxError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>502 Bad Gateway</html>', { status: 502 })));

    const file = new File([new Uint8Array(1024)], 'poster.png', { type: 'image/png' });
    await expect(uploadVendorEventPoster('vendor-1', file)).rejects.toBeInstanceOf(ImageUploadError);
  });

  it('maps 413 and 504 server responses to typed error codes', async () => {
    const file = new File([new Uint8Array(1024)], 'poster.png', { type: 'image/png' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Payload Too Large', { status: 413 })));
    await expect(uploadVendorEventPoster('vendor-1', file)).rejects.toMatchObject({ code: 'too_large' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Gateway Timeout', { status: 504 })));
    await expect(uploadVendorEventPoster('vendor-1', file)).rejects.toMatchObject({ code: 'timeout' });
  });

  it('aborts stalled requests after timeoutMs and throws a timeout error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortError = new Error('The operation was aborted.');
          abortError.name = 'AbortError';
          reject(abortError);
        });
      })),
    );

    const file = new File([new Uint8Array(1024)], 'poster.png', { type: 'image/png' });
    await expect(uploadVendorEventPoster('vendor-1', file, { timeoutMs: 20 })).rejects.toMatchObject({
      name: 'ImageUploadError',
      code: 'timeout',
    });
  });
});
