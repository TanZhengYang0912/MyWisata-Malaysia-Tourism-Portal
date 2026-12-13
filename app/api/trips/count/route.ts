import { getTripCount } from "@/backend/domains/trips";
import { createClient } from "@/lib/supabase/server";
import { apiFail } from "@/lib/validation/schemas";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function privateResponse(response: Response) {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET() {
  try {
    const db = await createClient();
    const count = await getTripCount(db);
    return privateResponse(NextResponse.json({ count }));
  } catch (error) {
    if (error instanceof Error && error.message === "Authentication required") {
      return privateResponse(apiFail("UNAUTHORIZED", "Sign in required", 401));
    }
    return privateResponse(apiFail("TRIP_COUNT_UNAVAILABLE", "Trip count is temporarily unavailable", 503));
  }
}
