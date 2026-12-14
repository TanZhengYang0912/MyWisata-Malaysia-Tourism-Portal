"use server";

import { createClient } from "@/lib/supabase/server";
import { createTrip, deleteTrip, getTripById, getTripItems, getTripNameSequence, getTrips, updateTripDates } from "@/backend/domains/trips";
import type { AddTripItemInput, AddTripItemsBatchInput, TripWrite, TripMutationCode } from "@/backend/domains/trips";
import { searchTripActivities } from "@/backend/domains/catalogue";
import { getCachedDiscoveryActivityData } from "@/lib/cache/catalogue-cache";
import { getTripDiscoveryAnchor } from "@/lib/customer/trip-planner";
import { z } from "zod";
import { databaseUuidSchema } from "@/lib/validation/schemas";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { nextDefaultTripName, parseSubmittedTripDates, parseSubmittedTripName } from "@/lib/customer/trip-name";

const tripIdSchema = z.string().trim().min(1).max(128);
const itemIdSchema = z.string().trim().min(1).max(128);
const versionSchema = z.string().trim().min(1).max(128);
const isoDateSchema = z.string().date();
const scheduledTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);

const tripDiscoverySchema = z.object({
  tripId: tripIdSchema,
  near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().optional(),
});

const deleteTripSchema = z.object({
  tripId: tripIdSchema,
  version: versionSchema,
}).strict();

const updateTripDatesInputSchema = z.object({
  tripId: tripIdSchema,
  dates: z.object({ start_date: z.unknown(), end_date: z.unknown() }).strict(),
  version: versionSchema,
}).strict();

const addTripItemSchema = z.object({
  trip_id: tripIdSchema,
  experience_id: itemIdSchema.optional(),
  source: z.enum(["vendor", "location"]),
  kind: z.enum(["custom", "gps"]).optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  label: z.string().trim().min(1).max(200),
  sublabel: z.string().max(300).optional(),
  scheduled_date: isoDateSchema.nullable().optional(),
  scheduled_time: scheduledTimeSchema.nullable().optional(),
  outlet_id: itemIdSchema.nullable().optional(),
  is_day_origin: z.boolean().optional(),
}).strict().superRefine((val, ctx) => {
  if (val.source === "vendor" && !val.experience_id) {
    ctx.addIssue({ code: "custom", path: ["experience_id"], message: "Activity is required" });
  }
  if (val.scheduled_time && !val.scheduled_date) {
    ctx.addIssue({ code: "custom", path: ["scheduled_time"], message: "Scheduled date is required" });
  }
});

const addTripItemsBatchSchema = z.object({
  trip_id: tripIdSchema,
  selections: z.array(z.object({ product_id: databaseUuidSchema, outlet_id: databaseUuidSchema }).strict()).min(1).max(10),
  scheduled_date: isoDateSchema,
  order: z.array(z.string().min(1).max(140)).min(1).max(1000),
}).strict();

const addTripItemsBatchActionSchema = z.object({
  input: addTripItemsBatchSchema,
  version: versionSchema,
}).strict();

const deleteTripItemSchema = z.object({
  tripId: tripIdSchema,
  itemId: itemIdSchema,
  version: versionSchema,
}).strict();

const reorderIdsSchema = z.array(itemIdSchema).max(1000);

const reorderTripItemsSchema = z.object({
  tripId: tripIdSchema,
  reorderedItemIds: reorderIdsSchema,
  version: versionSchema,
}).strict();

const scheduleUpdatesSchema = z.object({
  scheduled_date: isoDateSchema.nullable(),
  scheduled_time: scheduledTimeSchema.nullable(),
}).strict().refine((val) => !(val.scheduled_time !== null && val.scheduled_date === null), {
  message: "Scheduled date is required",
});

const updateTripItemScheduleSchema = z.object({
  tripId: tripIdSchema,
  itemId: itemIdSchema,
  updates: scheduleUpdatesSchema,
  version: versionSchema,
}).strict();

const locationUpdatesSchema = z.object({
  label: z.string().trim().min(1).max(200),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
}).strict();

const updateTripItemLocationSchema = z.object({
  tripId: tripIdSchema,
  itemId: itemIdSchema,
  updates: locationUpdatesSchema,
  version: versionSchema,
}).strict();

const replaceItemSchema = z.object({
  experience_id: itemIdSchema,
  outlet_id: itemIdSchema.nullable().optional(),
}).strict();

const replaceTripItemSchema = z.object({
  tripId: tripIdSchema,
  itemId: itemIdSchema,
  replacement: replaceItemSchema,
  version: versionSchema,
}).strict();

function parseActionInput<T>(schema: z.ZodType<T>, value: unknown): T | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function isNextRedirectError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const digest = "digest" in error ? error.digest : undefined;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

export async function searchTripActivitiesAction(tripId: string, near?: { lat: number; lng: number }) {
  const input = tripDiscoverySchema.parse({ tripId, near });
  const db = await createClient();
  const trip = await getTripById(input.tripId, db);
  if (!trip) throw new Error("Trip not found");
  const items = await getTripItems(input.tripId, db);
  const discoveryData = await getCachedDiscoveryActivityData();
  const anchor = input.near ?? getTripDiscoveryAnchor(items, trip.start_date);
  // Raw inventory stays on the server; only this owner's persisted stops can
  // request purchase details, projected by the shared Trip catalogue loader.
  return searchTripActivities(
    { category: null, near: anchor, sort: anchor ? "distance_asc" : "recommended" },
    items.flatMap((item) => item.experience_id ? [item.experience_id] : []),
    db,
    discoveryData,
  );
}

export async function createTripAction(formData: FormData) {
  let submittedName: string | null;
  let startDate: string | undefined;
  let endDate: string | undefined;
  try {
    if (!(formData instanceof FormData)) {
      throw new RangeError("Invalid trip form submission");
    }
    submittedName = parseSubmittedTripName(formData.get("name"));
    ({ startDate, endDate } = parseSubmittedTripDates(
      formData.get("start_date"),
      formData.get("end_date"),
    ));
  } catch {
    return redirect("/customer/trip?error=invalid_trip");
  }

  try {
    const db = await createClient();
    const name = submittedName || nextDefaultTripName([], await getTripNameSequence(db));

    const trip = await createTrip({
      name,
      start_date: startDate,
      end_date: endDate,
    }, db);

    const tripId = trip?.id;

    if (tripId) {
      revalidatePath("/customer/trip");
      redirect(`/customer/trip/${tripId}`);
    }
  } catch (error) {
    if (isNextRedirectError(error)) {
      throw error;
    }
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    if (error instanceof RangeError || code === "TRIP_INVALID") {
      return redirect("/customer/trip?error=invalid_trip");
    }
    throw error;
  }
}

export async function deleteTripAction(tripId: string, version: string) {
  const parsed = parseActionInput(deleteTripSchema, { tripId, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId, "delete", async () => deleteTrip(parsed.tripId, await createClient(), parsed.version));
}

export type TripMutationResult<T> = {ok:true;value:T;version:string;refreshRequired?:true} | {ok:false;code:TripMutationCode};

async function mutateTrip<T>(tripId:string,operation:string,write:()=>Promise<TripWrite<T>>,additionalPaths:string[]=[]):Promise<TripMutationResult<T>> {
  try {
    const receipt=await write();
    try {
      revalidatePath(`/customer/trip/${tripId}`);
      for (const path of additionalPaths) revalidatePath(path);
      return {ok:true,...receipt};
    } catch {
      console.warn("Trip mutation committed; cache refresh deferred",{operation});
      return {ok:true,...receipt,refreshRequired:true};
    }
  } catch(error) {
    // Expected rejection is data, so the framework does not navigate away from preserved UI state.
    // Never log database messages or transport headers: they may contain private input or credentials.
    const code=typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    console.warn("Trip mutation rejected",{operation,code:/^[A-Z0-9_]{2,32}$/.test(code) ? code : "UNAVAILABLE"});
    const known: TripMutationCode[] = ["TRIP_CHANGED", "TRIP_INVALID", "TRIP_NOT_AVAILABLE", "TRIP_ACCESS_DENIED", "TRIP_UNAVAILABLE", "TRIP_RESULT_UNKNOWN"];
    return {ok:false,code:known.includes(code as TripMutationCode) ? code as TripMutationCode : "TRIP_RESULT_UNKNOWN"};
  }
}

export async function updateTripDatesAction(
  tripId: string,
  dates: { start_date: unknown; end_date: unknown },
  version: string,
) {
  const parsed = parseActionInput(updateTripDatesInputSchema, { tripId, dates, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  let parsedDates: { startDate?: string; endDate?: string };
  try {
    parsedDates = parseSubmittedTripDates(parsed.dates.start_date, parsed.dates.end_date);
  } catch {
    return { ok: false as const, code: "TRIP_INVALID" as const };
  }
  if (!parsedDates.startDate || !parsedDates.endDate) {
    return { ok: false as const, code: "TRIP_INVALID" as const };
  }
  return mutateTrip(
    parsed.tripId,
    "update_dates",
    async () => updateTripDates(parsed.tripId, { start_date: parsedDates.startDate!, end_date: parsedDates.endDate! }, await createClient(), parsed.version),
    ["/customer/trip"],
  );
}

export async function addTripItemAction(input: AddTripItemInput,version:string) {
  const parsed = parseActionInput(z.object({ input: addTripItemSchema, version: versionSchema }).strict(), { input, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.input.trip_id,"add",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.addTripItem(parsed.input,db,parsed.version));
  });
}

export async function addTripItemsBatchAction(input: AddTripItemsBatchInput,version:string) {
  const parsed = parseActionInput(addTripItemsBatchActionSchema, { input, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.input.trip_id,"add-batch",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.addTripItemsBatch(parsed.input,db,parsed.version));
  });
}

export async function deleteTripItemAction(tripId:string,itemId:string,version:string) {
  const parsed = parseActionInput(deleteTripItemSchema, { tripId, itemId, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId,"remove",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.deleteTripItem(parsed.itemId,db,parsed.tripId,parsed.version));
  });
}

export async function reorderTripItemsAction(tripId:string,reorderedItemIds:string[],version:string) {
  const parsed = parseActionInput(reorderTripItemsSchema, { tripId, reorderedItemIds, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId,"reorder",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.reorderTripItems(parsed.tripId,parsed.reorderedItemIds,db,parsed.version));
  });
}

export async function updateTripItemScheduleAction(tripId:string,itemId:string,updates:{scheduled_date:string | null;scheduled_time:string | null},version:string) {
  const parsed = parseActionInput(updateTripItemScheduleSchema, { tripId, itemId, updates, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId,"schedule",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.updateTripItem(parsed.itemId,parsed.updates,db,parsed.tripId,parsed.version));
  });
}

export async function updateTripItemLocationAction(tripId:string,itemId:string,updates:{label:string;lat:number;lng:number},version:string) {
  const parsed = parseActionInput(updateTripItemLocationSchema, { tripId, itemId, updates, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId,"location",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.updateTripItemLocation(parsed.itemId,parsed.updates,db,parsed.tripId,parsed.version));
  });
}

export async function clearTripItemsAction(tripId:string,version:string) {
  const parsed = parseActionInput(deleteTripSchema, { tripId, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId,"clear",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.clearTripItems(parsed.tripId,db,parsed.version));
  });
}

export async function replaceTripItemAction(tripId:string,itemId:string,replacement:{experience_id:string;outlet_id?:string | null},version:string) {
  const parsed = parseActionInput(replaceTripItemSchema, { tripId, itemId, replacement, version });
  if (!parsed) return { ok: false as const, code: "TRIP_INVALID" as const };
  return mutateTrip(parsed.tripId,"replace",async()=>{
    const db=await createClient();
    return import("@/backend/domains/trips").then(m=>m.replaceTripItem(parsed.itemId,parsed.replacement,db,parsed.tripId,parsed.version));
  });
}

export async function restoreLegacyTripsAction() {
  try {
    const db=await createClient();
    await import("@/backend/domains/trips").then(m=>m.restoreLegacyCustomerTrips(db));
    revalidatePath("/customer/trip");
    return {ok:true as const,trips:await getTrips(db)};
  } catch {return {ok:false as const};}
}

/** Read-only reconciliation: never repeat a write whose response was lost. */
export async function getTripItemsStateAction(tripId: string) {
  const validTripId = parseActionInput(tripIdSchema, tripId);
  if (!validTripId) return { ok: false as const };
  try {
    const db = await createClient();
    const before = await getTripById(validTripId, db);
    if (!before) return { ok: false as const };
    const items = await getTripItems(validTripId, db);
    const after = await getTripById(validTripId, db);
    if (!after || after.updated_at !== before.updated_at) return { ok: false as const };
    return { ok: true as const, items, version: after.updated_at };
  } catch { return { ok: false as const }; }
}
