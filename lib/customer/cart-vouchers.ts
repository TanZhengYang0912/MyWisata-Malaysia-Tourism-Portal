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
