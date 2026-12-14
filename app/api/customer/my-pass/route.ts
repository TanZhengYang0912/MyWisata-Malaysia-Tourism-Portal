import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { log } from "@/lib/log";
import { apiFail } from "@/lib/validation/schemas";
import {
  CustomerPassSigningConfigError,
  issueCustomerPassToken,
} from "@/lib/customer/my-pass-token";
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
    if (error instanceof CustomerPassSigningConfigError) {
      log("error", "customer_my_pass_signing_config_missing", {
        userId: user.id,
        reason: error.name,
      });
      return apiFail("PASS_CONFIG_UNAVAILABLE", "Unable to load your pass right now", 503);
    }
    if (error instanceof CustomerPassAggregatorError) {
      if (error.status >= 500) {
        log("error", "customer_my_pass_aggregator_failed", {
          userId: user.id,
          code: error.code,
          status: error.status,
        });
      }
      return apiFail(error.code, error.message, error.status);
    }
    log("error", "customer_my_pass_unexpected_error", {
      userId: user.id,
      errorName: error instanceof Error ? error.name : "UnknownError",
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return apiFail("DB_ERROR", "Unable to load your pass right now", 500);
  }
}
