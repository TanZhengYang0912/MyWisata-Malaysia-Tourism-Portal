import { describe, expect, it } from 'vitest';
import { renderTransactionEmail, renderVendorEmail } from '@/lib/email/templates';

describe('transaction email templates', () => {
  it('renders an operational vendor order link without exposing an internal reference', () => {
    const result = renderVendorEmail({ eventType: 'vendor_order_update', vendorName: 'Craft House', reason: 'Pickup outcome needs verification. ORD-123 · 2 × Cake', reference: 'ORD-123', occurredAt: '2026-10-12T00:00:00Z', actionUrl: 'https://mylawatan.my/vendor/orders' });
    expect(result.html).toContain('href="https://mylawatan.my/vendor/orders"');
    expect(result.text).toContain('https://mylawatan.my/vendor/orders');
  });
  it('rejects unsafe vendor action links', () => {
    const result = renderVendorEmail({ eventType: 'vendor_order_update', vendorName: 'Craft House', reason: 'Needs verification', occurredAt: '2026-10-12T00:00:00Z', actionUrl: 'javascript:alert(1)' });
    expect(result.html).not.toContain('javascript:');
    expect(result.text).not.toContain('javascript:');
  });
  it('renders confirmed booth approval as approval and preserves Malaysia preparation times', () => {
    const result = renderVendorEmail({ eventType: 'vendor_event_update', vendorName: 'Craft House', reason: 'Participation approved', occurredAt: '2026-10-08T00:00:00Z',
      eventChange: { kind: 'approval', eventTitle: 'November Market', locationName: 'LG1 Concourse',
        startsOn: '2026-11-01', endsOn: '2026-11-08', actionPath: '/vendor/events', reason: 'Participation approved',
        changes: [{ field: 'stallNumber', before: '', after: 'A12' }, { field: 'setupStartsAt', before: '', after: '2026-10-31 10:00' }] } });
    expect(result.subject).toContain('approved');
    expect(result.text).toContain('A12');
    expect(result.text).toContain('Setup starts:');
    expect(result.text).toContain('2026-10-31 10:00');
  });
  it('renders a top-up confirmation without exposing provider session or event IDs', () => {
    const result = renderTransactionEmail({
      eventType: 'topup_succeeded',
      recipientName: 'Aina',
      amountRm: 25,
      reference: 'cs_test_a0RDmq1234567890',
      occurredAt: '2026-07-15T10:00:00.000Z',
      accessUrl: 'https://mylawatan.my/customer/wallet',
    });

    expect(result.subject).toContain('Top-up');
    expect(result.html).toContain('RM25.00');
    expect(result.text).not.toContain('cs_test_');
    expect(result.html).toContain('overflow-wrap:anywhere');
    expect(result.html).toContain('https://mylawatan.my/customer/wallet');
    expect(result.html).not.toContain('990101-14-5678');
    expect(result.html).not.toContain('re_');
  });

  it('renders withdrawal statuses with stable subjects and hides UUID references', () => {
    const result = renderTransactionEmail({
      eventType: 'withdrawal_failed',
      recipientName: null,
      amountRm: 100,
      reference: '245bdbb0-16aa-3ff4-12f0-7044f89484d1',
      occurredAt: '2026-07-15T10:00:00.000Z',
    });

    expect(result.subject).toBe('Withdrawal failed');
    expect(result.html).toContain('RM100.00');
    expect(result.text).toContain('returned to your wallet');
    expect(result.text).not.toContain('245bdbb0-16aa-3ff4-12f0-7044f89484d1');
  });

  it('renders signed wallet adjustment amounts with reason and omits RM0.00 on payout account status mails', () => {
    const debit = renderTransactionEmail({
      eventType: 'wallet_adjustment',
      recipientName: 'Lee',
      amountRm: 12.5,
      amountSign: '-',
      reference: '245bdbb0-16aa-3ff4-12f0-7044f89484d1',
      reason: 'Correction for duplicate credit',
      occurredAt: '2026-12-25T10:00:00.000Z',
    });
    expect(debit.text).toContain('-RM12.50');
    expect(debit.text).toContain('Correction for duplicate credit');
    expect(debit.text).not.toContain('245bdbb0-16aa');

    const connected = renderTransactionEmail({
      eventType: 'payout_account_connected',
      recipientName: 'Lee',
      amountRm: 0,
      reference: 'Payout account status',
      occurredAt: '2026-12-25T10:00:00.000Z',
    });
    expect(connected.text).not.toContain('RM0.00');
    expect(connected.text).not.toContain('Payout account status');
  });

  it('keeps support@mylawatan.my intact on rejected refund mails while redacting private emails', () => {
    for (const locale of ['en', 'zh-CN', 'ms'] as const) {
      const mail = renderTransactionEmail({
        locale,
        eventType: 'order_refund_rejected',
        recipientName: 'Lee',
        amountRm: 25,
        reference: 'ORD-1105',
        reason: 'Your refund request was not approved. Contact support@mylawatan.my if you have questions.',
        occurredAt: '2026-12-25T10:00:00.000Z',
        accessUrl: 'https://mylawatan.my/customer/orders/1',
      });
      expect(mail.text).toContain('support@mylawatan.my');
      expect(mail.text).not.toContain('[redacted]');
    }
    const privateLeak = renderTransactionEmail({
      locale: 'en',
      eventType: 'wallet_adjustment',
      recipientName: 'Lee',
      amountRm: 5,
      reference: 'wallet-adjustment',
      reason: 'Reported by customer@example.com; reply via support@mylawatan.my',
      occurredAt: '2026-12-25T10:00:00.000Z',
    });
    expect(privateLeak.text).toContain('support@mylawatan.my');
    expect(privateLeak.text).not.toContain('customer@example.com');
    expect(privateLeak.text).toContain('[redacted]');
  });

  it('localizes vendor payout emails with Amount and omits technical Reference', () => {
    const cases: Array<['en' | 'zh-CN' | 'ms', string, string]> = [
      ['en', 'Payout sent', 'Amount: RM120.00'],
      ['zh-CN', '提现款项已支付', '金额: RM120.00'],
      ['ms', 'Bayaran pengeluaran dihantar', 'Amaun: RM120.00'],
    ];
    for (const [locale, subject, amountLine] of cases) {
      const mail = renderVendorEmail({
        locale,
        eventType: 'vendor_wallet_update',
        recipientName: 'Aina',
        vendorName: 'Kopi Co',
        reason: 'Your approved payout has been sent to your connected account.',
        reference: null,
        amountRm: 120,
        accountStatus: 'payout_paid',
        occurredAt: '2026-12-25T10:00:00.000Z',
      });
      expect(mail.subject).toBe(subject);
      expect(mail.text).toContain(amountLine);
      expect(mail.text).not.toMatch(/Reference|参考编号|Rujukan/);
    }
  });
});

describe('event vendor change notices', () => {
  it('shows the old and new stall, venue and reason with an event link', () => {
    const result = renderVendorEmail({
      eventType: 'vendor_event_update', vendorName: 'Aina Kitchen',
      reason: 'Entrance layout adjustment', occurredAt: '2026-10-07T03:00:00Z',
      eventChange: {
        eventTitle: '11.11 Market', locationName: 'Sunway Pyramid, 2nd floor',
        startsOn: '2026-11-01', endsOn: '2026-11-08', actionPath: '/vendor/events',
        changes: [{ field: 'stallNumber', before: 'A12', after: 'B08' }],
        reason: 'Entrance layout adjustment',
      },
    } as never);
    expect(result.subject).toBe('Your event arrangements changed');
    expect(result.text).toContain('A12 → B08');
    expect(result.text).toContain('Sunway Pyramid, 2nd floor');
    expect(result.text).toContain('Entrance layout adjustment');
    expect(result.html).toContain('/vendor/events');
    expect(result.text).toContain('01/11/2026 – 08/11/2026');
    expect(result.text.match(/\/vendor\/events/g)).toHaveLength(1);
  });

  it('names the result and the order number in the subject of an event refund mail', () => {
    const mail = (locale: 'en' | 'zh-CN' | 'ms') => renderVendorEmail({
      locale, eventType: 'vendor_wallet_update', recipientName: 'Aina', vendorName: 'Aina Craft Stall', reason: 'stored text',
      reasonCode: 'refunded', reasonDetails: 'ORD-1084 · 2 × Bowl · Location A · 27/12/2026 · 10:00–20:00', reference: 'ORD-1084',
      occurredAt: '2026-12-25T03:00:00Z',
    } as never);
    expect(mail('en').subject).toBe('Refund completed – ORD-1084');
    expect(mail('zh-CN').subject).toBe('退款已完成 – ORD-1084');
    expect(mail('ms').subject).toBe('Bayaran balik selesai – ORD-1084');
    expect(mail('en').text).toContain('27/12/2026 · 10:00–20:00');
  });

  it('gives a signed-in customer a plain order link and a guest the private one', () => {
    const mail = (accessUrl: string) => renderTransactionEmail({
      locale: 'en', eventType: 'checkout_succeeded', recipientName: 'Lee', amountRm: 0, reference: 'ORD-1084', occurredAt: '2026-12-25T03:00:00Z', accessUrl,
      reason: 'This stall can no longer take your reservation. Paid reservations follow the existing refund process.',
    });
    const signedIn = mail('https://example.test/customer/orders/1');
    expect(signedIn.subject).toBe('Your reservation was cancelled – ORD-1084');
    expect(signedIn.text).toContain('This stall can no longer take your reservation');
    expect(signedIn.text).not.toMatch(/private/i);
    expect(mail('https://example.test/customer/orders/access#token=x').text).toMatch(/private/i);
  });

  it('preserves operational addresses but hides internal identifiers and escapes HTML', () => {
    const internalId = '11111111-1111-4111-8111-111111111111';
    const result = renderVendorEmail({
      eventType: 'vendor_event_update', vendorName: `Kitchen ${internalId}`,
      reason: internalId, reference: internalId, occurredAt: '2026-10-07T03:00:00Z',
      eventChange: {
        eventTitle: '<script>bad()</script>', locationName: 'Market',
        startsOn: '2026-11-01', endsOn: '2026-11-08', actionPath: '/vendor/events',
        changes: [{ field: 'address', before: 'Address: Jalan A', after: `Address: Jalan B ${internalId}` }],
        reason: `Updated map ${internalId}`,
      },
    } as never);
    expect(result.text).toContain('Address: Jalan A');
    expect(result.text).toContain('Address: Jalan B');
    expect(result.html).not.toContain('<script>');
    expect(result.html).not.toContain(internalId);
    expect(result.text).not.toContain(internalId);
  });
});

it('labels a completed order refund as a refund instead of a new payment', () => {
  const result = renderTransactionEmail({ eventType: 'order_refunded', recipientName: 'Guest', amountRm: 7,
    reference: 'ORDER-EXAMPLE', occurredAt: '2026-10-09T00:00:00Z', accessUrl: 'https://example.test/customer/orders/access#token=test' });
  expect(result.subject).toBe('Order refund completed');
  expect(result.text).toContain('7.00');
  expect(result.text).not.toContain('Checkout payment received');
});

it.each([
  ['Your requested private order link.', 'Your order link – ORD-1061', '您的订单链接 – ORD-1061'],
  ['Your order contact email was updated. Use this secure link to reopen your order.', 'Your order contact email was changed – ORD-1061', '您的订单联系邮箱已更改 – ORD-1061'],
  ['The organiser cancelled this reservation. Paid reservations follow the existing refund process.', 'Your reservation was cancelled – ORD-1061', '您的预订已取消 – ORD-1061'],
])('does not present a guest order notice as a new payment: %s', (reason, english, chinese) => {
  const input = { eventType: 'checkout_succeeded' as const, recipientName: 'Guest', amountRm: 12.5, reference: 'ORD-1061', reason,
    occurredAt: '2026-12-25T00:43:00Z', accessUrl: 'https://example.test/customer/orders/access#token=test' };
  const result = renderTransactionEmail(input);
  expect(result.subject).toBe(english);
  expect(result.text).not.toContain('12.50');
  expect(result.text).toContain(input.accessUrl);
  expect(renderTransactionEmail({ ...input, locale: 'zh-CN' }).subject).toBe(chinese);
});
