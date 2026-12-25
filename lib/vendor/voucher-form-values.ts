import { malaysiaDateTimeLocalToIso } from '@/lib/datetime/malaysia';

/** Voucher forms show Malaysia time, whatever time zone the computer is set to. */
export function localDateTimeToIso(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  try {
    return malaysiaDateTimeLocalToIso(value);
  } catch {
    return undefined;
  }
}

export function optionalNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return undefined;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function optionalSelect(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  return value;
}
