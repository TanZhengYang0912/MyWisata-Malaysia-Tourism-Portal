/** Admin screens write English dates the Malaysian way (25 Dec 2026), like the rest of the site. */
export function adminDateLocale(locale: string): string {
  return locale === 'en' ? 'en-MY' : locale;
}

export function adminDateTime(value: string | number, locale: string): string {
  return new Intl.DateTimeFormat(adminDateLocale(locale), {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur',
  }).format(new Date(value));
}
