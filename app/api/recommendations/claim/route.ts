import { apiFail } from '@/lib/validation/schemas';

export async function POST() {
  return apiFail(
    'ENDPOINT_RETIRED',
    'This invite claim endpoint is retired. Use the verified invite claim flow instead.',
    410,
  );
}
