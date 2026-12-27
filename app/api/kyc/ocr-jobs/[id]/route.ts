import { createClient } from '@/lib/supabase/server';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { getOwnerKycOcrJob } from '@/lib/kyc/ocr-queue';

const uuidPattern = /^[0-9a-f-]{36}$/i;

function privateResponse(response: Response) {
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!uuidPattern.test(id)) {
    return privateResponse(apiFail('INVALID_ID', 'Invalid OCR job ID', 400));
  }

  const auth = await createClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) {
    return privateResponse(apiFail('UNAUTHORIZED', 'Sign in required', 401));
  }

  const job = await getOwnerKycOcrJob({ jobId: id, userId: user.id });
  if (!job) {
    return privateResponse(apiFail('NOT_FOUND', 'OCR job not found', 404));
  }

  return privateResponse(apiOk({ job }));
}
