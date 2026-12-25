import { cn } from '@/components/utils';

export { cn };

// Utility: generate URL-safe slug from a name string
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')   // remove non-word chars
    .replace(/[\s_]+/g, '-')    // spaces/underscores → hyphens
    .replace(/-+/g, '-')        // collapse multiple hyphens
    .replace(/^-+|-+$/g, '');   // trim leading/trailing hyphens
}

/**
 * Slugs are unique across every shop and limited to 100 characters, while two shops may use the same name
 * and a name in Chinese or Tamil has no Latin letters at all. The random ending keeps each one usable.
 */
export function uniqueSlug(text: string, fallback: string, maxLength = 100): string {
  const base = slugify(text).slice(0, maxLength - 9).replace(/-+$/, '') || fallback;
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}
