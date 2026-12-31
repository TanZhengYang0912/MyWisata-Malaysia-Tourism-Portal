import { describe, expect, it } from 'vitest';
import { readBoundedFormData, readBoundedText } from '../request-body';

describe('bounded binary multipart', () => {
  it('keeps valid binary files intact', async () => {
    const form = new FormData(); form.set('image', new File([new Uint8Array([0, 255, 42])], 'test.jpg'));
    const parsed = await readBoundedFormData(new Request('http://localhost', { method: 'POST', body: form }), 4096);
    expect(new Uint8Array(await (parsed.get('image') as File).arrayBuffer())).toEqual(new Uint8Array([0, 255, 42]));
  });
  it('rejects actual streamed bytes even without a length header', async () => {
    const request = new Request('http://localhost', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=test' }, body: 'a'.repeat(50) });
    await expect(readBoundedFormData(request, 10)).rejects.toMatchObject({ code: 'too_large' });
  });
  it('rejects declared oversize and aborted requests before parsing', async () => {
    const controller = new AbortController(); controller.abort();
    const request = () => new Request('http://localhost', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=test', 'content-length': '100' }, body: 'x' });
    await expect(readBoundedFormData(request(), 50)).rejects.toMatchObject({ code: 'too_large' });
    await expect(readBoundedFormData(request(), 500, controller.signal)).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('bounded text reader', () => {
  it('reads valid UTF-8 text within byte limit', async () => {
    const request = new Request('http://localhost', { method: 'POST', body: '{"ok":true}' });
    await expect(readBoundedText(request, 64)).resolves.toBe('{"ok":true}');
  });

  it('rejects oversize streamed text and aborts slow readers cleanly', async () => {
    const oversize = new Request('http://localhost', { method: 'POST', body: 'x'.repeat(50) });
    await expect(readBoundedText(oversize, 10)).rejects.toMatchObject({ code: 'too_large' });

    const controller = new AbortController();
    let cancelled = false;
    const slowStream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => undefined);
      },
      cancel() {
        cancelled = true;
      },
    });
    const slowRequest = new Request('http://localhost', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: slowStream,
      // @ts-expect-error Node undici requires duplex for ReadableStream request bodies.
      duplex: 'half',
    });
    const pending = readBoundedText(slowRequest, 1024, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'timeout' });
    expect(cancelled).toBe(true);
  });
});
