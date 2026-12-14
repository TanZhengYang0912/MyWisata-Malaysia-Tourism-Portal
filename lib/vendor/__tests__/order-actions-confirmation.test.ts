import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fulfilSchema, vendorBatchSchema } from '@/lib/validation/vendor-schemas';

describe('quick fulfilment confirmation', () => {
  it('always confirms the hand-over step and never offers mark ready', () => {
    const source = readFileSync('components/vendor/order-quick-action.tsx', 'utf8');
    expect(source).toContain('onClick={() => setConfirmOpen(true)}');
    expect(source).toContain('onConfirm={() => { setConfirmOpen(false); void updateStatus(); }}');
    expect(source).not.toMatch(/markReady|confirmReady/i);
  });

  it('rejects ready writes for both single and batch fulfilment', () => {
    expect(fulfilSchema.safeParse({ status: 'ready' }).success).toBe(false);
    expect(vendorBatchSchema.safeParse({ entity: 'orders', action: 'ready' }).success).toBe(false);
    expect(fulfilSchema.safeParse({ status: 'fulfilled' }).success).toBe(true);
    expect(vendorBatchSchema.safeParse({ entity: 'orders', action: 'fulfilled' }).success).toBe(true);
  });
});
