import { describe, expect, it } from 'vitest';
import {
  createRefundReasonSubmission,
  pendingRefundStatus,
  formatRefundItemLabel,
} from '@/components/customer/refund-request-dialog';

describe('createRefundReasonSubmission', () => {
  it('requires actual details for Other regardless of the translated label length', () => {
    const translate = (key: string) => key === 'ui.orders.refundReasonOther' ? '其他原因' : key;
    expect(createRefundReasonSubmission('other', '', translate)).toBeNull();
    expect(createRefundReasonSubmission('other', '重复扣款', translate)).toBeNull();
    expect(createRefundReasonSubmission('other', '重复扣款问题', translate)).toEqual({ reason: '重复扣款问题', reasonCode: 'other' });
  });

  it('accepts a known localized reason without using its label length as validation and preserves custom notes', () => {
    expect(createRefundReasonSubmission('schedule_change', '', (key) => key === 'ui.orders.refundReasonSchedule' ? '改期' : key))
      .toEqual({ reason: '改期', reasonCode: 'schedule_change' });
    expect(createRefundReasonSubmission('schedule_change', '  Flight delayed  ', (key) => key === 'ui.orders.refundReasonSchedule' ? 'Schedule changed' : key))
      .toEqual({ reason: 'Schedule changed: Flight delayed', reasonCode: 'schedule_change' });
  });

  it('preserves optional additional details for preset reasons and caps combined length at 500 characters', () => {
    const translate = (key: string) =>
      key === 'ui.orders.refundReasonSchedule' ? 'Change of schedule / plans' : key;

    expect(createRefundReasonSubmission('schedule_change', '  Flight delayed to next week  ', translate)).toEqual({
      reason: 'Change of schedule / plans: Flight delayed to next week',
      reasonCode: 'schedule_change',
    });

    const longDetails = 'a'.repeat(600);
    const capped = createRefundReasonSubmission('schedule_change', longDetails, translate);
    expect(capped?.reasonCode).toBe('schedule_change');
    expect(capped?.reason.length).toBe(500);
    expect(capped?.reason.startsWith('Change of schedule / plans: ')).toBe(true);
  });
});

describe('formatRefundItemLabel', () => {
  it('avoids duplicating variant labels already present at the end of the product name', () => {
    expect(formatRefundItemLabel('Heong Pneah (Box of 12)', 'Box of 12')).toBe('Heong Pneah (Box of 12)');
    expect(formatRefundItemLabel('Pure Sesame Oil 640ml', '640ml')).toBe('Pure Sesame Oil 640ml');
    expect(formatRefundItemLabel('Pure Sesame Oil 640ML', '640ml')).toBe('Pure Sesame Oil 640ML');
    expect(formatRefundItemLabel('Classic Gift-Pack', 'Pack')).toBe('Classic Gift-Pack');
  });

  it('appends distinct variant labels in parentheses', () => {
    expect(formatRefundItemLabel('Roti Canai', 'Standard')).toBe('Roti Canai (Standard)');
    expect(formatRefundItemLabel('George Town Postcard Set', 'Set of 8')).toBe('George Town Postcard Set (Set of 8)');
    expect(formatRefundItemLabel('Roti Canai', '')).toBe('Roti Canai');
    expect(formatRefundItemLabel('Roti Canai', null)).toBe('Roti Canai');
  });
});

it('keeps a complete pending refund while the order refresh is unavailable', () => {
  expect(pendingRefundStatus({ amount: '18.50', created_at: '2026-12-14T01:00:00Z' }, 20)).toEqual({
    status: 'pending', amount: 18.5, createdAt: '2026-12-14T01:00:00Z', processedAt: null,
  });
  expect(pendingRefundStatus(undefined, 20)).toEqual({
    status: 'pending', amount: 20, createdAt: expect.any(String), processedAt: null,
  });
});
