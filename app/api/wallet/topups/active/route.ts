import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getActiveWalletTopUp } from '@/lib/wallet/topup-operations';
import { getRequestId } from '@/lib/request-id';
import { log } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  const response = (body: unknown, status = 200) => {
    const result = NextResponse.json(body, { status });
    result.headers.set('Cache-Control', 'private, no-store, max-age=0');
    result.headers.set('Referrer-Policy', 'no-referrer');
    return result;
  };
  try {
    const db = await createClient();
    const { data: { user }, error } = await db.auth.getUser();
    if (error || !user || user.is_anonymous) return response({ error: 'Sign in required' }, 401);
    return response({ operation: await getActiveWalletTopUp(user.id, { requestId }) });
  } catch (error) {
    const code = error instanceof Error && error.message.startsWith('wallet_topup_')
      ? error.message : 'wallet_topup_status_unavailable';
    log('error', '[wallet-topup] active route failed', { requestId, code });
    const result = response({ error: 'Unable to check top-up status yet', code: 'WALLET_TOPUP_UNAVAILABLE' }, 503);
    result.headers.set('X-Request-Id', requestId);
    return result;
  }
}
