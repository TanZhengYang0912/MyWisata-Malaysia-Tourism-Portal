import type { CartItem, StayBookingDetails } from "@/backend/core/types";

export class CartMutationError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "CartMutationError";
    this.code = code;
    this.status = status;
  }
}

async function guestCartRequest(method: string, body?: unknown): Promise<CartItem[]> {
  if (method !== "GET") {
    const session = await fetch("/api/guest/session", { method: "POST", credentials: "same-origin" });
    if (!session.ok) throw new Error("Guest checkout is unavailable");
  }
  const response = await fetch("/api/guest/cart", {
    method,
    credentials: "same-origin",
    cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    if (payload?.error?.code) {
      throw new CartMutationError(payload.error.code, payload.error.message ?? "Unable to update the guest cart", response.status);
    }
    throw new Error("Unable to update the guest cart");
  }
  const payload = await response.json();
  return payload.data.items;
}
export const getGuestCart = () => guestCartRequest("GET");
export const addGuestCartItem = (item: CartItem) => guestCartRequest("POST", { item });
export const updateGuestCartQty = (key: string, quantity: number) => guestCartRequest("PATCH", { key, quantity });
export const updateGuestCartStayDetails = (cartItemId: string, stayDetails: StayBookingDetails) => guestCartRequest("PATCH", { cartItemId, stayDetails });
export const removeGuestCartItem = (key: string) => updateGuestCartQty(key, 0);
export const clearGuestCart = () => guestCartRequest("DELETE");
