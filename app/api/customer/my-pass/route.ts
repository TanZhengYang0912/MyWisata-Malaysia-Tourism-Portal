import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { apiFail } from "@/lib/validation/schemas";
import { issueCustomerPassToken } from "@/lib/customer/my-pass-token";
import {
  CustomerPassAggregatorError,
  loadCustomerActivePassOverview,
} from "@/lib/customer/customer-pass-aggregator";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await createClient();
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser();
  if (authError || !user) {
    return apiFail("UNAUTHORIZED", "Sign in required", 401);
  }

  try {
    const serviceDb = createServiceClient();
    const overview = await loadCustomerActivePassOverview(serviceDb, user.id);
    const issued = issueCustomerPassToken(user.id);

    return NextResponse.json(
      {
        data: {
          passToken: issued.token,
          expiresAt: issued.expiresAt,
          ttlSeconds: issued.ttlSeconds,
          customerName: overview.customerName,
          summary: overview.summary,
          items: overview.items,
        },
        error: null,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch (error) {
    if (error instanceof CustomerPassAggregatorError) {
      return apiFail(error.code, error.message, error.status);
    }
    return apiFail("DB_ERROR", "Unable to load your pass right now", 500);
  }
}
