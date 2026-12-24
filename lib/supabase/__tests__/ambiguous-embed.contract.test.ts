import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// outlets.vendor_id and vendors.default_outlet_id link the same two tables, so PostgREST
// refuses (PGRST201) an embed that does not say which one it means.
const BARE_VENDOR = String.raw`\bvendors(?:!inner)?\(`;
const AMBIGUOUS = [
  new RegExp(String.raw`from\(\s*['"]outlets['"]\s*\)\s*\.select\(\s*['"\x60][^'"\x60]*?${BARE_VENDOR}`),
  new RegExp(String.raw`\boutlets(?:![a-z_]+)*\((?:[^()'"\x60]|\([^()]*\))*?${BARE_VENDOR}`),
];

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('outlets and vendors embeds', () => {
  it('recognises an embed without a foreign key', () => {
    const isAmbiguous = (text: string) => AMBIGUOUS.some((pattern) => pattern.test(text));
    expect(isAmbiguous(".from('outlets').select('id,vendors!inner(owner_id)')")).toBe(true);
    expect(isAmbiguous('outlets!inner(id,name,vendors(name))')).toBe(true);
    expect(isAmbiguous(".from('outlets').select('id,vendors!outlets_vendor_id_fkey!inner(owner_id)')")).toBe(false);
  });

  it('always names the foreign key', () => {
    const offenders = ['app', 'lib', 'backend', 'components', 'hooks']
      .flatMap((directory) => sources(join(process.cwd(), directory)))
      .filter((file) => AMBIGUOUS.some((pattern) => pattern.test(readFileSync(file, 'utf8'))))
      .map((file) => file.slice(process.cwd().length + 1));
    expect(offenders).toEqual([]);
  });
});
