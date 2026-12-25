import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/backend/supabase", () => ({ supabase: {} }));

import { getProductReviewEligibility } from "@/backend/domains/catalogue";

function client(data: unknown, error: unknown = null) {
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error }).then(resolve),
  };
  for (const method of ["select", "eq", "in", "limit"]) query[method] = vi.fn(() => query);
  const from = vi.fn(() => query);
  return { db: { from } as unknown as SupabaseClient, from, query };
}

const items = [{ id: "item-1" }, { id: "item-2" }];
const read = (userDb: SupabaseClient, serviceDb: SupabaseClient) =>
  getProductReviewEligibility("product-1", "user-1", { outletId: "outlet-1" }, userDb, serviceDb);

describe("product review eligibility", () => {
  let user: ReturnType<typeof client>;

  beforeEach(() => {
    user = client(items);
  });

  it("proves the purchase with the viewer's client, without embedding reviews", async () => {
    const service = client([{ order_item_id: "item-1" }]);

    await expect(read(user.db, service.db)).resolves.toEqual({ state: "eligible", canReview: true, orderItemId: "item-2" });

    expect(user.from.mock.calls).toEqual([["order_items"]]);
    expect(user.query.select).toHaveBeenCalledWith("id,orders!inner(user_id,status)");
    expect(user.query.eq).toHaveBeenCalledWith("orders.user_id", "user-1");
    expect(user.query.eq).toHaveBeenCalledWith("outlet_id", "outlet-1");
    expect(service.from.mock.calls).toEqual([["reviews"]]);
    expect(service.query.in).toHaveBeenCalledWith("order_item_id", ["item-1", "item-2"]);
  });

  it("counts every existing review, including one the viewer cannot see", async () => {
    const service = client([{ order_item_id: "item-1" }, { order_item_id: "item-2" }]);

    await expect(read(user.db, service.db)).resolves.toEqual({ state: "already_reviewed", canReview: false, orderItemId: null });
    expect(service.query.select).toHaveBeenCalledWith("order_item_id");
  });

  it("answers not purchased without reading reviews", async () => {
    const service = client([]);

    await expect(read(client([]).db, service.db)).resolves.toEqual({ state: "not_purchased", canReview: false, orderItemId: null });
    expect(service.from).not.toHaveBeenCalled();
  });

  it("fails when either read fails", async () => {
    const failure = { message: "read failed" };

    await expect(read(client(null, failure).db, client([]).db)).rejects.toEqual(failure);
    await expect(read(user.db, client(null, failure).db)).rejects.toEqual(failure);
  });
});
