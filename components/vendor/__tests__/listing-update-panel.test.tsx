import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, installTestDom, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), confirm: vi.fn(), feedback: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { exists: () => false } }) }));
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: mocks.feedback }) }));
vi.mock('@/components/providers/app-dialog', () => ({ useAppDialog: () => ({ confirm: mocks.confirm }) }));

import { ListingUpdatePanel } from '../listing-update-panel';
import type { ListingVersion } from '@/lib/vendor/listing-version';

const update: ListingVersion = { id: 'u1', status: 'pending_review', proposed: { name: 'Night walk' }, review_note: null, updated_at: '2026-12-26T00:00:00+00:00' };
const reload = vi.fn();
let document: ReturnType<typeof installTestDom>;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import('react-dom/client')); });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue(true);
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ data: {} }) });
  vi.stubGlobal('fetch', mocks.fetch);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

const render = (props: { update?: ListingVersion; canEdit?: boolean; sharedElsewhere?: boolean } = {}) => act(async () => {
  root.render(<ListingUpdatePanel vendorId="v1" product={{ id: 'p1', name: 'Walk', sold_elsewhere: props.sharedElsewhere }} update={props.update ?? update} canEdit={props.canEdit ?? true} onEdit={vi.fn()} onWithdrawn={reload} />);
});
const buttons = () => findElements(container, (element) => element.tagName === 'BUTTON');
const withdraw = () => act(async () => { buttons().find((button) => button.textContent.includes('listingUpdate.withdraw'))!.click(); });

describe('ListingUpdatePanel', () => {
  it('withdraws the update on screen after a confirmation', async () => {
    await render();
    mocks.confirm.mockResolvedValueOnce(false);
    await withdraw();
    expect(mocks.fetch).not.toHaveBeenCalled();
    await withdraw();
    expect(mocks.fetch).toHaveBeenCalledWith(`/api/vendors/v1/products/p1/version?expectedVersion=${encodeURIComponent(update.updated_at)}`, { method: 'DELETE' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads after a refusal, because the update changed meanwhile', async () => {
    mocks.fetch.mockResolvedValue({ ok: false, json: async () => ({ error: { message: 'Already reviewed' } }) });
    await render();
    await withdraw();
    expect(mocks.feedback).toHaveBeenCalledWith('error', 'Already reviewed');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([['a reader', { canEdit: false }], ['a listing other outlets sell', { sharedElsewhere: true }], ['a rejected update', { update: { ...update, status: 'rejected' as const, review_note: 'Wrong photo' } }]])('offers no action for %s', async (_label, props) => {
    await render(props);
    expect(buttons()).toEqual([]);
  });
});
