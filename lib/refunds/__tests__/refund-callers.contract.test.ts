import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// processRefund writes down that money may leave before it calls Stripe. A second way to refund
// an order would skip that, and the order could be rejected after the customer was paid.
it('sends refunds to Stripe only through processRefund and the event promotion webhook', () => {
  const callers = ['app', 'lib'].flatMap((root) => (readdirSync(root, { recursive: true }) as string[])
    .map((file) => join(root, file))
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
    .filter((file) => readFileSync(file, 'utf8').includes('refunds.create(')));
  expect(callers.sort()).toEqual(['app/api/stripe/webhook/route.ts', 'lib/refunds/process-refund.ts']);
});
