import type { CartTotals } from "@/backend/core/helpers";
import type { PricedVoucher, Voucher, VoucherProblemCode } from "@/backend/core/types";
import { normalizeVoucherCode } from "@/lib/validation/postgrest-filter";

/** An order takes one voucher per vendor plus one platform voucher; each has its own slot. */
export const PLATFORM_SLOT = "platform";
/** Same limit as checkoutPrepareSchema. */
const MAX_VOUCHERS = 30;

export function voucherSlot(voucher: Voucher): string {
  return voucher.vendorId ?? PLATFORM_SLOT;
}

export function readVoucherCodes(search: string): string[] {
  const codes = new URLSearchParams(search).getAll("voucher").map(normalizeVoucherCode).filter(Boolean);
  return [...new Set(codes)].slice(0, MAX_VOUCHERS);
}

/** Newest choice first: that one wins when two vouchers want the same slot. */
export function mergeVoucherCodes(incoming: string[], current: string[]): string[] {
  return [...new Set([...incoming, ...current])].slice(0, MAX_VOUCHERS);
}

/** One voucher per slot, in the order of the codes: the database answers in its own order. */
export function vouchersInUse(codes: string[], found: Voucher[]): Voucher[] {
  const vouchers = codes.flatMap((code) => found.find((voucher) => voucher.code === code) ?? []);
  return vouchers.filter((voucher, index) => vouchers.findIndex((other) => voucherSlot(other) === voucherSlot(voucher)) === index);
}

/** Null keeps the history state Next.js needs: it adds its own only when it is given none. */
export function removeAddressParam(name: string) {
  const params = new URLSearchParams(window.location.search);
  if (!params.has(name)) return;
  params.delete(name);
  const query = params.toString();
  window.history.replaceState(null, "", query ? `${window.location.pathname}?${query}` : window.location.pathname);
}

export function voucherHref(path: "/customer/cart" | "/customer/checkout", codes: string[]): string {
  const query = codes.map((code) => `voucher=${encodeURIComponent(code)}`).join("&");
  return query ? `${path}?${query}` : path;
}

/** Every voucher of one slot, priced as if it replaced the one applied there now. Best saving first. */
export function voucherChoices(
  slot: string,
  vouchers: Voucher[],
  applied: Voucher[],
  price: (vouchers: Voucher[]) => CartTotals,
): PricedVoucher[] {
  const others = applied.filter((voucher) => voucherSlot(voucher) !== slot);
  // A voucher without an end date sorts after the ones that run out.
  const endsAt = (value: string) => value ? Date.parse(value) : Number.MAX_SAFE_INTEGER;
  return vouchers
    .filter((voucher) => voucherSlot(voucher) === slot)
    .map((voucher) => price([...others, voucher]).vouchers.at(-1)!)
    .sort((a, b) => b.discount - a.discount || endsAt(a.voucher.expiresAt) - endsAt(b.voucher.expiresAt));
}

export type VoucherCheckItem = { productId: string; outletId?: string; quantity: number; unitPrice: number };
export type VoucherCheck = {
  code: string;
  intent: "view" | "apply";
  cartSubtotal: number;
  /** What the vendor vouchers in use take off; only a platform voucher needs it. */
  vendorDiscount: number;
  items: VoucherCheckItem[];
  signal?: AbortSignal;
};

/** Asks the server about limits the browser cannot know. Throws when it cannot answer, so that is never read as a refusal. */
export async function checkVoucher({ signal, ...check }: VoucherCheck): Promise<{ valid: true } | { valid: false; problem: VoucherProblemCode }> {
  const response = await fetch("/api/vouchers/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(check),
    signal,
  });
  const body = await response.json().catch(() => null) as { data?: { valid?: boolean; reasonCode?: VoucherProblemCode } } | null;
  if (!response.ok || typeof body?.data?.valid !== "boolean") throw new Error("voucher_check_failed");
  return body.data.valid ? { valid: true } : { valid: false, problem: body.data.reasonCode ?? "unavailable" };
}
