import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { scanErrorText } from '../scan-error';

const known: Record<string, string> = { 'ui.scanner.errors.TICKET_NOT_YET_VALID': '还没到时间。{{time}}' };
// Like i18next, the stand-in returns the key when there is no translation.
const t = ((key: string, options: { time: string }) => (known[key] ?? key).replace('{{time}}', options.time)) as unknown as TFunction;

describe('scanErrorText', () => {
  it('names the booked time in Malaysia time for an early check-in', () => {
    const text = scanErrorText({ code: 'TICKET_NOT_YET_VALID', message: 'English', details: { startsAt: '2026-12-30T14:30:00Z' } }, 'x', t, 'en');
    expect(text).toContain('还没到时间。');
    expect(text).toContain('30');
    expect(text).toMatch(/10:30|22:30/);
    expect(text).not.toContain('English');
  });

  it('uses the page\'s own words for anything unknown', () => {
    expect(scanErrorText({ code: 'NEW_CODE', message: 'Raw' }, 'Could not check in.', t, 'en')).toBe('Could not check in.');
    expect(scanErrorText(undefined, 'Could not check in.', t, 'en')).toBe('Could not check in.');
  });
});

it('looks up translations in a named file, because exists() searches only the default one', () => {
  const files = ['app', 'components', 'lib'].flatMap((dir) => (readdirSync(dir, { recursive: true }) as string[])
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__')).map((name) => join(dir, name)));
  const offenders = files.filter((file) => /i18n\.exists\((?:`[^`]*`|[\w.]+|'[^']*'|"[^"]*")\)/.test(readFileSync(file, 'utf8')));
  expect(offenders).toEqual([]);
});
