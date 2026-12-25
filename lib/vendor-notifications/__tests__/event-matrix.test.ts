import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

describe('vendor notification event matrix', () => {
  it('defines the exact audience, category, and email policy', async () => {
    const { VENDOR_EVENT_MATRIX } = await import('@/lib/vendor-notifications/event-policy');
    expect(VENDOR_EVENT_MATRIX).toEqual({
      newOrder: { audience: 'owner_and_assigned_outlet', category: 'vendor_orders', email: true },
      orderRefunded: { audience: 'owner_and_assigned_outlet', category: 'vendor_orders', email: true },
      bookingCreated: { audience: 'owner_and_assigned_outlet', category: 'vendor_bookings', email: false },
      bookingCancelled: { audience: 'owner_and_assigned_outlet', category: 'vendor_bookings', email: true },
      bookingCheckIn: { audience: 'owner_and_assigned_outlet', category: 'vendor_bookings', email: false },
      listingReviewed: { audience: 'owner', category: 'vendor_products', email: true },
      customerMessage: { audience: 'owner_and_assigned_outlet', category: 'vendor_orders', email: false },
      walletSettlement: { audience: 'owner', category: 'vendor_wallet', email: true },
      vendorAccount: { audience: 'owner', category: 'vendor_account', email: true },
      managerPermission: { audience: 'owner_and_assigned_outlet', category: 'vendor_account', email: true },
      eventArrangementsChanged: { audience: 'owner', category: 'vendor_account', email: true },
    });
  });

  it('requires producer routes to call the scoped emitter after a mutation', () => {
    const producers = [
      'app/api/dev/simulate-purchase/route.ts',
      'lib/vendor-notifications/order-refund.ts',
      'app/api/vendors/[vendorId]/orders/[orderItemId]/fulfil/route.ts',
      'app/api/admin/vendors/[id]/approve/route.ts',
      'app/api/admin/vendors/[id]/suspend/route.ts',
      'lib/vendor-notifications/manager-assignment.ts',
      'lib/vendor-notifications/outlet-status.ts',
      'app/api/stripe/connect-webhook/route.ts',
    ];
    for (const path of producers) {
      expect(read(path), path).toContain('emitVendorNotification');
    }
    for (const path of ['app/api/vendors/[vendorId]/outlet-managers/route.ts', 'app/api/outlet-manager-invitations/[token]/route.ts']) {
      expect(read(path), path).toContain('notifyManagerAssigned(');
    }
    expect(read('app/api/vendors/[vendorId]/outlet-managers/[outletId]/route.ts')).toContain('notifyManagerRemoved(');
    for (const path of ['app/api/orders/[orderId]/refund/route.ts', 'app/api/admin/refunds/[refundId]/route.ts']) {
      expect(read(path), path).toContain('notifyOrderRefund(');
    }
    const catalogueReview = read('app/api/admin/catalogue/reviews/route.ts');
    expect(catalogueReview).toContain('review_catalogue_item');
    expect(catalogueReview).toContain('scheduleEmailDelivery');
    expect(catalogueReview.lastIndexOf('scheduleEmailDelivery')).toBeGreaterThan(catalogueReview.indexOf('await db.rpc'));
    const checkInRoute = read('app/api/vendors/[vendorId]/bookings/[bookingId]/checkin/route.ts');
    const checkInOperation = read('lib/vendor/booking-checkin.ts');
    expect(checkInRoute).toContain('checkInBooking(');
    expect(checkInOperation).toContain('emitVendorNotification');
    expect(checkInOperation.lastIndexOf('emitVendorNotification')).toBeGreaterThan(checkInOperation.indexOf('if (!result.success)'));
  });

  it('wires paid checkout finalization through the order event helper', () => {
    for (const path of ['app/api/checkout/finalize/route.ts', 'app/api/checkout/confirm-stripe/route.ts', 'app/api/stripe/webhook/route.ts']) {
      expect(read(path), path).toContain('emitOrderVendorEvent');
    }
    expect(read('lib/vendor-notifications/order-events.ts')).toContain("from('bookings')");
  });

  it('emits reschedules after the booking RPC and preserves revoke safety', () => {
    const reschedule = read('app/api/bookings/[bookingId]/reschedule/route.ts');
    expect(reschedule).toContain('emitVendorNotification');
    const revoke = read('app/api/vendors/[vendorId]/outlet-managers/[outletId]/route.ts');
    expect(revoke).toContain("db.rpc('remove_existing_outlet_manager'");
    expect(revoke.indexOf("data.outcome !== 'removed'")).toBeLessThan(revoke.indexOf('void notifyManagerRemoved'));
    const managerNoticeSource = read('lib/vendor-notifications/manager-assignment.ts');
    expect(managerNoticeSource).toContain('audience_role: null');
    expect(managerNoticeSource).toContain('enqueueVendorEmail');
    expect(read('app/api/vendors/[vendorId]/batch/route.ts')).toContain('if (batchFailed(result)) return');
  });

  it('keeps chat messages App-only in both directions', () => {
    // Both send paths route through notifyNewChatMessage, which only ever writes
    // notification-center rows — there is no email fan-out for chat.
    for (const path of ['app/api/vendors/[vendorId]/inbox/route.ts', 'app/api/customer/chat/[threadId]/messages/route.ts']) {
      const source = read(path);
      expect(source, path).toContain('notifyNewChatMessage');
      expect(source, path).not.toContain('enqueueVendorEmail');
    }
  });
});
