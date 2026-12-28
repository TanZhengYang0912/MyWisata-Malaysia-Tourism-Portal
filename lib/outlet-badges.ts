export const MAX_OUTLET_BADGES = 3;

export type BadgeName = { slug: string; label_en: string; label_ms: string; label_zh: string };
type BadgeLink = {
  status: string;
  reason_category: string | null;
  decision_note: string | null;
  badges: (BadgeName & { is_active: boolean }) | null;
};

export type OutletBadgeChoice = {
  /** What the owner asked for: approved badges plus the ones waiting. */
  chosen: string[];
  pending: string[];
  rejected: { badges: BadgeName[]; reasonCategory: string | null; note: string | null } | null;
};

/** Embedded into an `outlets` select made with the service client. */
export const OUTLET_BADGE_LINKS = 'outlet_badges(status,reason_category,decision_note,badges(slug,label_en,label_ms,label_zh,is_active))';

export function badgeLabel(badge: BadgeName, locale: string | undefined): string {
  if (locale === 'ms') return badge.label_ms;
  return locale === 'zh-CN' ? badge.label_zh : badge.label_en;
}

export function outletBadgeChoice(links: unknown): OutletBadgeChoice {
  const active = (Array.isArray(links) ? links as BadgeLink[] : [])
    .flatMap((link) => (link.badges?.is_active ? [{ ...link, badge: link.badges }] : []));
  const slugs = (...statuses: string[]) => active.filter((link) => statuses.includes(link.status)).map((link) => link.badge.slug);
  const rejected = active.filter((link) => link.status === 'rejected');
  return {
    chosen: slugs('approved', 'pending'),
    pending: slugs('pending'),
    rejected: rejected.length
      ? { badges: rejected.map((link) => link.badge), reasonCategory: rejected[0].reason_category, note: rejected[0].decision_note }
      : null,
  };
}

export function sameBadges(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((slug) => right.includes(slug));
}

/** The database checks a choice against the live badge list. */
export function isOutletBadgeError(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message?.includes('outlet_badge_'));
}
