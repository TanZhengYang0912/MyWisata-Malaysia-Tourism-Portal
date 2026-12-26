type TranslateFn = (key: string) => string;

const FALLBACK_KEY_BY_LABEL: Record<string, string> = {
  'unknown outlet': 'ui.fallbacks.unknownOutlet',
  'unassigned outlet': 'ui.fallbacks.unassignedOutlet',
  'multiple outlets': 'ui.fallbacks.multipleOutlets',
  'unnamed experience': 'ui.fallbacks.unnamedExperience',
  'no prior period data': 'ui.fallbacks.noPriorPeriodData',
  'event sales': 'ui.fallbacks.eventSales',
};

/**
 * Translates server-produced English fallback display strings into the active
 * vendor locale while leaving real merchant names and custom titles untouched.
 */
export function localizeVendorFallback(
  value: string | null | undefined,
  t: TranslateFn,
): string {
  if (!value) return '';
  const key = FALLBACK_KEY_BY_LABEL[value.trim().toLowerCase()];
  return key ? t(key) : value;
}
