import { type NextRequest, type NextResponse } from 'next/server';
import { siteSplit } from '@/lib/auth/site-address';
import { updateSession } from '@/lib/supabase/proxy';

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const split = siteSplit(request);
  const response = split.response ?? await updateSession(request);
  if (split.adminHost) response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
