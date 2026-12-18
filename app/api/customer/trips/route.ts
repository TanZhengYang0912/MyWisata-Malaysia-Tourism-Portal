import { z } from "zod";
import { getTripHubPage } from "@/backend/domains/trips";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const dateFilterSchema = z.union([z.literal(""), z.string().date()]).default("");
const filtersSchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  query: z.string().trim().max(200).default(""),
  status: z.enum(["all", "upcoming", "past", "unscheduled"]).default("all"),
  from: dateFilterSchema,
  to: dateFilterSchema,
  sort: z.enum(["newest", "oldest", "tripDate"]).default("newest"),
}).strict();

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  if ([...searchParams.keys()].some((key) => searchParams.getAll(key).length > 1)) {
    return Response.json({ error: "invalid_trip_filters" }, { status: 400, headers });
  }

  const parsed = filtersSchema.safeParse(Object.fromEntries(searchParams));
  if (!parsed.success || (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to)) {
    return Response.json({ error: "invalid_trip_filters" }, { status: 400, headers });
  }

  try {
    const db = await createClient();
    const { data: { user }, error: authError } = await db.auth.getUser();
    if (authError || !user) {
      return Response.json({ error: "authentication_required" }, { status: 401, headers });
    }

    const page = await getTripHubPage(db, parsed.data);
    return Response.json({ data: page, error: null }, { headers });
  } catch {
    return Response.json({ error: "trips_unavailable" }, { status: 503, headers });
  }
}
