import { act, useEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installTestDom } from '@/components/shared/__tests__/render-test-dom';
import { useAiDraftOutcome } from '../use-ai-draft-outcome';

let root: ReturnType<typeof import('react-dom/client').createRoot>;
let createRoot: typeof import('react-dom/client').createRoot;
let document: ReturnType<typeof installTestDom>;
let hook: ReturnType<typeof useAiDraftOutcome>;
const fetchMock = vi.fn();
const sent = () => fetchMock.mock.calls.map(([url, init]) => [String(url).split('/').pop(), JSON.parse(init.body).outcome]);

function Probe({ vendorId }: { vendorId: string }) {
  const outcome = useAiDraftOutcome(vendorId);
  useEffect(() => { hook = outcome; });
  return null;
}

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import('react-dom/client')); });
beforeEach(async () => {
  fetchMock.mockReset().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', fetchMock);
  root = createRoot(document.createElement('div') as unknown as Element);
  await act(async () => root.render(<Probe vendorId="vendor-1" />));
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe('useAiDraftOutcome', () => {
  it('reports each draft once', () => {
    hook.settle('discarded');
    expect(fetchMock).not.toHaveBeenCalled();
    hook.track('a');
    hook.settle('applied');
    hook.settle('discarded');
    expect(sent()).toEqual([['a', 'applied']]);
  });

  it('counts a replaced draft and a draft left open on close as discarded', async () => {
    hook.track('a');
    hook.track('b');
    expect(sent()).toEqual([['a', 'discarded']]);
    await act(async () => root.render(null));
    expect(sent()).toEqual([['a', 'discarded'], ['b', 'discarded']]);
  });

  it('keeps the draft with the business it was made for', async () => {
    hook.track('a');
    await act(async () => root.render(<Probe vendorId="vendor-2" />));
    hook.settle('applied');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/vendors/vendor-1/ai/generations/a');
  });

  it('sends nothing when the server returned no id', () => {
    hook.track(undefined);
    hook.settle('applied');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
