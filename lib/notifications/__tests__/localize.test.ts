import { describe, expect, it } from 'vitest';
import { localizeNotification } from '@/lib/notifications/localize';

const translate = (key: string, options?: Record<string, unknown>) =>
  JSON.stringify({ key, options: options ?? {} });

describe('notification localization', () => {
  it('localizes fixed KYC incident kinds and discards arbitrary metadata', () => {
    const result = localizeNotification({ type: 'kyc_security_alert', title: 'KYC security alert', body: 'Review status', metadata: { kind: 'access_volume', count: 10, occurredAt: '2026-10-12T16:00:00Z', privatePath: 'identity/front.jpg' } }, translate);
    expect(result.title).toContain('notifications.events.kycSecurity.title');
    expect(result.body).toContain('notifications.events.kycSecurity.access_volume');
    expect(result.body).not.toContain('identity/front.jpg');
  });
  it.each(['payment_blocked', 'pickup_review', 'refund_pending', 'refund_attention', 'refunded', 'collected', 'no_show'])('localizes event exception phase %s with readable scoped details', (phase) => {
    const result = localizeNotification({ type: `vendor_event_exception_${phase}`, title: 'Event order update', body: 'Fallback', metadata: { orderReference: 'ORD-123', items: '2 × Cake · Main Hall · 2026-10-12 · 10:00–12:00' } }, translate);
    expect(result.title).toContain(`notifications.events.eventException.${phase}.title`);
    expect(result.body).toContain('ORD-123');
    expect(result.body).toContain('2 × Cake');
  });
  it('says who ended an event reservation and only mentions a refund when money was paid', () => {
    const base = 'notifications.events.reservationCancelled';
    const row = { type: 'event_reservation_cancelled', title: 'Your event reservation was cancelled', body: 'Stored text' };
    const paid = localizeNotification({ ...row, metadata: { cause: 'stall', isPaid: true } }, translate);
    expect(paid.title).toContain(`${base}.title`);
    expect(paid.body).toContain(`${base}.stall`);
    expect(paid.body).toContain(`${base}.refund`);
    const free = localizeNotification({ ...row, metadata: { cause: 'organiser', isPaid: false } }, translate);
    expect(free.body).toContain(`${base}.organiser`);
    expect(free.body).not.toContain(`${base}.refund`);
    expect(localizeNotification({ ...row, metadata: {} }, translate).body).toBe('Stored text');
  });
  it('renders known system events from a stable type and metadata', () => {
    const result = localizeNotification({
      type: 'withdrawal_approved',
      title: 'Withdrawal approved — payout in progress',
      body: 'Your withdrawal has been approved and will be transferred to your account shortly.',
      metadata: { amountRm: 12.5 },
    }, translate);

    expect(result.title).toContain('notifications.events.withdrawalApproved.title');
    expect(result.body).toContain('notifications.events.withdrawalApproved.body');
    expect(result.title).toContain('12.5');
  });

  it('localizes vendor lifecycle titles while keeping staff-entered reasons intact', () => {
    const result = localizeNotification({
      type: 'vendor_suspended',
      title: 'Your vendor "Rasa Malaysia" has been suspended',
      body: 'Please provide updated registration documents.',
      metadata: { vendorName: 'Rasa Malaysia' },
    }, translate);

    expect(result.title).toContain('notifications.events.vendorLifecycle.suspended.title');
    expect(result.title).toContain('Rasa Malaysia');
    expect(result.body).toBe('Please provide updated registration documents.');
  });

  it('keeps legacy vendor lifecycle content unchanged when structured name is missing', () => {
    const result = localizeNotification({
      type: 'vendor_approved',
      title: 'Your vendor "Legacy Shop" has been approved',
      body: 'You can now manage your outlets and products.',
    }, translate);

    expect(result).toEqual({
      title: 'Your vendor "Legacy Shop" has been approved',
      body: 'You can now manage your outlets and products.',
    });
  });

  it('keeps dynamic user text and unknown event types unchanged', () => {
    const result = localizeNotification({
      type: 'withdrawal_rejected',
      title: 'Withdrawal request rejected',
      body: 'Please update your bank account name.',
      metadata: {},
    }, translate);

    expect(result.title).toContain('notifications.events.withdrawalRejected.title');
    expect(result.body).toBe('Please update your bank account name.');

    const unknown = localizeNotification({
      type: 'custom_vendor_message',
      title: 'A vendor supplied title',
      body: 'A vendor supplied body',
      metadata: {},
    }, translate);
    expect(unknown).toEqual({ title: 'A vendor supplied title', body: 'A vendor supplied body' });
  });

  it('translates legacy recommendation rows and keeps their name', () => {
    const result = localizeNotification({
      type: 'recommendation_approved',
      title: 'Your recommendation "testing 567" was approved',
      body: 'Great find! We will reach out to the vendor soon.',
    }, translate);

    expect(result.title).toContain('notifications.events.recommendationApprovedWithName.title');
    expect(result.title).toContain('testing 567');
    expect(result.body).toContain('notifications.events.recommendationApprovedWithName.body');
  });

  it('localizes recommendation names when structured metadata is available', () => {
    const result = localizeNotification({
      type: 'recommendation_approved',
      title: 'Your recommendation was approved',
      body: 'Great find! We will reach out to the vendor soon.',
      metadata: { vendorName: 'Testing 567' },
    }, translate);

    expect(result.title).toContain('notifications.events.recommendationApprovedWithName.title');
    expect(result.title).toContain('Testing 567');
  });

  it('reads the name from the stored title when the metadata name is empty', () => {
    const result = localizeNotification({
      type: 'recommendation_approved',
      title: 'Your recommendation "testing 567" was approved',
      body: 'Great find! We will reach out to the vendor soon.',
      metadata: { vendorName: '  ' },
    }, translate);

    expect(result.title).toContain('notifications.events.recommendationApprovedWithName.title');
    expect(result.title).toContain('testing 567');
  });

  it('renders a chat message from metadata, and its attachment variant', () => {
    const text = localizeNotification({
      type: 'chat_message',
      title: 'New message from Ada',
      body: 'stored fallback',
      metadata: { name: 'Ada', preview: 'see you at 3', attachment: false },
    }, translate);
    expect(text.title).toContain('notifications.events.chatMessage.title');
    expect(text.title).toContain('Ada');
    expect(text.body).toBe('see you at 3');

    const attachment = localizeNotification({
      type: 'chat_message',
      title: 'New message from Ada',
      body: 'stored fallback',
      metadata: { name: 'Ada', preview: null, attachment: true },
    }, translate);
    expect(attachment.body).toContain('notifications.events.chatMessage.attachmentBody');
  });

  it('does not overwrite the approver version of withdrawal submitted', () => {
    const result = localizeNotification({
      type: 'withdrawal_submitted',
      title: 'New withdrawal requires review',
      body: 'RM 25.00 withdrawal from customer@example.com requires review.',
      metadata: { withdrawal_id: 'wd_123', approval_cycle: 1 },
    }, translate);

    expect(result).toEqual({
      title: 'New withdrawal requires review',
      body: 'RM 25.00 withdrawal from customer@example.com requires review.',
    });
  });

  it('translates vendor feed messages that carry their reference and keeps older rows as stored', () => {
    const stored = { type: 'vendor_order_created', title: 'New order received', body: 'Order x has been paid.' };
    expect(localizeNotification({ ...stored, metadata: { orderReference: 'ORD-1' } }, translate).title).toContain('vendorFeed.orderCreated.title');
    expect(localizeNotification(stored, translate)).toEqual({ title: stored.title, body: stored.body });
  });

  it('keeps the reviewer note after a translated listing decision', () => {
    const text = localizeNotification({ type: 'vendor_listing_change_requested', title: 'a', body: 'b', metadata: { entityName: 'Kopi', note: 'Add the duration.' } }, translate);
    expect(text.body).toContain('vendorFeed.listingChangeRequested.body');
    expect(text.body).toMatch(/ Add the duration\.$/);
  });

  it('names the badge decision instead of calling it a listing', () => {
    const metadata = { entityType: 'outlet_badges', entityName: 'Kopi Lane', reasonCategory: 'image_problem', note: 'The photos are too dark' };
    expect(localizeNotification({ type: 'vendor_listing_approve', title: 'a', body: 'b', metadata: { ...metadata, note: null, reasonCategory: null } }, translate).title).toContain('vendorFeed.badgesApproved.title');
    const rejected = localizeNotification({ type: 'vendor_listing_reject', title: 'a', body: 'b', metadata }, translate);
    expect(rejected.body).toContain('vendorFeed.badgesRejected.body');
    expect(rejected.body).toContain('The photos are too dark');
    expect(localizeNotification({ type: 'vendor_listing_reject', title: 'a', body: 'b', metadata: { entityType: 'product', entityName: 'Kopi' } }, translate).title).toContain('vendorFeed.listingRejected.title');
  });

  it.each([['approve', 'listingUpdateApproved'], ['reject', 'listingUpdateRejected'], ['change_requested', 'listingUpdateChangeRequested']])('tells a decision on a listing update (%s) from one on a listing', (action, key) => {
    const text = localizeNotification({ type: `vendor_listing_${action}`, title: 'a', body: 'b', metadata: { entityName: 'Kopi', entityType: 'product_version' } }, translate);
    expect(text.title).toContain(`vendorFeed.${key}.title`);
  });

  it('translates a stall approval and leaves out the empty old booth', () => {
    const stored = { type: 'vendor_event_update', title: 'Your event participation is approved', body: 'stored' };
    const metadata = { kind: 'approval', eventTitle: 'Night Market', locationName: 'Hall A', startsOn: '2026-12-27', endsOn: '2026-12-30', reason: 'fixed text', changes: [{ field: 'stallNumber', before: '', after: 'A12' }] };
    const text = localizeNotification({ ...stored, metadata }, translate);
    expect(text.title).toContain('eventUpdate.approvedTitle');
    expect(text.body).toMatch(/^Night Market · Hall A · 27\/12\/2026 – 30\/12\/2026 · .*fields\.stallNumber.*: A12$/);
    const moved = localizeNotification({ ...stored, metadata: { ...metadata, kind: 'arrangement', reason: 'Rain', changes: [{ field: 'endsOn', before: '2026-12-30', after: '2026-12-31' }] } }, translate);
    expect(moved.body).toMatch(/: 30\/12\/2026 → 31\/12\/2026 · Rain$/);
    expect(localizeNotification(stored, translate)).toEqual({ title: stored.title, body: stored.body });
  });

  it('localizes withdrawal hold, payout account, recommendation rewards and order refund with reference', () => {
    const hold = localizeNotification({ type: 'withdrawal_hold', title: 'Withdrawal needs additional review', body: 'Your withdrawal is on hold. Please provide the requested information through Support.' }, translate);
    expect(hold.title).toContain('notifications.events.withdrawalHold.title');
    expect(hold.body).toContain('notifications.events.withdrawalHold.body');

    const connected = localizeNotification({ type: 'payout_account_connected', title: 'Payout account connected', body: 'stored' }, translate);
    expect(connected.title).toContain('notifications.events.payoutAccountConnected.title');
    expect(connected.body).toContain('notifications.events.payoutAccountConnected.body');

    const reward = localizeNotification({ type: 'recommendation_reward_available', title: 'stored', body: 'RM15.00 is now available', metadata: { amount: 'RM15.00' } }, translate);
    expect(reward.title).toContain('notifications.events.recommendationRewardAvailable.title');
    expect(reward.body).toContain('RM15.00');

    const refund = localizeNotification({ type: 'order_refund', title: 'Refund processed', body: 'stored', metadata: { orderReference: 'ORD-1103' } }, translate);
    expect(refund.body).toContain('notifications.events.orderRefund.bodyWithOrder');
    expect(refund.body).toContain('ORD-1103');
  });

  it('names the voucher that went back to draft', () => {
    const row = { type: 'vendor_voucher_returned', title: 'Voucher returned to draft', body: 'Stored text' };
    const result = localizeNotification({ ...row, metadata: { entityType: 'voucher', entityName: 'Lunch deal' } }, translate);
    expect(result.title).toContain('vendorFeed.voucherReturned.title');
    expect(result.body).toContain('Lunch deal');
    expect(localizeNotification({ ...row, metadata: {} }, translate).body).toBe('Stored text');
  });
});
