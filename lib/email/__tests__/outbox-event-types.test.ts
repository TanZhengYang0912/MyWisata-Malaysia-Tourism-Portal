import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderVendorEmail } from '../templates';

const migrations = resolve(process.cwd(), 'supabase/migrations');

describe('mail types', () => {
  it('lets the database store every mail type that has a subject', () => {
    const copy = readFileSync(resolve(process.cwd(), 'lib/email/copy.ts'), 'utf8');
    const subjects = copy.slice(copy.indexOf('const subjects = {'), copy.indexOf('} as const;', copy.indexOf('const subjects = {')));
    const types = [...subjects.matchAll(/^ {2}(\w+): \[/gm)].map((match) => match[1]);
    const latest = readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()
      .map((file) => readFileSync(resolve(migrations, file), 'utf8'))
      .filter((sql) => /ADD CONSTRAINT email_outbox_event_type_check/.test(sql)).at(-1)!;
    const constraint = latest.slice(latest.indexOf('ADD CONSTRAINT email_outbox_event_type_check'));
    const allowed = new Set([...constraint.slice(0, constraint.indexOf(';')).matchAll(/'(\w+)'/g)].map((match) => match[1]));
    expect(types.length).toBeGreaterThan(25);
    expect(types.filter((type) => !allowed.has(type))).toEqual([]);
  });

  it('shows a readable order number and never a database id', () => {
    const base = { eventType: 'vendor_order_update' as const, vendorName: 'Kopi Shop', reason: 'Order updated.', occurredAt: '2026-12-24T10:00:00Z' };
    expect(renderVendorEmail({ ...base, reference: 'ORD-56852' }).text).toContain('Reference: ORD-56852');
    expect(renderVendorEmail({ ...base, reference: '05872187-8254-4c91-9261-7d8f698bcf70' }).text).not.toContain('Reference');
  });
});
