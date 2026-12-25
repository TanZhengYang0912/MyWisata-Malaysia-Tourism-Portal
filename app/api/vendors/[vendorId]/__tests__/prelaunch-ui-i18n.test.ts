import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { localizeVendorFallback } from '@/lib/vendor/localize-fallback';

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function collectProductionFiles(dirRel: string): string[] {
  const dirAbs = path.join(ROOT, dirRel);
  const results: string[] = [];
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...collectProductionFiles(rel));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(rel);
    }
  }
  return results;
}

function getNestedValue(obj: Record<string, unknown>, dottedKey: string): unknown {
  return dottedKey.split('.').reduce<unknown>((acc, segment) => {
    if (acc && typeof acc === 'object' && segment in acc) {
      return (acc as Record<string, unknown>)[segment];
    }
    return undefined;
  }, obj);
}

describe('Pre-launch Batch 4: UI/UX, Dark Mode, i18n, Studio Read-Only & Bundle', () => {
  it('P2-2: contains zero lucide-react production imports across vendor and outlet invitation UI', () => {
    const files = [
      ...collectProductionFiles('components/vendor'),
      ...collectProductionFiles('app/vendor'),
      ...collectProductionFiles('app/outlet-manager-invitations'),
    ];
    const offending = files.filter((rel) =>
      /from\s+['"]lucide-react['"]/.test(readProjectFile(rel)),
    );
    expect(offending).toEqual([]);
  });

  it('P2-3: applies semantic dark-mode classes across studio and hotel-profile editors', () => {
    const targets = [
      'components/vendor/outlet-page-builder.tsx',
      'components/vendor/outlet-builder-canvas.tsx',
      'components/vendor/outlet-builder-inspector.tsx',
      'components/vendor/outlet-builder-palette.tsx',
      'components/vendor/hotel-profile-editor.tsx',
    ];
    for (const rel of targets) {
      const content = readProjectFile(rel);
      expect(content, `${rel} missing dark: classes`).toMatch(/dark:(bg-|text-|border-)/);
      expect(content, `${rel} has accidental duplicated dark:dark: prefix`).not.toMatch(
        /dark:dark:/,
      );
    }
  });

  it('P2-4: translates server fallback labels case-insensitively while preserving custom names, with 3-locale parity', () => {
    const locales = ['en', 'ms', 'zh-CN'] as const;
    const dicts = Object.fromEntries(
      locales.map((locale) => [
        locale,
        JSON.parse(readProjectFile(`app/i18n/locales/${locale}/vendor.json`)) as Record<
          string,
          unknown
        >,
      ]),
    );

    const requiredKeys = [
      'studio.backToOutlets',
      'studio.builder.saving',
      'studio.builder.unsavedChanges',
      'studio.builder.publishedStatus',
      'studio.builder.draftSaved',
      'studio.builder.readOnlyStatus',
      'studio.builder.readOnlyBanner',
      'studio.builder.collapseSidebar',
      'studio.builder.expandSidebar',
      'studio.builder.viewportDesktop',
      'studio.builder.viewportTablet',
      'studio.builder.viewportMobile',
      'studio.builder.photoUploaded',
      'studio.builder.imageUploadFailed',
      'studio.builder.restoredPublished',
      'studio.builder.resetTitle',
      'studio.builder.resetBody',
      'studio.builder.resetConfirm',
      'ui.fallbacks.unknownOutlet',
      'ui.fallbacks.unassignedOutlet',
      'ui.fallbacks.unnamedExperience',
      'ui.fallbacks.noPriorPeriodData',
    ];

    for (const locale of locales) {
      for (const key of requiredKeys) {
        const value = getNestedValue(dicts[locale], key);
        expect(typeof value, `${locale} missing ${key}`).toBe('string');
        expect((value as string).trim().length, `${locale} empty ${key}`).toBeGreaterThan(0);
      }
    }

    const zhT = (key: string) => String(getNestedValue(dicts['zh-CN'], key) ?? key);
    expect(localizeVendorFallback('Unknown outlet', zhT)).toBe(
      getNestedValue(dicts['zh-CN'], 'ui.fallbacks.unknownOutlet'),
    );
    expect(localizeVendorFallback('  unknown outlet  ', zhT)).toBe(
      getNestedValue(dicts['zh-CN'], 'ui.fallbacks.unknownOutlet'),
    );
    expect(localizeVendorFallback('Unassigned outlet', zhT)).toBe(
      getNestedValue(dicts['zh-CN'], 'ui.fallbacks.unassignedOutlet'),
    );
    expect(localizeVendorFallback('Unnamed experience', zhT)).toBe(
      getNestedValue(dicts['zh-CN'], 'ui.fallbacks.unnamedExperience'),
    );
    expect(localizeVendorFallback('No prior period data', zhT)).toBe(
      getNestedValue(dicts['zh-CN'], 'ui.fallbacks.noPriorPeriodData'),
    );
    expect(localizeVendorFallback('NO PRIOR PERIOD DATA', zhT)).toBe(
      getNestedValue(dicts['zh-CN'], 'ui.fallbacks.noPriorPeriodData'),
    );
    expect(localizeVendorFallback('Ipoh Old Town Kopitiam', zhT)).toBe(
      'Ipoh Old Town Kopitiam',
    );
    expect(localizeVendorFallback(null, zhT)).toBe('');
  });

  it('P2-5: handles mismatched session warning, live expiration check, exception-safe auth, and human verification reset on outlet invitation page', () => {
    const content = readProjectFile('app/outlet-manager-invitations/[token]/page.tsx');
    expect(content).toContain('isMatchingSession');
    expect(content).toContain('switchAccount');
    expect(content).toContain('normalizedSessionEmail && !isMatchingSession');
    expect(content).toContain('hasExpiredNow');
    expect(content).toContain('Date.parse(invitation.expiresAt)');
    expect(content).toContain('human.reset()');
    expect(content).toContain('tRef');
    expect(content).not.toMatch(/from\s+['"]lucide-react['"]/);
    expect(content).toMatch(/dark:(bg-|text-|border-)/);
  });

  it('P2-6: lets the owner edit in the studio with an accurate back-to-outlets label, guards authLoading, and fetches explicit outletId directly', () => {
    const studioPage = readProjectFile('app/vendor/outlets/studio/page.tsx');
    expect(studioPage).toContain('const readOnly = !(isOutletManager || isVendorOwner)');
    expect(studioPage).toContain('readOnly={readOnly}');
    expect(studioPage).toContain('backLabel={backLabel}');
    expect(studioPage).toContain('pageSize=100');
    expect(studioPage).toContain('loading: authLoading');
    expect(studioPage).toContain('encodeURIComponent(requestedOutletId)');

    const builder = readProjectFile('components/vendor/outlet-page-builder.tsx');
    expect(builder).toContain('readOnly?: boolean');
    expect(builder).toContain('readOnly = false');
    expect(builder).toContain('studio.builder.readOnlyBanner');
    expect(builder).toContain('backLabel === "outlets" ? t("studio.backToOutlets") : t("studio.backToShop")');
    expect(builder).toContain('backLabel === "outlets" ? t("ui.outlets.title") : t("studio.shop")');
  });

  it('P2-7: dynamically loads heavy outlet and voucher editors, loads up to 100 voucher products, and hardens wallet withdrawal idempotency', () => {
    const outletsPage = readProjectFile('app/vendor/outlets/page.tsx');
    expect(outletsPage).toContain("import dynamic from 'next/dynamic'");
    expect(outletsPage).toContain("import('@/components/vendor/outlet-page-builder')");
    expect(outletsPage).toContain("import('@/components/vendor/hotel-profile-editor')");
    expect(outletsPage).toContain('ssr: false');
    expect(outletsPage).toContain('loading: () =>');

    const vouchersPage = readProjectFile('app/vendor/vouchers/page.tsx');
    expect(vouchersPage).toContain("import dynamic from 'next/dynamic'");
    expect(vouchersPage).toContain("import('@/components/vendor/voucher-csv-builder')");
    expect(vouchersPage).toContain('ssr: false');
    expect(vouchersPage).toContain('loading: () =>');
    expect(vouchersPage).toContain('overflow-x-clip');
    expect(vouchersPage).toContain('view=listing_metadata&page=1&pageSize=100&sort=name');

    const walletPage = readProjectFile('app/vendor/wallet/page.tsx');
    expect(walletPage).not.toContain('00000000-0000-4000-8000-000000000000');
    expect(walletPage).toContain('crypto.getRandomValues');
    expect(walletPage).toContain('response.status >= 400 && response.status < 500');
  });
});
