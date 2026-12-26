import type { TFunction } from 'i18next';

// Single source of truth for the "last updated" date shown on every legal page.
// Locale-neutral ISO format so it reads correctly in all three languages.
export const LEGAL_LAST_UPDATED = '2026-12-26';

// About us is hidden for now (2026-12-13): /legal/about answers "page not found" and
// nothing links to it. Set to true to bring the page, footer link and sitemap entry back.
export const ABOUT_PAGE_VISIBLE = false;

// The four legal routes and their nav labels. Literal `customer:` keys (this
// helper takes `t` as a param, so the extractor can't infer the namespace) — same
// pattern as components/help/category-label.ts.
export interface LegalNavItem {
  href: string;
  label: string;
}

export function legalNavItems(t: TFunction): LegalNavItem[] {
  return [
    { href: '/legal/privacy', label: t('customer:legal.nav.privacy') },
    { href: '/legal/terms', label: t('customer:legal.nav.terms') },
    { href: '/legal/data', label: t('customer:legal.nav.data') },
    { href: '/legal/about', label: t('customer:legal.nav.about') },
  ];
}
