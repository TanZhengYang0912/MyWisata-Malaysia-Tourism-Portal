import { z } from 'zod';

/**
 * Matches any 8-4-4-4-12 hexadecimal UUID accepted by PostgreSQL's `uuid` type,
 * including deterministic/seeded rows without RFC 4122 version/variant bits.
 * Uses explicit `[0-9a-fA-F]` without the `/i` flag so JSON Schema conversion
 * (e.g. `z.toJSONSchema`) preserves case-insensitivity cleanly.
 */
export const DATABASE_UUID_PATTERN =
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

export const DATABASE_UUID_REGEX = new RegExp(`^${DATABASE_UUID_PATTERN}$`);

export function isDatabaseUuid(value: unknown): value is string {
  return typeof value === 'string' && DATABASE_UUID_REGEX.test(value);
}

export const databaseUuidSchema = z.string().regex(DATABASE_UUID_REGEX, 'Invalid UUID');
