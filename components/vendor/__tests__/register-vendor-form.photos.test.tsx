import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, installTestDom, TestEvent, type TestDocument, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ vendorKind: 'shop' as 'shop' | 'event', pickPhotos: undefined as undefined | (() => void) }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('react-hook-form', () => ({
  Controller: () => null,
  useWatch: ({ name }: { name: string }) => (name === 'vendorKind' ? mocks.vendorKind : []),
  useForm: () => ({
    control: {},
    register: (name: string) => ({ name }),
    handleSubmit: (submit: (data: unknown) => Promise<void>) => () => submit({ vendorKind: mocks.vendorKind, name: 'Kedai' }),
    setValue: vi.fn(),
    clearErrors: vi.fn(),
    formState: { errors: {}, isSubmitting: false },
  }),
}));
vi.mock('@/components/ui/checkbox', () => ({ Checkbox: () => null }));
vi.mock('@/components/vendor/vendor-registration-image-field', () => ({ default: () => null }));
vi.mock('@/components/vendor/vendor-registration-gallery-field', () => ({
  default: ({ files, onFilesChange }: { files: File[]; onFilesChange: (files: File[]) => void }) => {
    mocks.pickPhotos = () => onFilesChange([1, 2, 3].map((number) => new File(['x'], `photo-${number}.png`, { type: 'image/png' })));
    return <div data-photo-field={files.length} />;
  },
}));

import RegisterVendorForm from '@/components/vendor/register-vendor-form';

let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof import('react-dom/client').createRoot>;
let document: TestDocument;
let container: TestElement;
const fetchMock = vi.fn();

const photoFields = () => findElements(container, (element) => element.getAttribute('data-photo-field') !== null);
async function show(vendorKind: 'shop' | 'event') {
  mocks.vendorKind = vendorKind;
  await act(async () => { root.render(<RegisterVendorForm />); });
}

describe('RegisterVendorForm photos', () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import('react-dom/client'));
  });

  beforeEach(async () => {
    fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: { id: 'vendor-1' } }) });
    vi.stubGlobal('fetch', fetchMock);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  });

  it('offers the photo field to a shop and not to an event vendor', async () => {
    await show('shop');
    expect(photoFields()).toHaveLength(1);
    await show('event');
    expect(photoFields()).toHaveLength(0);
  });

  it('does not send photos chosen before switching to event vendor, and keeps them for switching back', async () => {
    await show('shop');
    await act(async () => { mocks.pickPhotos?.(); });
    expect(photoFields()[0].getAttribute('data-photo-field')).toBe('3');

    await show('event');
    const form = findElements(container, (element) => element.tagName === 'FORM')[0];
    await act(async () => { form.dispatchEvent(new TestEvent('submit', { bubbles: true })); });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get('vendorKind')).toBe('event');
    expect(body.getAll('galleryFiles')).toEqual([]);

    await show('shop');
    expect(photoFields()[0].getAttribute('data-photo-field')).toBe('3');
  });
});
