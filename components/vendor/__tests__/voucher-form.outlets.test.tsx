import { act, type ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, findOne, installTestDom, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ outlets: [] as { id: string; name: string }[] }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t, i18n: { resolvedLanguage: 'en' } }) };
});
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('@/components/vendor/action-confirmation-dialog', () => ({ default: ({ open }: { open: boolean }) => (open ? <i data-confirm /> : null) }));

import VoucherForm from '../voucher-form';

const first = { id: '11111111-1111-4111-8111-111111111111', name: 'KLCC' };
const second = { id: '22222222-2222-4222-8222-222222222222', name: 'Georgetown' };

let document: ReturnType<typeof installTestDom>;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import('react-dom/client')); });
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    json: async () => ({ data: { items: url.includes('/outlets') ? mocks.outlets : [], pagination: { totalPages: 1 } } }),
  })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

async function render(outlets: typeof mocks.outlets, props: Partial<ComponentProps<typeof VoucherForm>> = {}) {
  mocks.outlets = outlets;
  await act(async () => { root.render(<VoucherForm vendorId="vendor-1" isOutletManager {...props} />); });
}
const outletSelect = () => findElements(container, (element) => element.tagName === 'SELECT' && element.getAttribute('id') === 'voucher-outlet')[0];

describe('VoucherForm outlet choice', () => {
  it('lets a manager of several outlets choose one of them, never all outlets', async () => {
    await render([first, second]);
    expect(outletSelect().textContent).toBe('voucher.form.chooseOutletKLCCGeorgetown');
    expect(outletSelect().getAttribute('aria-required')).toBe('true');
    expect(container.textContent).not.toContain('voucher.form.allOutlets');
  });

  it('fixes the outlet of a manager with one outlet', async () => {
    await render([first], { initialOutletId: first.id });
    expect(outletSelect()).toBeUndefined();
    expect(findOne(container, (element) => element.tagName === 'INPUT' && element.getAttribute('aria-label') === 'voucher.form.assignedOutlet')).toBeDefined();
    expect(container.textContent).toContain('KLCC');
  });

  it('keeps one outlet or all outlets for the owner', async () => {
    await render([first, second], { isOutletManager: false });
    expect(outletSelect().textContent).toBe('voucher.form.allOutletsKLCCGeorgetown');
  });
});
