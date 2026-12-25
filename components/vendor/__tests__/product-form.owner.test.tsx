import { act, type ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, findOne, installTestDom, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const { foodId, activityId, retailId } = vi.hoisted(() => ({
  foodId: '33333333-3333-4333-8333-333333333333',
  activityId: '44444444-4444-4444-8444-444444444444',
  retailId: '55555555-5555-4555-8555-555555555555',
}));
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), success: vi.fn(), suggestion: null as unknown }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('next/image', () => ({ default: ({ src }: { src: string }) => <i data-photo={src} /> }));
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('@/components/providers/app-dialog', () => ({ useAppDialog: () => ({ confirm: vi.fn(async () => true) }) }));
vi.mock('@/components/vendor/product-media-uploader', () => ({
  default: ({ kind = 'image', value, onUploaded }: { kind?: string; value?: string | null; onUploaded: (media: object) => void }) => (
    <button type="button" data-upload={kind === 'digital' ? 'digital' : value === null ? 'gallery' : 'cover'} onClick={() => onUploaded({ url: 'https://cdn.example.invalid/new.jpg', fileName: 'new.jpg' })} />
  ),
}));
vi.mock('@/components/vendor/ai-writing-assistant', () => ({
  default: ({ onGenerate, onApply }: { onGenerate: () => void; onApply?: () => void }) => (
    <><button type="button" data-ai="generate" onClick={onGenerate} />{onApply && <button type="button" data-ai="apply" onClick={onApply} />}</>
  ),
}));
vi.mock('@/components/vendor/product-type-selector', () => ({
  ProductTypeSelector: ({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) => (
    <button type="button" data-types={value.join(',')} onClick={() => onChange([])} />
  ),
}));
vi.mock('@/lib/supabase/client', () => {
  const rows = { outlets: [], categories: [{ id: foodId, name: 'Food', slug: 'food' }, { id: activityId, name: 'Activity', slug: 'activity' }, { id: retailId, name: 'Retail', slug: 'retail' }] };
  const client = {
    from: (table: keyof typeof rows) => {
      const query = { select: () => query, eq: () => query, in: () => query, order: () => query, then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows[table] }).then(resolve) };
      return query;
    },
  };
  return { createClient: () => client };
});

import { OWNER_LISTING_FIELDS } from '@/lib/validation/vendor-schemas';
import ProductForm from '../product-form';

type FormProps = ComponentProps<typeof ProductForm>;
const saved: NonNullable<FormProps['initialData']> = {
  id: 'product-1', outletId: 'outlet-1', categoryId: foodId, name: 'Nasi lemak', description: 'Old text',
  productType: 'food', reviewStatus: 'approved', basePrice: 12, requiresBooking: false, coverUrl: 'https://cdn.example.invalid/cover.jpg',
  tags: ['rice'], typeSlugs: ['cafe-dessert'], gallery: [{ url: 'https://cdn.example.invalid/saved.jpg' }], availableStock: 4, lowStockThreshold: 2,
};

let document: ReturnType<typeof installTestDom>;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import('react-dom/client')); });
beforeEach(() => {
  mocks.fetch.mockReset().mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => ({ data: url.endsWith('/suggestions') ? { suggestion: mocks.suggestion } : { review_status: 'approved' } }),
  }));
  mocks.success.mockReset();
  vi.stubGlobal('fetch', mocks.fetch);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

async function render(props: Partial<FormProps> = {}) {
  await act(async () => {
    root.render(<ProductForm vendorId="vendor-1" contentOnly initialData={saved} onSuccess={mocks.success} {...props} />);
  });
}
const field = (name: string) => findElements(container, (element) => (element.getAttribute('name') ?? (element as unknown as { name?: string }).name) === name)[0];
async function change(name: string, value: string) {
  const element = field(name) as unknown as Record<string, { onChange: (event: unknown) => void }>;
  const propsKey = Object.keys(element).find((key) => key.startsWith('__reactProps'))!;
  await act(async () => { element[propsKey].onChange({ type: 'change', target: { name, value } }); });
}
async function click(attribute: string, value?: string) {
  const element = findOne(container, (item) => item.hasAttribute(attribute) && (value === undefined || item.getAttribute(attribute) === value));
  await act(async () => { element.click(); });
}
const saveButton = () => findOne(container, (element) => element.tagName === 'BUTTON' && element.textContent.includes('productForm.submitReview'));
async function save() { await act(async () => { saveButton().click(); }); }
const sent = () => mocks.fetch.mock.calls.filter(([, init]) => init.method === 'PATCH').map(([, init]) => JSON.parse(init.body));
const notice = () => container.textContent.includes('productForm.ownerReviewNotice');

describe('ProductForm for owners', () => {
  it('shows content fields only', async () => {
    await render({ initialData: { ...saved, productType: 'activity', requiresBooking: true } });
    for (const name of ['name', 'description', 'categoryId', 'tags']) expect(field(name), name).toBeDefined();
    expect(findElements(container, (element) => element.hasAttribute('data-types'))[0].getAttribute('data-types')).toBe('cafe-dessert');
    expect(findElements(container, (element) => element.hasAttribute('data-upload')).map((element) => element.getAttribute('data-upload'))).toEqual(['cover', 'gallery']);
    for (const name of ['productType', 'basePrice', 'requiresBooking', 'ticketEntryPolicy', 'availableStock', 'lowStockThreshold', 'defaultCapacity', 'digitalAssetUrl', 'outletId']) {
      expect(field(name), name).toBeUndefined();
    }
    for (const text of ['productForm.outletRequired', 'productForm.availability', 'productForm.saveDraft']) expect(container.textContent).not.toContain(text);
  });

  it('hides the digital file of a digital listing', async () => {
    await render({ initialData: { ...saved, productType: 'digital' } });
    expect(findElements(container, (element) => element.getAttribute('data-upload') === 'digital')).toEqual([]);
    expect(field('digitalAssetUrl')).toBeUndefined();
  });

  it('sends only what changed', async () => {
    await render();
    await change('description', 'New text');
    await save();
    expect(sent()).toEqual([{ description: 'New text' }]);
    expect(mocks.success).toHaveBeenCalledTimes(1);
  });

  it('sends cleared text, tags and types as empty values', async () => {
    await render();
    await click('data-types');
    await change('description', '');
    await change('tags', '');
    await save();
    expect(sent()).toEqual([{ description: '', tags: [], typeSlugs: [] }]);
  });

  it('keeps a published listing from losing its cover', async () => {
    await render();
    const showUrl = findOne(container, (element) => element.tagName === 'BUTTON' && element.textContent === 'productForm.imageUrlPlaceholder');
    await act(async () => { showUrl.click(); });
    await change('coverUrl', '');
    await save();
    expect(sent()).toEqual([]);
    expect(container.textContent).toContain('formErrors.coverNeeded');
  });

  it('adds photos but offers no remove button on the saved ones', async () => {
    await render();
    const removeButtons = () => findElements(container, (element) => element.getAttribute('aria-label') === 'productForm.removeGalleryImage');
    expect(removeButtons()).toHaveLength(0);
    await click('data-upload', 'gallery');
    expect(removeButtons()).toHaveLength(1);
    await save();
    expect(sent()).toEqual([{ gallery: [{ url: 'https://cdn.example.invalid/new.jpg', alt: 'new.jpg' }] }]);
  });

  it('cannot save without a change, also after undoing one', async () => {
    await render();
    expect(saveButton().disabled).toBe(true);
    await change('name', 'Other name');
    expect(saveButton().disabled).toBe(false);
    await change('name', 'Nasi lemak');
    expect(saveButton().disabled).toBe(true);
    await save();
    expect(sent()).toEqual([]);
  });

  it('never sends a field the route refuses', async () => {
    await render();
    await change('name', 'New name');
    await change('categoryId', retailId);
    await change('categoryId', foodId);
    await change('tags', 'rice, spicy');
    await click('data-upload', 'cover');
    await save();
    expect(sent()).toHaveLength(1);
    for (const key of Object.keys(sent()[0])) expect(OWNER_LISTING_FIELDS).toContain(key);
  });

  it.each([
    ['approved activity', { productType: 'activity', categoryId: activityId }, 'approved', true],
    ['approved bookable food', { requiresBooking: true }, 'approved', true],
    ['approved food', {}, 'approved', false],
    ['pending activity', { productType: 'activity', categoryId: activityId }, 'pending_review', false],
  ] as const)('warns before saving an %s only when it goes back to review', async (_label, data, reviewStatus, expected) => {
    await render({ initialData: { ...saved, ...data, reviewStatus } });
    expect(notice()).toBe(false);
    await click('data-types');
    expect(notice()).toBe(false);
    await change('description', 'New text');
    expect(notice()).toBe(expected);
  });

  it('warns when the new category needs review', async () => {
    await render();
    await change('categoryId', activityId);
    expect(notice()).toBe(true);
  });
});

describe('product types on a manager save', () => {
  const manager = { contentOnly: false };

  it('sends only the changed field, so the saved types stay', async () => {
    await render(manager);
    await change('name', 'New name');
    await save();
    expect(sent()).toEqual([{ name: 'New name', submissionMode: 'review' }]);
  });

  it('clears them on purpose', async () => {
    await render(manager);
    await click('data-types');
    await save();
    expect(sent()).toEqual([{ typeSlugs: [] }]);
  });

  it('keeps them when an AI suggestion names the same category', async () => {
    mocks.suggestion = { title: 'Nasi lemak special', description: 'Better text', tags: ['rice'], category: 'Food' };
    await render({ ...manager });
    await click('data-ai', 'generate');
    await click('data-ai', 'apply');
    expect(findOne(container, (element) => element.hasAttribute('data-types')).getAttribute('data-types')).toBe('cafe-dessert');
  });

  it('still offers every manager field and the draft button', async () => {
    await render(manager);
    for (const name of ['productType', 'basePrice', 'availableStock']) expect(field(name), name).toBeDefined();
    expect(container.textContent).toContain('productForm.saveDraft');
    expect(saveButton().disabled).toBe(false);
    expect(notice()).toBe(false);
  });
});
