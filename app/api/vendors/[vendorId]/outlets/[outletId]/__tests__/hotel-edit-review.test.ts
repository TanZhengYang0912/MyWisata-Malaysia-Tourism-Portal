import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isHotel: false,
  isOutletManager: false,
  existingOutlet: {
    id: "o1",
    name: "Old Food Name",
    address: "10 Jalan Alor",
    city: "Kuala Lumpur",
    state: "Kuala Lumpur",
    postcode: "50200",
    country: "Malaysia",
    lat: 3.145,
    lng: 101.709,
    phone: "+60 3-2141 0000",
    email: "hello@food.my",
    operating_hours: null,
    welcome_message: "Welcome!",
    welcome_enabled: true,
    wheelchair_accessible: true,
    pet_friendly: false,
    food_service_modes: ["dine_in", "takeaway"],
    badge_slugs: [],
    accommodation_type_slugs: [],
    status: "active",
    review_status: "approved",
  } as Record<string, unknown>,
  outletUpdates: [] as Array<Record<string, unknown>>,
  upserts: [] as Array<{ profile: Record<string, unknown> }>,
  audits: [] as Array<Record<string, unknown>>,
  slots: [] as string[],
  badgeLinks: [] as Array<{ status: string; badges: { slug: string; is_active: boolean } }>,
  updateError: null as null | { message: string },
  pending: null as null | { id: string; payload: Record<string, unknown> },
}));

vi.mock("@/lib/vendor-authorization", () => ({
  authorizeVendor: vi.fn(),
  authorizeOutlet: vi.fn(async () => ({
    ok: true,
    access: {
      userId: "u1", vendorId: "v1", isOutletManager: state.isOutletManager,
      serviceDb: {
        from: (table: string) => {
          if (table === "booking_slots") {
            const slots = { select: () => slots, eq: () => slots, in: () => slots, gt: () => slots, order: () => slots, limit: async () => ({ data: state.slots.map((starts_at) => ({ starts_at })), error: null }) };
            return slots;
          }
          let pendingUpdate: Record<string, unknown> | null = null;
          const chain = {
            update: (payload: Record<string, unknown>) => {
              pendingUpdate = payload;
              state.outletUpdates.push(payload);
              return chain;
            },
            eq: () => chain,
            select: () => chain,
            single: async () => ({
              data: pendingUpdate ? { ...state.existingOutlet, ...pendingUpdate } : { ...state.existingOutlet, outlet_badges: state.badgeLinks },
              error: pendingUpdate ? state.updateError : null,
            }),
          };
          return chain;
        },
      },
    },
  })),
}));
vi.mock("@/lib/customer/hotel-outlet", () => ({ isHotelOutlet: vi.fn(async () => state.isHotel) }));
vi.mock("@/lib/vendor/hotel-profile", () => ({
  loadLiveHotelProfile: vi.fn(async () => ({ about: "Old", amenityCodes: ["wifi"], checkInTime: "15:00", checkOutTime: "12:00", policies: "", photos: [], name: "Old Name" })),
  getPendingHotelProfile: vi.fn(async () => state.pending),
  upsertPendingHotelProfile: vi.fn(async (_db: unknown, input: { profile: Record<string, unknown> }) => { state.upserts.push(input); return { id: "s1", created: true }; }),
}));
vi.mock("@/lib/audit", () => {
  const fn = vi.fn(async (audit: Record<string, unknown>) => {
    state.audits.push(audit);
    return { audit_id: "a1", notification_ids: [], notification_count: 0 };
  });
  return {
    AuditPersistenceError: class AuditPersistenceError extends Error {},
    recordAudit: fn,
    requireRecordAudit: fn,
  };
});

const route = await import("../route");
const params = { params: Promise.resolve({ vendorId: "v1", outletId: "o1" }) };
const patch = (body: unknown) => route.PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), params);

describe("outlet detail edits", () => {
  beforeEach(() => {
    state.isHotel = false;
    state.isOutletManager = false;
    state.existingOutlet = {
      id: "o1",
      name: "Old Food Name",
      address: "10 Jalan Alor",
      city: "Kuala Lumpur",
      state: "Kuala Lumpur",
      postcode: "50200",
      country: "Malaysia",
      lat: 3.145,
      lng: 101.709,
      phone: "+60 3-2141 0000",
      email: "hello@food.my",
      operating_hours: null,
      welcome_message: "Welcome!",
      welcome_enabled: true,
      wheelchair_accessible: true,
      pet_friendly: false,
      food_service_modes: ["dine_in", "takeaway"],
      badge_slugs: [],
      accommodation_type_slugs: [],
      status: "active",
      review_status: "approved",
    };
    state.outletUpdates = [];
    state.upserts = [];
    state.audits = [];
    state.pending = null;
    state.badgeLinks = [];
    state.updateError = null;
  });

  it("keeps an approved non-hotel outlet live when updating operational fields without resetting review", async () => {
    const response = await patch({ phone: "+60 3-9999 8888", welcomeMessage: "Freshly cooked daily!" });
    expect(response.status).toBe(200);
    expect(state.outletUpdates[0]).toEqual({
      phone: "+60 3-9999 8888",
      welcome_message: "Freshly cooked daily!",
    });
    expect(state.outletUpdates[0]).not.toHaveProperty("status");
    expect(state.outletUpdates[0]).not.toHaveProperty("review_status");
    expect(state.audits).toHaveLength(0);
    expect(state.upserts).toHaveLength(0);
  });

  it("keeps an approved non-hotel outlet live on core rename/address edits and records a post-moderation audit", async () => {
    const response = await patch({ name: "New Food Name", address: "22 Jalan Bukit Bintang" });
    expect(response.status).toBe(200);
    expect(state.outletUpdates[0]).toEqual({
      name: "New Food Name",
      address: "22 Jalan Bukit Bintang",
    });
    expect(state.outletUpdates[0]).not.toHaveProperty("status");
    expect(state.outletUpdates[0]).not.toHaveProperty("review_status");
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]).toMatchObject({
      action: "outlet.core_details_updated",
      entityType: "outlet",
      entityId: "o1",
      beforeData: { name: "Old Food Name", address: "10 Jalan Alor" },
      afterData: { name: "New Food Name", address: "22 Jalan Bukit Bintang" },
    });
    expect(state.upserts).toHaveLength(0);
  });

  it("skips writing to the database when submitted values are unchanged", async () => {
    const response = await patch({ name: "Old Food Name", phone: "+60 3-2141 0000" });
    expect(response.status).toBe(200);
    expect(state.outletUpdates).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  it("keeps a hotel live and sends its rename for review", async () => {
    state.isHotel = true;
    const response = await patch({ name: "New Hotel Name", wheelchairAccessible: true });
    expect(response.status).toBe(202);
    expect((await response.json()).data.pendingReview).toBe(true);
    expect(state.outletUpdates).toHaveLength(0);
    expect(state.upserts[0].profile).toMatchObject({ name: "New Hotel Name", about: "Old", amenityCodes: ["wifi", "accessible"] });
  });

  it("lets a hotel's outlet manager change opening hours directly", async () => {
    state.isHotel = true;
    state.isOutletManager = true;
    const hours = { mon: { open: "00:00", close: "23:59" } };
    expect((await patch({ operatingHours: hours })).status).toBe(200);
    expect(state.outletUpdates[0]).toEqual({ operating_hours: hours });
    expect(state.upserts).toHaveLength(0);
  });

  it("warns about time slots that stay bookable on a day that is now closed", async () => {
    state.isOutletManager = true;
    // 10:00 on Mon 28 Dec (closed by a one-off day) and on Tue 29 Dec (open), Malaysia time.
    state.slots = ["2026-12-28T02:00:00.000Z", "2026-12-28T06:00:00.000Z", "2026-12-29T02:00:00.000Z"];
    const open = { open: "09:00", close: "18:00" };
    const response = await patch({ operatingHours: { mon: open, tue: open, "2026-12-28": { ...open, closed: true } } });
    state.slots = [];
    expect((await response.json()).data.slotsOnClosedDays).toEqual({ count: 2, dates: ["2026-12-28"] });
  });

  it("saves outlet badge-only changes without triggering content review", async () => {
    expect((await patch({ badgeSlugs: ["hidden_gem", "family_friendly"] })).status).toBe(200);
    expect(state.outletUpdates[0]).toEqual({ badge_slugs: ["hidden_gem", "family_friendly"] });
    expect(state.upserts).toHaveLength(0);
  });

  it("writes nothing when the badges equal the choice that already waits", async () => {
    state.badgeLinks = [
      { status: "approved", badges: { slug: "hidden_gem", is_active: true } },
      { status: "pending", badges: { slug: "late_night", is_active: true } },
    ];
    const response = await patch({ badgeSlugs: ["late_night", "hidden_gem"] });
    expect(response.status).toBe(200);
    expect((await response.json()).data).not.toHaveProperty("outlet_badges");
    expect(state.outletUpdates).toHaveLength(0);
  });

  it("explains a badge that is no longer available", async () => {
    state.updateError = { message: "outlet_badge_not_available" };
    const response = await patch({ badgeSlugs: ["late_night"] });
    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe("INVALID_BADGES");
  });

  it.each([{ welcomeMessage: "Hi" }, { welcomeEnabled: false }, { operatingHours: {}, welcomeMessage: "Hi" }])("keeps the welcome message for the owner: %j", async (body) => {
    state.isOutletManager = true;
    const res = await patch(body);
    expect(res.status).toBe(403);
    expect(state.outletUpdates).toHaveLength(0);
  });

  it("lets the owner change the welcome message", async () => {
    const res = await patch({ welcomeMessage: "Selamat datang" });
    expect(res.status).toBe(200);
    expect(state.outletUpdates).toEqual([{ welcome_message: "Selamat datang" }]);
  });

  it("does not let an outlet manager choose badges", async () => {
    state.isOutletManager = true;
    expect((await patch({ badgeSlugs: ["hidden_gem"] })).status).toBe(403);
    expect(state.outletUpdates).toHaveLength(0);
  });

  it("saves accommodation property types directly for hotel outlets", async () => {
    state.isHotel = true;
    expect((await patch({ accommodationTypeSlugs: ["resort"] })).status).toBe(200);
    expect(state.outletUpdates[0]).toEqual({ accommodation_type_slugs: ["resort"] });
    expect(state.upserts).toHaveLength(0);
  });

  it("rejects accommodation property types for non-hotel outlets", async () => {
    expect((await patch({ accommodationTypeSlugs: ["resort"] })).status).toBe(422);
    expect(state.outletUpdates).toHaveLength(0);
  });
});

describe("outlet update schema", () => {
  it("does not invent food service modes the vendor never sent", async () => {
    const { outletUpdateSchema } = await import("@/lib/validation/vendor-schemas");
    expect(outletUpdateSchema.parse({ operatingHours: { mon: { open: "09:00", close: "18:00" } } })).not.toHaveProperty("foodServiceModes");
    expect(outletUpdateSchema.parse({ foodServiceModes: ["takeaway"] })).toEqual({ foodServiceModes: ["takeaway"] });
  });
});

describe("outlet form feedback", () => {
  it("tells a hotel vendor their edit is under review while the hotel stays live", async () => {
    const { readFileSync } = await import("node:fs");
    const form = readFileSync(`${process.cwd()}/components/vendor/outlet-form.tsx`, "utf8");
    expect(form).toContain("res.status === 202");
    expect(form).toContain("t('outletForm.hotelPendingReview')");
  });
});

describe("hotel edits from the full outlet form", () => {
  beforeEach(() => { state.isHotel = true; state.isOutletManager = false; state.outletUpdates = []; state.upserts = []; });

  it("keeps an earlier pending change when the form re-sends the live value", async () => {
    state.pending = { id: "s1", payload: { about: "Old", amenityCodes: ["wifi", "accessible"], checkInTime: "15:00", checkOutTime: "12:00", policies: "", photos: [], name: "Pending Name" } };
    expect((await patch({ name: "Old Name", phone: "+60 4-955 1001", wheelchairAccessible: null })).status).toBe(202);
    expect(state.upserts[0].profile).toMatchObject({ name: "Pending Name", phone: "+60 4-955 1001", amenityCodes: ["wifi", "accessible"] });
  });

  it("keeps a badge choice sent together with hotel details", async () => {
    state.pending = null;
    state.badgeLinks = [];
    expect((await patch({ name: "New Name", badgeSlugs: ["hidden_gem"] })).status).toBe(202);
    expect(state.outletUpdates).toEqual([{ badge_slugs: ["hidden_gem"] }]);
  });

  it("queues no review when the form is saved untouched", async () => {
    state.pending = null;
    const response = await patch({ name: "Old Name", welcomeMessage: "Welcome!" });
    expect(response.status).toBe(200);
    expect((await response.json()).data.pendingReview).toBe(false);
    expect(state.upserts).toHaveLength(0);
  });

  it("accepts the same field lengths as the outlet form", async () => {
    const { hotelProfileSchema } = await import("@/lib/validation/vendor-schemas");
    const base = { about: "", amenityCodes: [], checkInTime: "15:00", checkOutTime: "12:00", policies: "", photos: [] };
    expect(hotelProfileSchema.safeParse({ ...base, name: "n".repeat(255), address: "a".repeat(500), city: "c".repeat(100), state: "s".repeat(100), postcode: "p".repeat(20) }).success).toBe(true);
  });
});
