import { createClient } from "@/lib/supabase/server";
import { apiFail, apiOk } from "@/lib/validation/schemas";
import type { CustomerVoucher, CustomerVoucherClaim, CustomerVoucherTab } from "@/lib/customer/voucher-claims";
import { resolveOutletImage, type ManagedPlaceImage, type OutletGalleryImage } from "@/lib/outlet-images";
import { vendorImageUrl } from "@/lib/storage/vendor-image";
import { productImageUrl } from "@/lib/storage/product-image";
import { signVoucherStoreToken } from "@/lib/vouchers/store-token";

type Relation<T> = T | T[] | null;
type OutletSummary = { id: string; name: string; city: string | null; state: string | null; status?: string; review_status?: string; outlet_pages: Relation<{ hero_url: string | null }>; media_assets: OutletGalleryImage[] | null };
type ProductOffer = { outlet_id: string; status: string | null; outlets: Relation<OutletSummary> };
type EligibleProduct = { id: string; name: string; status: string | null; review_status: string | null; cover_url: string | null };
type EligibleOfferRow = { outlet_id: string; product_id: string; status: string | null; products: Relation<EligibleProduct> };
type VoucherRow = {
  id: string;
  vendor_id: string | null;
  platform_cap: number | null;
  is_active: boolean;
  outlet_id: string | null;
  code: string;
  name: string;
  voucher_type: "percent" | "fixed" | "bogo";
  buy_quantity: number | null;
  free_quantity: number | null;
  discount_value: number;
  min_spend: number | null;
  valid_from: string | null;
  valid_until: string | null;
  max_uses: number | null;
  per_customer_limit: number | null;
  uses_count: number;
  reserved_uses?: number | null;
  redemption_mode: "online" | "in_store" | "both";
  product_id: string | null;
  vendors: Relation<{ id: string; name: string; logo_url: string | null; cover_url: string | null }>;
  outlets: Relation<OutletSummary>;
  products: Relation<{ id: string; name: string; status: string | null; review_status: string | null; cover_url: string | null; outlet_offers: ProductOffer[] | null }>;
};
type ClaimRow = { id: string; voucher_id: string; status: CustomerVoucherClaim["status"]; claimed_at: string; redeemed_at: string | null; expires_at: string | null };

function relation<T>(value: Relation<T>): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

function getOutletImage(outlet: OutletSummary | null, managedPlaceImages: ManagedPlaceImage[]) {
  if (!outlet) return null;
  const outletPage = relation(outlet.outlet_pages);
  return resolveOutletImage({ outletName: outlet.name, outletHeroUrl: outletPage?.hero_url, managedPlaceImages, outletGalleryImages: outlet.media_assets ?? [] });
}

// Every use is taken or held by an unpaid order, so checkout would refuse it.
function isFullyUsed(row: VoucherRow) {
  return row.max_uses !== null && Number(row.uses_count ?? 0) + Number(row.reserved_uses ?? 0) >= row.max_uses;
}

function mapVoucher(row: VoucherRow, claim: ClaimRow | undefined, eligibleProductsByOutlet: Map<string, EligibleProduct[]>, managedPlaceImages: ManagedPlaceImage[]): CustomerVoucher {
  const vendor = relation(row.vendors);
  const outlet = relation(row.outlets);
  const product = relation(row.products);
  const activeProductOutlets = (product?.outlet_offers ?? [])
    .filter((offer) => offer.status === "active")
    .map((offer) => relation(offer.outlets))
    .filter((candidate): candidate is OutletSummary => Boolean(candidate));
  const productLocationLabels = [...new Map(activeProductOutlets.map((candidate) => [candidate.id, [candidate.city, candidate.state].filter(Boolean).join(", ") || candidate.name])).values()];
  const locationLabel = outlet
    ? [outlet.city, outlet.state].filter(Boolean).join(", ") || outlet.name
    : productLocationLabels.length <= 2
      ? productLocationLabels.join(" · ") || null
      : `${productLocationLabels.slice(0, 2).join(" · ")} + ${productLocationLabels.length - 2} more outlets`;
  const outletImageUrl = getOutletImage(outlet, managedPlaceImages) ?? getOutletImage(activeProductOutlets[0] ?? null, managedPlaceImages);
  // A one-product voucher covers only that product, also when it belongs to one outlet.
  const eligibleProducts = product
    ? [{ id: product.id, name: product.name, status: product.status, review_status: product.review_status, cover_url: product.cover_url }]
    : row.outlet_id
      ? eligibleProductsByOutlet.get(row.outlet_id) ?? []
      : [];
  return {
    id: row.id,
    vendorId: row.vendor_id ?? "platform",
    vendorName: row.vendor_id === null ? "MYLawatan" : vendor?.name ?? "Verified partner",
    platformCap: row.platform_cap ?? undefined,
    unavailable: !row.is_active || isFullyUsed(row),
    vendorLogoUrl: vendorImageUrl(vendor?.logo_url),
    vendorCoverUrl: vendorImageUrl(vendor?.cover_url),
    outletId: row.outlet_id,
    outletName: outlet?.name ?? null,
    outletImageUrl,
    locationLabel,
    productId: row.product_id,
    productName: product?.name ?? null,
    eligibleProductCount: eligibleProducts.length,
    eligibleProductNames: eligibleProducts.map((eligibleProduct) => eligibleProduct.name),
    // Thumbnails for the ticket's product strip; same bounded list as the names.
    eligibleProducts: eligibleProducts.map((eligibleProduct) => ({ name: eligibleProduct.name, imageUrl: productImageUrl(eligibleProduct.cover_url) })),
    code: row.code,
    name: row.name,
    voucherType: row.voucher_type,
    buyQuantity: row.buy_quantity,
    freeQuantity: row.free_quantity,
    discountValue: Number(row.discount_value),
    minSpend: Number(row.min_spend ?? 0),
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    maxUses: row.max_uses,
    usesCount: Number(row.uses_count ?? 0),
    reservedUses: Number(row.reserved_uses ?? 0),
    redemptionMode: row.redemption_mode,
    claim: claim ? {
      id: claim.id,
      status: claim.status,
      claimedAt: claim.claimed_at,
      redeemedAt: claim.redeemed_at,
      expiresAt: claim.expires_at,
      storeToken: row.is_active && claim.status === "claimed" && ["in_store", "both"].includes(row.redemption_mode)
        ? signVoucherStoreToken({ claimId: claim.id, voucherId: row.id, outletId: row.outlet_id, exp: Math.floor(new Date(claim.expires_at ?? row.valid_until ?? Date.now() + 86_400_000).getTime() / 1000) })
        : undefined,
    } : null,
  };
}

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return apiFail("UNAUTHORIZED", "Sign in required", 401);

  const rawTab = new URL(request.url).searchParams.get("tab") ?? "deals";
  if (rawTab !== "deals" && rawTab !== "mine") return apiFail("INVALID_TAB", "Choose a voucher tab", 400);
  const tab = rawTab as CustomerVoucherTab;

  const { data: claims, error: claimError } = await db.from("customer_voucher_claims")
    .select("id,voucher_id,status,claimed_at,redeemed_at,expires_at")
    .eq("user_id", user.id)
    .order("claimed_at", { ascending: false });
  if (claimError) return apiFail("DB_ERROR", "Unable to load your vouchers", 500);

  const claimByVoucher = new Map((claims ?? []).map((claim) => [claim.voucher_id, claim as ClaimRow]));
  const claimedVoucherIds = new Set(claimByVoucher.keys());
  if (tab === "mine" && claimedVoucherIds.size === 0) {
    return apiOk({ tab, vouchers: [] });
  }

  // A voucher typed in as a code is spent without touching the saved claim, so the claim alone cannot tell.
  const { data: ownUses, error: ownUsesError } = claimedVoucherIds.size
    ? await db.from("voucher_redemptions").select("voucher_id,created_at").eq("user_id", user.id).in("voucher_id", [...claimedVoucherIds]).order("created_at", { ascending: false })
    : { data: [], error: null };
  if (ownUsesError) return apiFail("DB_ERROR", "Unable to load your vouchers", 500);
  const usesByVoucher = new Map<string, string[]>();
  for (const use of ownUses ?? []) usesByVoucher.set(use.voucher_id, [...(usesByVoucher.get(use.voucher_id) ?? []), use.created_at]);
  const claimOf = (row: VoucherRow): ClaimRow | undefined => {
    const claim = claimByVoucher.get(row.id);
    const uses = usesByVoucher.get(row.id) ?? [];
    const isUsedUp = claim?.status === "claimed" && row.per_customer_limit !== null && uses.length >= row.per_customer_limit;
    return claim && isUsedUp ? { ...claim, status: "redeemed", redeemed_at: uses[0] ?? null } : claim;
  };

  const nowIso = new Date().toISOString();
  const voucherQuery = db.from("vouchers")
    .select("id,vendor_id,platform_cap,is_active,outlet_id,product_id,code,name,voucher_type,buy_quantity,free_quantity,discount_value,min_spend,valid_from,valid_until,claim_from,claim_until,max_uses,per_customer_limit,uses_count,reserved_uses,redemption_mode,vendors(id,name,logo_url,cover_url),outlets(id,name,city,state,status,review_status,outlet_pages(hero_url),media_assets(url,alt_text,media_type,sort_order)),products(id,name,status,review_status,cover_url,outlet_offers(outlet_id,status,outlets(id,name,city,state,outlet_pages(hero_url),media_assets(url,alt_text,media_type,sort_order))))");
  const filteredVoucherQuery = tab === "deals"
    ? voucherQuery
      .is("vendor_id", null)
      .eq("platform_state", "published")
      .lte("valid_from", nowIso)
      .eq("vendor_review_status", "approved")
      .eq("is_active", true)
      .eq("review_status", "approved")
      .eq("is_claimable", true)
      .in("redemption_mode", ["online", "in_store", "both"])
      .or(`valid_until.is.null,valid_until.gte.${nowIso}`)
    : voucherQuery
      .eq("review_status", "approved")
      .in("id", [...claimedVoucherIds]);

  const { data: rows, error: voucherError } = await filteredVoucherQuery.order("created_at", { ascending: false });
  if (voucherError) return apiFail("DB_ERROR", "Unable to load voucher deals", 500);

  const nowMs = Date.now();
  const visibleRows = (rows ?? []).filter((row) => {
    if (tab !== "deals") return true;
    const claimFrom = (row as { claim_from?: string | null }).claim_from;
    const claimUntil = (row as { claim_until?: string | null }).claim_until;
    if (claimFrom && Date.parse(claimFrom) > nowMs) return false;
    if (claimUntil && Date.parse(claimUntil) < nowMs) return false;
    if (isFullyUsed(row as VoucherRow)) return false;
    return true;
  });

  const vendorIds = [...new Set(visibleRows.map((row) => row.vendor_id).filter((id): id is string => Boolean(id)))];
  const { data: managedPlaces, error: managedPlacesError } = vendorIds.length
    ? await db.from("places").select("managed_by_vendor_id,name,image_url").in("managed_by_vendor_id", vendorIds).eq("level", "poi").eq("status", "active")
    : { data: [], error: null };
  if (managedPlacesError) return apiFail("DB_ERROR", "Unable to load outlet imagery", 500);
  const managedPlaceImagesByVendor = new Map<string, ManagedPlaceImage[]>();
  for (const place of (managedPlaces ?? []) as Array<{ managed_by_vendor_id: string | null; name: string; image_url: string | null }>) {
    if (!place.managed_by_vendor_id) continue;
    const images = managedPlaceImagesByVendor.get(place.managed_by_vendor_id) ?? [];
    images.push({ name: place.name, imageUrl: place.image_url });
    managedPlaceImagesByVendor.set(place.managed_by_vendor_id, images);
  }

  const outletIds = [...new Set(visibleRows.map((row) => row.outlet_id).filter((outletId): outletId is string => Boolean(outletId)))];
  const { data: offerRows, error: offerError } = outletIds.length
    ? await db.from("outlet_offers")
      .select("outlet_id,product_id,status,products(id,name,status,review_status,cover_url)")
      .in("outlet_id", outletIds)
      .eq("status", "active")
    : { data: [], error: null };
  if (offerError) return apiFail("DB_ERROR", "Unable to load voucher product coverage", 500);

  const eligibleProductsByOutlet = new Map<string, EligibleProduct[]>();
  for (const offer of (offerRows ?? []) as unknown as EligibleOfferRow[]) {
    const product = relation(offer.products);
    if (!product || product.status !== "active" || product.review_status !== "approved") continue;
    const products = eligibleProductsByOutlet.get(offer.outlet_id) ?? [];
    if (!products.some((existing) => existing.id === product.id)) products.push(product);
    eligibleProductsByOutlet.set(offer.outlet_id, products);
  }

  const vouchers = visibleRows
    .filter((row) => !row.outlet_id || (relation((row as unknown as VoucherRow).outlets)?.status === "active" && relation((row as unknown as VoucherRow).outlets)?.review_status === "approved"))
    .map((row) => mapVoucher(row as unknown as VoucherRow, claimOf(row as unknown as VoucherRow), eligibleProductsByOutlet, managedPlaceImagesByVendor.get(row.vendor_id ?? "") ?? []));
  return apiOk({
    tab,
    vouchers: tab === "mine"
      ? vouchers.filter((voucher) => voucher.claim !== null)
      : vouchers.filter((voucher) => !claimedVoucherIds.has(voucher.id)),
  });
}
