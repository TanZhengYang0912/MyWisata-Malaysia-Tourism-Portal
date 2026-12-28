import { describe, expect, it } from 'vitest';
import { STAFF_NOTIFICATION_FILTERS, STAFF_NOTIFICATION_TYPES } from '../scope';

describe('staff notices', () => {
  // A type missing here is hidden from the staff inbox and shows up in the person's customer bell.
  it.each([
    ['vendor_suspension_deadline', 'admin.vendor.manage'],
    ['vendor_suspension_appeal', 'admin.vendor.manage'],
    ['vendor_documents_received', 'admin.vendor.manage'],
    ['vendor_withdrawal_on_hold', 'admin.withdrawal.approve'],
    ['connect_payout_recovery', 'admin.withdrawal.approve'],
  ] as const)('shows %s to staff with %s, and to nobody as a customer', (type, permission) => {
    expect(STAFF_NOTIFICATION_TYPES.split(',')).toContain(type);
    expect(STAFF_NOTIFICATION_FILTERS[permission]).toMatch(new RegExp(`[(,]${type}[,)]`));
  });
});
