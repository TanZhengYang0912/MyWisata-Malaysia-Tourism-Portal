import type { SupabaseClient } from '@supabase/supabase-js';
import { productImageUrl } from '@/lib/storage/product-image';
import { normalizeProductTags } from '@/lib/vendor/product-form-helpers';

export type ListingPhoto = { url: string; alt?: string };

/** A change to an approved listing that waits for an administrator while customers keep the approved version. */
export type ListingVersion = {
  id: string;
  status: 'pending_review' | 'change_requested' | 'rejected' | 'approved' | 'withdrawn';
  /** Only the changed columns of the listing, plus `gallery`: the photos to add. */
  proposed: Record<string, unknown>;
  review_note: string | null;
  updated_at: string;
};

/** Listing columns that wait for review. Price, stock, slots and status are never among them. */
const REVIEWED_COLUMNS = [
  'name', 'description', 'product_type', 'requires_booking', 'ticket_entry_policy', 'ticket_entry_limit', 'ticket_validity_days',
  'category_id', 'cover_url', 'tags', 'digital_asset_url', 'digital_asset_name', 'digital_asset_type', 'digital_asset_size',
];
/** These publish at once on their own, but only fit the category or booking setting they were chosen with. */
const FOLLOWS: Record<string, string> = { type_slugs: 'category_id', default_capacity: 'requires_booking' };

/** The content a routine listing publishes without review. */
const ROUTINE_CONTENT = ['name', 'description', 'cover_url', 'tags'];

/** 'featured' is set on the shop page, never by an edit. */
const withoutFeatured = (tags: unknown): string[] => normalizeProductTags(tags ?? []).filter((tag) => tag !== 'featured');
const orNull = (value: unknown) => (value === '' || value === undefined ? null : value);

function isSame(column: string, before: unknown, after: unknown): boolean {
  if (column === 'tags') return JSON.stringify(withoutFeatured(before)) === JSON.stringify(withoutFeatured(after));
  // Older covers are stored as a path; the form sends the same picture as a full address.
  if (column === 'cover_url') return productImageUrl(before as string | null) === productImageUrl(after as string | null);
  return JSON.stringify(orNull(before) ?? (Array.isArray(after) ? [] : null)) === JSON.stringify(orNull(after));
}

/** A returned update is edited further, so it still counts as open. */
export function isOpenListingVersion(version: Pick<ListingVersion, 'status'> | null | undefined): boolean {
  return version?.status === 'pending_review' || version?.status === 'change_requested';
}

/**
 * Splits an edit of an approved listing into the part that waits for review and the part that is written now.
 * The waiting part starts from the update already open, so a second edit adds to it, and a field set back to
 * its live value leaves it.
 */
export function splitListingEdit(input: {
  live: Record<string, unknown>;
  open: Record<string, unknown> | null;
  /** The submitted columns, already normalised. */
  edit: Record<string, unknown>;
  /** All photos to add, when the edit touched the gallery. */
  gallery?: ListingPhoto[];
  isLiveRoutine: boolean;
  isNextRoutine: boolean;
}): { proposed: Record<string, unknown>; immediate: Record<string, unknown>; photos: ListingPhoto[] } {
  const { live, open, edit, isLiveRoutine } = input;
  // Moving a listing into a routine category is itself a change to review.
  const nothingWaits = isLiveRoutine && input.isNextRoutine;
  const proposed: Record<string, unknown> = {};
  const immediate: Record<string, unknown> = {};
  // On a routine listing with, say, a category change in review, a new edit of the text still publishes at once.
  const publishesNow = (column: string) => nothingWaits
    || (isLiveRoutine && open !== null && ROUTINE_CONTENT.includes(column) && !(column in open));
  for (const column of REVIEWED_COLUMNS) {
    const value = column in edit ? edit[column] : open?.[column];
    if (value === undefined || isSame(column, live[column], value)) continue;
    if (!publishesNow(column)) proposed[column] = column === 'tags' ? withoutFeatured(value) : value;
    else if (column === 'tags') {
      const isFeatured = Array.isArray(live.tags) && live.tags.includes('featured');
      immediate.tags = [...withoutFeatured(value), ...(isFeatured ? ['featured'] : [])];
    } else immediate[column] = value;
  }
  for (const [column, value] of Object.entries(edit)) {
    if (!REVIEWED_COLUMNS.includes(column) && !(column in FOLLOWS) && !isSame(column, live[column], value)) immediate[column] = value;
  }
  for (const [column, leader] of Object.entries(FOLLOWS)) {
    const waits = leader in proposed;
    const value = column in edit ? edit[column] : open?.[column];
    if (value !== undefined && !isSame(column, live[column], value)) (waits ? proposed : immediate)[column] = value;
  }
  // The types on sale may change before the new category is approved, so the update always carries its own.
  if ('category_id' in proposed) proposed.type_slugs ??= live.type_slugs ?? [];
  const waitingPhotos = (open?.gallery as ListingPhoto[] | undefined) ?? [];
  const gallery = input.gallery ?? waitingPhotos;
  const photos = nothingWaits ? gallery
    : isLiveRoutine && open ? gallery.filter(({ url }) => !waitingPhotos.some((photo) => photo.url === url)) : [];
  const waiting = gallery.filter((photo) => !photos.includes(photo));
  if (waiting.length) proposed.gallery = waiting;
  return { proposed, immediate, photos };
}

/** Compares two PostgreSQL times as text: the same format and zone, only the length of the fraction differs. */
export function laterTimestamp(a: string, b: string): string {
  return a > b ? a : b;
}

/**
 * The newest update of each listing, for the shop itself. An open one is always the newest, because none starts
 * while one is open. Approved and withdrawn updates need nothing from the shop, so they are left out.
 */
export async function loadNewestListingVersions(db: SupabaseClient, productIds: string[]): Promise<Map<string, ListingVersion>> {
  if (!productIds.length) return new Map();
  const { data, error } = await db.from('products')
    .select('id,product_versions(id,status,proposed,review_note,updated_at)')
    .in('id', productIds)
    .order('created_at', { referencedTable: 'product_versions', ascending: false })
    .limit(1, { referencedTable: 'product_versions' });
  if (error) throw new Error(error.message);
  const versions = new Map<string, ListingVersion>();
  for (const { id, product_versions: [version] = [] } of (data ?? []) as Array<{ id: string; product_versions?: ListingVersion[] }>) {
    if (version && (version.status === 'rejected' || isOpenListingVersion(version))) versions.set(id, version);
  }

  const categoryIds = [...new Set([...versions.values()].flatMap(({ proposed }) => (typeof proposed.category_id === 'string' ? [proposed.category_id] : [])))];
  if (categoryIds.length) {
    const { data: categories, error: categoryError } = await db.from('categories').select('id,name,slug').in('id', categoryIds);
    if (categoryError) throw new Error(categoryError.message);
    for (const version of versions.values()) {
      const category = categories?.find(({ id }) => id === version.proposed.category_id);
      if (category) version.proposed = { ...version.proposed, categories: { name: category.name, slug: category.slug } };
    }
  }
  return versions;
}

/** The listing as the shop last left it: an open update on top of what customers see. */
export function withOpenUpdate<T extends { media_assets?: { id: string; url: string; alt_text?: string | null }[]; listing_update?: ListingVersion | null }>(listing: T): T {
  if (!isOpenListingVersion(listing.listing_update)) return listing;
  const { gallery = [], ...columns } = listing.listing_update!.proposed as { gallery?: ListingPhoto[] };
  return {
    ...listing,
    ...columns,
    media_assets: [...(listing.media_assets ?? []), ...gallery.map(({ url, alt }) => ({ id: url, url, alt_text: alt }))],
  };
}

export async function loadOpenListingVersion(db: SupabaseClient, productId: string): Promise<ListingVersion | null> {
  const { data, error } = await db.from('product_versions')
    .select('id,status,proposed,review_note,updated_at')
    .eq('product_id', productId)
    .in('status', ['pending_review', 'change_requested'])
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as ListingVersion | null;
}

/**
 * A conflict: the listing or its open update changed after they were read.
 * Forbidden: this person no longer manages every outlet that sells the listing.
 */
export type ListingVersionResult = 'saved' | 'conflict' | 'forbidden' | 'failed';

function listingVersionResult(error: { message: string } | null, action: string, productId: string): ListingVersionResult {
  if (!error) return 'saved';
  if (error.message.includes('listing_forbidden')) return 'forbidden';
  if (error.message.includes('listing_changed') || error.message.includes('listing_not_found')) return 'conflict';
  console.error(`[listing-version] ${action} failed`, { productId, error: error.message });
  return 'failed';
}

export async function saveListingVersion(db: SupabaseClient, input: {
  productId: string;
  vendorId: string;
  userId: string;
  proposed: Record<string, unknown>;
  productUpdatedAt: string;
  open: ListingVersion | null;
}): Promise<{ result: ListingVersionResult; /** The listing's version after the save. */ productUpdatedAt: string }> {
  const { data, error } = await db.rpc('save_product_version', {
    p_product_id: input.productId,
    p_vendor_id: input.vendorId,
    p_submitted_by: input.userId,
    p_proposed: input.proposed,
    p_expected_product_updated_at: input.productUpdatedAt,
    p_expected_version_updated_at: input.open?.updated_at ?? null,
  });
  return { result: listingVersionResult(error, 'save', input.productId), productUpdatedAt: data?.product_updated_at };
}

/** Ends the open update; the live listing is not touched. */
export async function withdrawListingVersion(db: SupabaseClient, input: {
  productId: string;
  vendorId: string;
  userId: string;
  expectedUpdatedAt: string;
}): Promise<ListingVersionResult> {
  const { error } = await db.rpc('withdraw_product_version', {
    p_product_id: input.productId,
    p_vendor_id: input.vendorId,
    p_actor: input.userId,
    p_expected_version_updated_at: input.expectedUpdatedAt,
  });
  return listingVersionResult(error, 'withdraw', input.productId);
}
