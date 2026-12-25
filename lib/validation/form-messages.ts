import { zodResolver } from '@hookform/resolvers/zod';
import type { FieldValues, Resolver } from 'react-hook-form';
import type { z } from 'zod';
import { BOOKING_UNSUPPORTED_MESSAGE, PRICE_REQUIRED_MESSAGE } from '@/lib/vendor/product-form-helpers';

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** Messages written in the schemas are English because the API returns them too. */
const SCHEMA_MESSAGE_KEYS: Record<string, string> = {
  'Invalid UUID': 'choose',
  'Invalid local date and time': 'dateTime',
  'End time must be after start time': 'endAfterStart',
  'Valid until must be after valid from': 'endAfterStart',
  'Percent discount must be between 0 and 100': 'percentRange',
  'Discount value is required for percentage and fixed vouchers': 'discountRequired',
  'Use letters, numbers, - or _ only': 'voucherCode',
  'The limit per customer cannot be higher than the total uses': 'perCustomerLimit',
  'BOGO vouchers require a product, buy quantity and free quantity': 'bogoRequired',
  'Enter a phone number customers can call': 'contactPhone',
  'Enter a 5-digit postcode': 'postcode',
  [PRICE_REQUIRED_MESSAGE]: 'priceRequired',
  [BOOKING_UNSUPPORTED_MESSAGE]: 'bookingUnsupported',
};

/** Says in the reader's language what to correct, instead of the validator's technical wording. */
export function formIssueMessage(issue: z.core.$ZodRawIssue, t: Translate): string {
  const say = (key: string, values?: Record<string, unknown>) => t(`formErrors.${key}`, values);
  switch (issue.code) {
    case 'invalid_type':
      return ['number', 'int'].includes(String(issue.expected))
        ? say(typeof issue.input === 'number' && Number.isFinite(issue.input) ? 'wholeNumber' : 'number')
        : say('required');
    case 'too_small':
      if (issue.origin === 'string') return Number(issue.minimum) <= 1 ? say('required') : say('tooShort', { min: issue.minimum });
      return issue.origin === 'array' ? say('choose') : say('minNumber', { min: issue.minimum });
    case 'too_big':
      if (issue.origin === 'string') return say('tooLong', { max: issue.maximum });
      return issue.origin === 'array' ? say('tooMany', { max: issue.maximum }) : say('maxNumber', { max: issue.maximum });
    case 'not_multiple_of':
      return say('twoDecimals');
    case 'invalid_value':
      return say('choose');
    case 'invalid_format':
      return issue.format === 'email' ? say('email') : issue.format === 'url' ? say('url') : say('invalid');
    default:
      return say('invalid');
  }
}

/** zodResolver whose messages can be shown to a shop as they are. */
export function vendorFormResolver<Input extends FieldValues, Output>(schema: z.ZodType<Output, Input>, t: Translate): Resolver<Input, unknown, Output> {
  const resolve = zodResolver(schema, { error: (issue: z.core.$ZodRawIssue) => formIssueMessage(issue, t) }) as Resolver<Input, unknown, Output>;
  return async (values, context, options) => {
    const result = await resolve(values, context, options);
    for (const error of Object.values(result.errors) as Array<{ message?: string } | undefined>) {
      const key = error?.message ? SCHEMA_MESSAGE_KEYS[error.message] : undefined;
      if (error && key) error.message = t(`formErrors.${key}`);
    }
    return result;
  };
}

/** Every problem as a translation key, for lists that are checked in one place and shown in another. */
export function formIssueKeys(schema: z.ZodType, values: unknown): Array<{ field: string | null; key: string; values?: Record<string, unknown> }> {
  const found = new Map<string, { key: string; values?: Record<string, unknown> }>();
  const result = schema.safeParse(values, {
    error: (issue: z.core.$ZodRawIssue) => formIssueMessage(issue, (key, detail) => {
      const token = JSON.stringify([key, detail]);
      found.set(token, { key, ...(detail ? { values: detail } : {}) });
      return token;
    }),
  });
  if (result.success) return [];
  return result.error.issues.map((issue) => ({
    field: issue.path.length ? String(issue.path[0]) : null,
    ...(found.get(issue.message) ?? { key: `formErrors.${SCHEMA_MESSAGE_KEYS[issue.message] ?? 'invalid'}` }),
  }));
}

/** For small forms without react-hook-form: the first thing to correct, or null when the values are valid. */
export function firstFormIssue(schema: z.ZodType, values: unknown, t: Translate): { field: string; message: string } | null {
  const result = schema.safeParse(values, { error: (issue: z.core.$ZodRawIssue) => formIssueMessage(issue, t) });
  const issue = result.success ? undefined : result.error.issues[0];
  const key = issue ? SCHEMA_MESSAGE_KEYS[issue.message] : undefined;
  return issue ? { field: String(issue.path[0] ?? ''), message: key ? t(`formErrors.${key}`) : issue.message } : null;
}
