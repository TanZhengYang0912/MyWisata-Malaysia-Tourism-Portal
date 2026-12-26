import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from '@zxing/library';
import { findElements, installTestDom, type TestElement } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/components/providers/auth', () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, options?: { count?: number }) => key === 'ui.pickupPasses.quantity' ? `${options?.count} items` : key }) }));
vi.mock('next/image', () => ({ default: ({ src, alt, width, height, className }: React.ImgHTMLAttributes<HTMLImageElement>) => React.createElement('img', { src, alt, width, height, className }) }));
vi.mock('@/components/customer/event-pickup-qr-codes', () => ({ EventPickupQrCodes: () => null }));
vi.mock('@/components/customer/booking-qr-code', () => ({ BookingQrCode: ({ label }: { label?: string }) => React.createElement('button', { 'aria-haspopup': 'dialog' }, label) }));
import { OrderPickupQrCodes } from '../order-pickup-qr-codes';

const orderId = '10000000-0000-4000-8000-000000000001';
const orderCode = 'O-ABCDE-FGHJK';
const food = {
  outletId: 'outlet-a', outletName: 'Synthetic outlet', vendorName: 'Synthetic vendor', mode: 'takeaway', status: 'pending',
  items: [{ name: 'Synthetic food', variant: null, quantity: 1 }], foodToken: 'food-token', foodCode: null, orderPickup: true,
};
const retail = {
  orderItemId: '10000000-0000-4000-8000-000000000002', vendorName: 'Synthetic vendor', outletName: 'Synthetic outlet', status: 'pending',
  quantity: 2, name: 'Synthetic retail', variant: 'Box', retailToken: 'signed-retail-token', retailCode: null, orderPickup: true,
};
let document: ReturnType<typeof installTestDom>;
let createRoot: typeof import('react-dom/client').createRoot;
let root: ReturnType<typeof createRoot>;
let container: TestElement;
beforeAll(async () => {
  document = installTestDom();
  Object.assign(window, { location: { origin: 'https://preview.invalid' } });
  ({ createRoot } = await import('react-dom/client'));
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetch.mockResolvedValue(Response.json({ data: { orderCode, foodOrders: [food], eventPickups: [], retailPickups: [retail] } }));
  vi.stubGlobal('fetch', mocks.fetch);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('Guest order pickup QR presentation', () => {
  it('renders and decodes the short pickup code in the actual PNG', async () => {
    const encoding = vi.spyOn(QRCode, 'toDataURL');
    await act(async () => root.render(<OrderPickupQrCodes orderId={orderId} />));
    await vi.waitFor(() => expect(encoding).toHaveBeenCalledOnce());
    expect(encoding).toHaveBeenCalledWith(orderCode.replace(/-/g, ""), {
      width: 512,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#010066", light: "#ffffff" },
    });
    await act(async () => { await Promise.all(encoding.mock.results.map(result => result.value)); });
    expect(container.textContent).toContain('Synthetic retail');
    expect(container.textContent).toContain(orderCode);
    expect(container.textContent).toContain('2 ×');
    expect(container.textContent).toContain('Synthetic food');
    expect(findElements(container, node => node.tagName === 'ARTICLE')).toHaveLength(1);
    expect(findElements(container, node => node.tagName === 'BUTTON' && node.getAttribute('aria-haspopup') === 'dialog')).toHaveLength(1);
    expect(container.textContent).not.toContain('ui.pickupPasses.loadError');
    const images = findElements(container, node => node.tagName === 'IMG');
    // The only inline image is the print copy; the screen shows a button until it is opened.
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute('class')).toContain('hidden print:block');
    const src = images[0].getAttribute('src')!;
    expect(src).toMatch(/^data:image\/png;base64,/);
    const image = await sharp(Buffer.from(src.split(',')[1], 'base64')).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
    const decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(new Uint8ClampedArray(image.data), image.info.width, image.info.height)))).getText();
    expect(decoded).toBe(orderCode.replace(/-/g, ''));
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledWith(`/api/customer/orders/${orderId}/qr-passes`, expect.anything());
  });
  it('keeps every shop status after collection, with no code or QR button', async () => {
    mocks.fetch.mockResolvedValue(Response.json({ data: { orderCode: null, eventPickups: [],
      foodOrders: [{ ...food, status: 'fulfilled', orderPickup: false }],
      retailPickups: [{ ...retail, status: 'collected', retailToken: null, orderPickup: false }] } }));
    await act(async () => root.render(<OrderPickupQrCodes orderId={orderId} />));
    await vi.waitFor(() => expect(container.textContent).toContain('ui.pickupPasses.status.collected'));
    expect(container.textContent).toContain('ui.booking.foodOrderStatus.fulfilled');
    expect(container.textContent).not.toContain('ui.pickupPasses.showQr');
    expect(container.textContent).toContain('ui.pickupPasses.pickupTitle');
    expect(findElements(container, node => node.tagName === 'IMG')).toHaveLength(0);
  });
  describe('with a ticket in the order', () => {
    const presentation = { bookingId: 'booking-1', activityName: 'Synthetic museum', vendorName: 'Synthetic museum vendor', outletName: 'Synthetic desk', slotLabel: null };
    const ticket = { ...presentation, passToken: 'pass', ticketCode: 'T-ABCDE-FGHJK', policy: 'single_entry', entryLimit: 1, entriesUsed: 0, status: 'active', validUntil: null, orderPickup: true };
    const show = async (data: Record<string, unknown>) => {
      mocks.fetch.mockResolvedValue(Response.json({ data: { orderCode, foodOrders: [], eventPickups: [], retailPickups: [], tickets: [ticket], ...data } }));
      await act(async () => root.render(<OrderPickupQrCodes orderId={orderId} tickets={[presentation]} />));
      await vi.waitFor(() => expect(container.textContent).toContain('Synthetic museum'));
      return findElements(container, node => node.tagName === 'BUTTON' && node.getAttribute('aria-haspopup') === 'dialog').map(button => button.textContent);
    };

    it('shows one QR and no separate ticket code when the outlets differ', async () => {
      expect(await show({ retailPickups: [retail] })).toEqual(['ui.pickupPasses.showQr']);
      expect(container.textContent).toContain('ui.pickupPasses.orderQrTitle');
      expect(container.textContent).not.toContain('T-ABCDE-FGHJK');
      expect(findElements(container, node => node.getAttribute('id') === 'entry-pass-heading')).toHaveLength(0);
    });
    it('shows one QR for a ticket-only order', async () => {
      expect(await show({})).toEqual(['ui.pickupPasses.showQr']);
      expect(findElements(container, node => node.getAttribute('id') === 'entry-pass-heading')).toHaveLength(0);
    });
    it('names both QR codes when one outlet has goods and the ticket', async () => {
      expect(await show({ retailPickups: [retail], tickets: [{ ...ticket, orderPickup: false }] }))
        .toEqual(['ui.pickupPasses.showPickupQr', 'ui.pickupPasses.showEntryQr']);
      expect(container.textContent).toContain('T-ABCDE-FGHJK');
    });
    it('keeps a used ticket in the card without any QR button', async () => {
      expect(await show({ orderCode: null, tickets: [{ ...ticket, entriesUsed: 1, ticketCode: null, status: 'fully_redeemed' }] })).toEqual([]);
      expect(container.textContent).toContain('ui.booking.allEntriesUsed');
    });
  });
  it('keeps a safe retry state without a QR when the API denies collection', async () => {
    mocks.fetch.mockResolvedValue(Response.json({ error: { code: 'MERCHANT_IDENTITY_UNAVAILABLE' } }, { status: 409 }));
    await act(async () => root.render(<OrderPickupQrCodes orderId={orderId} />));
    expect(container.textContent).toContain('ui.pickupPasses.loadError');
    expect(findElements(container, node => node.tagName === 'IMG')).toHaveLength(0);
  });
});
