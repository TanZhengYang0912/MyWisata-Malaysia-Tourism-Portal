import { createHash } from "node:crypto";
import type { StayBookingDetails } from "@/backend/core/types";

export type CheckoutRequest = {
  selectedKeys?: string[];
  voucherCode?: string | null;
  claimId?: string | null;
  paymentMethod: string;
  paymentProvider?: string | null;
  foodServiceModes?: { outletId: string; mode: "dine_in" | "takeaway" }[];
};

export type NormalizedCheckoutRequest = {
  selectedKeys: string[] | null;
  voucherCode: string | null;
  claimId: string | null;
  paymentMethod: string;
  paymentProvider: string | null;
  foodServiceModes: { outletId: string; mode: "dine_in" | "takeaway" }[];
};

export function normalizeCheckoutRequest(input: CheckoutRequest): NormalizedCheckoutRequest {
  const selectedKeys = input.selectedKeys?.length
    ? [...new Set(input.selectedKeys)].sort()
    : null;

  return {
    selectedKeys,
    voucherCode: input.voucherCode?.trim().toUpperCase() || null,
    claimId: input.claimId?.trim() || null,
    paymentMethod: input.paymentMethod.trim().toLowerCase(),
    paymentProvider: input.paymentProvider?.trim().toLowerCase() || null,
    foodServiceModes: [...(input.foodServiceModes ?? [])]
      .map(({ outletId, mode }) => ({ outletId: outletId.trim().toLowerCase(), mode }))
      .sort((a, b) => a.outletId.localeCompare(b.outletId)),
  };
}

export type CheckoutLineSnapshot = {
  cartItemId: string;
  quantity: number;
  unitPrice: number;
  nights: number;
  outletId: string | null;
};

export function buildCheckoutRequestHash(input: NormalizedCheckoutRequest & {
  subject?: unknown;
  contact?: unknown;
  stayLineDetails?: { cartItemId: string; stayDetails: StayBookingDetails }[];
  lineSnapshots?: CheckoutLineSnapshot[];
}): string {
  const normalized = input.lineSnapshots
    ? {
      ...input,
      lineSnapshots: [...input.lineSnapshots].sort((a, b) => a.cartItemId.localeCompare(b.cartItemId)),
    }
    : input;
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export function createIdempotencyKey(): string {
  return crypto.randomUUID();
}
