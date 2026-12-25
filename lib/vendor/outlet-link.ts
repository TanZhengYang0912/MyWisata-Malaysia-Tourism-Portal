const BARE_DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#:].*)?$/i;

/** Returns a link customers can open, or null. Only web, phone, mail, same-site and same-page links are allowed. */
export function normalizeOutletLink(value: string | null | undefined): string | null {
  const typed = value?.trim() ?? '';
  // Phone numbers and pre-filled chat messages are commonly written with spaces.
  const link = /^tel:/i.test(typed) ? typed.replace(/ /g, '') : /^https?:\/\//i.test(typed) ? typed.replace(/ /g, '%20') : typed;
  if (!link || /[\s\\]/.test(link)) return null;
  if (link.startsWith('#')) return link;
  if (link.startsWith('/')) return link.startsWith('//') ? null : link;
  if (/^tel:\+?[\d().-]+$/i.test(link) || /^mailto:[^@]+@[^@]+$/i.test(link)) return link;
  const url = /^https?:\/\//i.test(link) ? link : BARE_DOMAIN.test(link) ? `https://${link}` : null;
  return url && URL.canParse(url) ? url : null;
}

/** True when the manager typed something that no customer could open. */
export function isBrokenOutletLink(value: string | null | undefined): boolean {
  return Boolean(value?.trim()) && normalizeOutletLink(value) === null;
}

type LinkedPart = { buttonLink?: string; videoUrl?: string };

export function hasBrokenOutletLink(document: { hero: LinkedPart; blocks: LinkedPart[] }): boolean {
  return [document.hero, ...document.blocks].some((part) => isBrokenOutletLink(part.buttonLink) || isBrokenOutletLink(part.videoUrl));
}
