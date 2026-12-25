import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeEmail, normalizeVoucherCode, postgrestSearchTerm, voucherWindowFilters, voucherOutletFilter } from '@/lib/validation/postgrest-filter';

describe('postgrestSearchTerm', () => {
  it('cannot add conditions to an .or() filter string', () => {
    const attack = 'x%,user_id.neq.null),and(status.eq.paid';
    const term = postgrestSearchTerm(attack);

    expect(term).not.toMatch(/[*,()"\\]/);
    expect(`name.ilike.%${term}%,email.ilike.%${term}%`.split(',')).toHaveLength(2);
  });

  it('still finds a name with brackets or a comma', () => {
    expect(postgrestSearchTerm('Tau Sar Pneah (Box of 20)')).toBe('Tau Sar Pneah%Box of 20');
    expect(postgrestSearchTerm('Nasi Lemak, Set A')).toBe('Nasi Lemak%Set A');
    expect(postgrestSearchTerm('%%')).toBe('');
  });

  it('keeps ordinary search text and caps the length', () => {
    expect(postgrestSearchTerm('  Kedai  Kopi  ')).toBe('Kedai Kopi');
    expect(postgrestSearchTerm("O'Brien & Sons")).toBe("O'Brien & Sons");
    expect(postgrestSearchTerm('a'.repeat(300))).toHaveLength(100);
    expect(postgrestSearchTerm(null)).toBe('');
  });
});

describe('exact lookups', () => {
  it('normalises voucher codes and emails the way they are stored', () => {
    expect(normalizeVoucherCode('  save10 ')).toBe('SAVE10');
    expect(normalizeEmail(' Owner@Example.COM ')).toBe('owner@example.com');
  });
});

// Guard: any .or() whose filter string is built from variables must either use
// postgrestSearchTerm or be listed here with why its values can't come from users.
const REVIEWED_SERVER_VALUES: Record<string, string> = {
  'app/api/admin/access-control/audit-log/route.ts': 'filters validated by strict zod regex/enum/uuid (auditLogFiltersSchema)',
  'app/api/vendors/[vendorId]/vouchers/analytics/route.ts': 'outletId checked against the vendor allow-list first',
  'app/api/vendors/[vendorId]/products/[productId]/price-rules/route.ts': 'outlet ids from the server-side vendor scope',
  'app/api/vendors/[vendorId]/products/route.ts': 'outlet ids from the server-side vendor scope',
  'app/api/kyc/upload/route.ts': 'server-generated ISO timestamp',
  'lib/vendor/product-scope.ts': 'outlet ids from the server-side vendor scope',
  'backend/domains/commerce.ts': 'pagination cursor taken from database rows',
  'lib/integrations/outbox-worker.ts': 'server-generated timestamp',
  'lib/recommendations/reward-attribution.ts': 'server-generated timestamp',
  'lib/vendor-dashboard.ts': 'outlet ids from the server-side vendor scope',
  'lib/affiliate/earnings-export.ts': 'cursor timestamps and ids come from the previous database page',
  'app/api/admin/orders/[orderId]/guest-contact/route.ts': 'orderId is UUID-validated before constructing the PostgREST filter',
  'app/api/admin/navigation/counts/route.ts': 'WITHDRAWAL_REVIEW_STATUSES is a server-owned static status tuple',
  'app/api/customer/vouchers/route.ts': 'server-generated ISO timestamp (nowIso)',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('.or() filter strings', () => {
  it('only interpolate cleaned search text or reviewed server values', () => {
    const root = process.cwd();
    const offenders: string[] = [];
    for (const file of ['app', 'lib', 'backend', 'components'].flatMap((dir) => sourceFiles(resolve(root, dir)))) {
      const rel = relative(root, file).split('\\').join('/');
      const source = readFileSync(file, 'utf8');
      const builtFromVariables = /\.or\(\s*(`[^`]*\$\{|['"][^'"]*['"]\s*\+|[A-Za-z_$][\w$.]*\.join\()/.test(source);
      if (!builtFromVariables) continue;
      if (source.includes('postgrestSearchTerm(') || rel in REVIEWED_SERVER_VALUES) continue;
      offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});

it('restricts voucher filters to a database UUID and ISO dates', () => {
  const id = '00000000-0000-0000-0000-000000000001';
  expect(voucherOutletFilter(id)).toBe(`outlet_id.is.null,outlet_id.eq.${id}`);
  expect(() => voucherOutletFilter(id + ',is_active.eq.false')).toThrow();
  const now = new Date('2030-01-01T00:00:00Z');
  expect(voucherWindowFilters(now)).toEqual({
    started: 'valid_from.is.null,valid_from.lte.2030-01-01T00:00:00.000Z',
    unexpired: 'valid_until.is.null,valid_until.gt.2030-01-01T00:00:00.000Z',
    claimStarted: 'claim_from.is.null,claim_from.lte.2030-01-01T00:00:00.000Z',
    claimOpen: 'claim_until.is.null,claim_until.gt.2030-01-01T00:00:00.000Z',
  });
});
