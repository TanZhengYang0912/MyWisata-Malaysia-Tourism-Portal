import React, { act } from 'react';
import { beforeAll, beforeEach, afterEach, expect, it, vi } from 'vitest';
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from '@/components/shared/__tests__/render-test-dom';
const mocks = vi.hoisted(() => ({ mapLocation: undefined as [number, number] | undefined, nearby: [] as { id: string; name: string; lat: number; lng: number }[], byId: {} as Record<string, { id: string; name: string; lat: number; lng: number }> }));
// A chainable stand-in for the places read: a by-id lookup ends in maybeSingle, the nearby read is awaited after limit.
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from: () => {
  let id: string | null = null;
  const chain: Record<string, unknown> = {};
  for (const name of ['select', 'gte', 'lte', 'limit']) chain[name] = () => chain;
  chain.eq = (column: string, value: string) => { if (column === 'id') id = value; return chain; };
  chain.maybeSingle = async () => ({ data: id ? mocks.byId[id] ?? null : null, error: null });
  chain.then = (resolve: (value: unknown) => void) => resolve({ data: mocks.nearby, error: null });
  return chain;
} }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en' } }) }));
vi.mock('@/components/providers/app-dialog', () => ({ useAppDialog: () => ({ confirm: vi.fn(), prompt: vi.fn() }) }));
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('@/components/map/map-view', () => ({ MapView: (props: { userLocation?: [number, number] }) => { mocks.mapLocation = props.userLocation; return <div />; } }));
import { EventLocationsEditor, toLocationPayload } from '../event-locations-editor';
import { formatEventDateRange, formatEventHours } from '@/lib/promotion-campaigns/locations';
let document: TestDocument, container: TestElement, root: ReturnType<typeof import('react-dom/client').createRoot>;
let createRoot: typeof import('react-dom/client').createRoot;
beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import('react-dom/client')); });
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container as unknown as Element); mocks.mapLocation = undefined; mocks.nearby = []; mocks.byId = {}; });
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });
async function click(label: string) { await act(async () => { findOne(container, element => element.tagName === 'BUTTON' && element.textContent.includes(label)).dispatchEvent(new TestEvent('click', { bubbles: true })); }); }
it('starts with no selected pin and invalid save, tracks the child draft, then persists explicit placement', async () => {
  const editing = vi.fn(), save = vi.fn();
  await act(async () => { root.render(<EventLocationsEditor campaignId={null} locations={[]} defaults={{ startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00' }} onLocalChange={save} onDraftChange={editing} />); });
  await click('promotionCampaigns.locations.add');
  expect(editing).toHaveBeenLastCalledWith(true);
  expect(mocks.mapLocation).toBeUndefined();
  expect(findOne(container, element => element.tagName === 'BUTTON' && element.textContent === 'promotionCampaigns.locations.save').disabled).toBe(true);
  await click('promotionCampaigns.locations.placePin');
  expect(mocks.mapLocation).toEqual([3.139, 101.6869]);
  const name = findElements(container, element => element.tagName === 'INPUT' && Boolean(element.parentNode?.textContent.includes('promotionCampaigns.locations.name')))[0];
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(name), 'value')?.set?.call(name, 'Main Hall'); name.dispatchEvent(new TestEvent('input', { bubbles: true })); });
  expect(findOne(container, element => element.tagName === 'BUTTON' && element.textContent === 'promotionCampaigns.locations.save').disabled).toBe(false);
  await click('promotionCampaigns.locations.save');
  expect(save).toHaveBeenCalledWith([expect.objectContaining({ name: 'Main Hall', lat: 3.139, lng: 101.6869 })]);
  expect(editing).toHaveBeenLastCalledWith(false);
});
it('sends the listed place only when the location carries one', () => {
  const base = { id: null, key: 'k', name: 'Main Hall', address: '', lat: 3.1, lng: 101.7, startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00' };
  expect(toLocationPayload({ ...base, placeId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' })).toMatchObject({ placeId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' });
  expect(toLocationPayload({ ...base, placeId: null })).toMatchObject({ placeId: null });
  expect(toLocationPayload(base)).not.toHaveProperty('placeId');
});

const NEAR = { id: '11111111-1111-4111-8111-111111111111', name: 'Central Market', lat: 3.1455, lng: 101.6957 };
const NEAREST = { id: '22222222-2222-4222-8222-222222222222', name: 'Merdeka Square', lat: 3.1395, lng: 101.687 };
const placeSelect = () => findElements(container, element => element.tagName === 'SELECT' && Boolean(element.parentNode?.textContent.includes('promotionCampaigns.locations.place')))[0];
async function choose(select: TestElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value')?.set?.call(select, value); select.dispatchEvent(new TestEvent('change', { bubbles: true })); });
}
async function startWithPin(save = vi.fn()) {
  await act(async () => { root.render(<EventLocationsEditor campaignId={null} locations={[]} defaults={{ startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00' }} onLocalChange={save} />); });
  await click('promotionCampaigns.locations.add');
  expect(placeSelect()).toBeUndefined();
  await click('promotionCampaigns.locations.placePin');
  const name = findElements(container, element => element.tagName === 'INPUT' && Boolean(element.parentNode?.textContent.includes('promotionCampaigns.locations.name')))[0];
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(name), 'value')?.set?.call(name, 'Main Hall'); name.dispatchEvent(new TestEvent('input', { bubbles: true })); });
  return save;
}
it('lists nearby listed places nearest first once a pin is set, and saves the chosen one or none', async () => {
  mocks.nearby = [NEAR, NEAREST];
  const save = await startWithPin();
  const select = placeSelect();
  expect(findElements(select, element => element.tagName === 'OPTION').map(option => option.textContent)).toEqual(['promotionCampaigns.locations.placeNone', 'Merdeka Square', 'Central Market']);
  await choose(select, NEAR.id);
  await click('promotionCampaigns.locations.save');
  expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ placeId: NEAR.id })]);
});
it('sends no listed place when "not at a listed place" is chosen', async () => {
  mocks.nearby = [NEAREST];
  const save = await startWithPin();
  await choose(placeSelect(), NEAREST.id);
  await choose(placeSelect(), '');
  await click('promotionCampaigns.locations.save');
  expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ placeId: null })]);
});
it('keeps an existing link that is not in the nearby result and shows it first', async () => {
  mocks.nearby = [NEAREST];
  mocks.byId = { [NEAR.id]: NEAR };
  await act(async () => { root.render(<EventLocationsEditor campaignId={null} locations={[{ id: null, key: 'k1', name: 'Hall', address: '', lat: 3.139, lng: 101.6869, startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00', placeId: NEAR.id }]} defaults={{ startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00' }} onLocalChange={vi.fn()} />); });
  await click('promotionCampaigns.locations.edit');
  const select = placeSelect();
  expect(select.value).toBe(NEAR.id);
  expect(findElements(select, element => element.tagName === 'OPTION').map(option => option.textContent)).toEqual(['promotionCampaigns.locations.placeNone', 'Central Market', 'Merdeka Square']);
});

const SAVED = { id: 'loc-1', key: 'loc-1', name: 'Main Hall', address: '1 Jalan Ampang', lat: 3.139, lng: 101.6869, startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00', status: 'active' as const, maxStalls: 10, occupiedStalls: 3, applicationsOpen: true, applicationsCloseAt: '2030-10-01T00:00:00Z', approvalsCloseAt: '2030-10-05T00:00:00Z', pendingReviewCount: 2 };
const DEFAULTS = { startsOn: '2030-10-12', endsOn: '2030-10-13', opensAt: '10:00', closesAt: '18:00' };
async function renderSaved(props: Partial<React.ComponentProps<typeof EventLocationsEditor>> = {}) {
  await act(async () => { root.render(<EventLocationsEditor campaignId="c1" locations={[SAVED]} defaults={DEFAULTS} {...props} />); });
}
const buttons = (text: string) => findElements(container, element => element.tagName === 'BUTTON' && element.textContent.includes(text));
const insideSticky = (element: TestElement) => { for (let node = element.parentNode as TestElement | null; node && node !== container; node = node.parentNode as TestElement | null) if ((node.getAttribute?.('class') ?? '').includes('sticky bottom-0')) return true; return false; };

it('shows each location in two lines without review counts or intake times', async () => {
  await renderSaved();
  expect(container.textContent).toContain('1 Jalan Ampang');
  expect(container.textContent).toContain(formatEventDateRange(SAVED.startsOn, SAVED.endsOn, 'en'));
  expect(container.textContent).toContain(formatEventHours(SAVED.opensAt, SAVED.closesAt, 'en'));
  expect(container.textContent).toContain('promotionCampaigns.locations.capacityShort');
  expect(container.textContent).not.toContain('promotionCampaigns.locations.reviewCounts');
  expect(container.textContent).not.toContain('promotionCampaigns.locations.applicationsCloseAt');
  expect(container.textContent).not.toContain('promotionCampaigns.locations.description');
});
it('keeps Edit visible and puts Cancel and Remove in the More menu', async () => {
  await renderSaved();
  expect(buttons('promotionCampaigns.locations.edit')).toHaveLength(1);
  expect(buttons('promotionCampaigns.locations.remove')).toHaveLength(0);
  await act(async () => { findOne(container, element => element.tagName === 'BUTTON' && element.getAttribute('aria-label') === 'promotionCampaigns.locations.more').dispatchEvent(new TestEvent('click', { bubbles: true })); });
  expect(buttons('promotionCampaigns.locations.remove')).toHaveLength(1);
  expect(buttons('promotionCampaigns.locations.cancelLocation')).toHaveLength(1);
});
it('keeps the inline draft form in the event form', async () => {
  await renderSaved();
  await click('promotionCampaigns.locations.edit');
  expect(container.textContent).toContain('1 Jalan Ampang');
  expect(buttons('promotionCampaigns.locations.save')).toHaveLength(1);
  expect(findElements(container, element => element.getAttribute('aria-label') === 'promotionCampaigns.locations.back')).toHaveLength(0);
});
it('replaces the list with the edit form and returns with Back', async () => {
  await renderSaved({ inDialog: true });
  await click('promotionCampaigns.locations.edit');
  expect(container.textContent).not.toContain('1 Jalan Ampang');
  expect(insideSticky(findOne(container, element => element.tagName === 'BUTTON' && element.textContent === 'promotionCampaigns.locations.save'))).toBe(true);
  await act(async () => { findOne(container, element => element.tagName === 'BUTTON' && element.getAttribute('aria-label') === 'promotionCampaigns.locations.back').dispatchEvent(new TestEvent('click', { bubbles: true })); });
  expect(container.textContent).toContain('1 Jalan Ampang');
  expect(buttons('promotionCampaigns.locations.save')).toHaveLength(0);
});
it('renders the per-location extra slot', async () => {
  await renderSaved({ renderLocationExtra: location => <p data-extra="">{`extra:${location.id}`}</p> });
  const card = findOne(container, element => element.tagName === 'LI' && element.textContent.includes('Main Hall'));
  expect(card.textContent).toContain('extra:loc-1');
});
it('puts Add location in a sticky bar in the dialog', async () => {
  await renderSaved({ inDialog: true });
  expect(container.textContent).not.toContain('promotionCampaigns.locations.title');
  expect(insideSticky(findOne(container, element => element.tagName === 'BUTTON' && element.textContent.includes('promotionCampaigns.locations.add')))).toBe(true);
});
