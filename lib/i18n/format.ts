import type { AppLocale } from "./locale";

type DateValue = Date | number | string;

function asDate(value: DateValue): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError("Invalid date value");
  return date;
}

function dateTimeOptions(
  options: Intl.DateTimeFormatOptions,
  defaults: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormatOptions {
  if (options.dateStyle !== undefined || options.timeStyle !== undefined) return options;
  return { ...defaults, ...options };
}

/** English dates are written the Malaysian way (25 Dec 2026), not the American default. */
export function displayDateLocale(locale: string | null | undefined): string {
  return !locale || locale === "en" ? "en-MY" : locale;
}

export function formatDate(
  value: DateValue,
  locale: AppLocale,
  options: Intl.DateTimeFormatOptions = {},
): string {
  return new Intl.DateTimeFormat(locale, dateTimeOptions(options, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })).format(asDate(value));
}

export function formatDateTime(
  value: DateValue,
  locale: AppLocale,
  options: Intl.DateTimeFormatOptions = {},
): string {
  return new Intl.DateTimeFormat(locale, dateTimeOptions(options, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })).format(asDate(value));
}

export function formatNumber(value: number, locale: AppLocale, options: Intl.NumberFormatOptions = {}): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

const MYR_DISPLAY_LOCALE = "en-MY";

/**
 * Formats the numeric part of a Ringgit amount for use inside translated
 * sentences. The currency symbol belongs to the translation in this case.
 * Negative input is normalized to its absolute amount so money displays
 * never render a negative value.
 */
export function formatMYRNumber(value: number, _locale: AppLocale = "en", options: Intl.NumberFormatOptions = {}): string {
  const absoluteValue = Math.abs(value);
  return new Intl.NumberFormat(MYR_DISPLAY_LOCALE, {
    ...options,
    style: "decimal",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(absoluteValue);
}

/** Formats a Ringgit amount as RM34,000.00 across every app locale. */
export function formatMYR(value: number, locale: AppLocale = "en", options: Intl.NumberFormatOptions = {}): string {
  return `RM${formatMYRNumber(value, locale, options)}`;
}

/**
 * Formats Ringgit chart axis ticks without trailing `.00` clutter on whole
 * amounts and with compact `k`/`M` suffixes at large scales so Y-axis labels
 * never clip the `RM` prefix. Tooltips and summary figures keep `formatMYR`.
 */
export function formatAxisMYR(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "RM0";
  if (abs >= 1_000_000) {
    const scaled = abs / 1_000_000;
    return `RM${Number.isInteger(scaled) ? scaled : scaled.toFixed(1)}M`;
  }
  if (abs >= 10_000) {
    const scaled = abs / 1_000;
    return `RM${Number.isInteger(scaled) ? scaled : scaled.toFixed(1)}k`;
  }
  if (Number.isInteger(abs)) {
    return `RM${new Intl.NumberFormat(MYR_DISPLAY_LOCALE, { maximumFractionDigits: 0 }).format(abs)}`;
  }
  return `RM${new Intl.NumberFormat(MYR_DISPLAY_LOCALE, { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(abs)}`;
}

/** Formats an integer sen amount using the same RM display contract. */
export function formatMYRFromSen(valueSen: number, locale: AppLocale = "en", options: Intl.NumberFormatOptions = {}): string {
  return formatMYR(valueSen / 100, locale, options);
}
