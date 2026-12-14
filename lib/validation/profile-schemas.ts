import { z } from 'zod';
import { databaseUuidSchema } from '@/lib/validation/uuid';
import { INTEREST_SLUGS, TRAVEL_STYLES } from '@/backend/domains/preferences';
import { isCountryCode } from '@/lib/location/countries';
import {
  PROFILE_BIO_MIN_LENGTH,
  PROFILE_BIO_MAX_LENGTH,
  unicodeCharLength,
} from '@/lib/verification/eligibility';

// Matches PostgreSQL char_length(BTRIM(...)) so emoji/multi-unit characters agree across JS and DB.
export function unicodeTextField(min: number, max: number, label: string) {
  return z.string().trim().superRefine((value, context) => {
    const length = unicodeCharLength(value);
    if (length < min) {
      context.addIssue({
        code: 'too_small',
        minimum: min,
        origin: 'string',
        inclusive: true,
        message: `${label} must be at least ${min} characters`,
      });
    } else if (length > max) {
      context.addIssue({
        code: 'too_big',
        maximum: max,
        origin: 'string',
        inclusive: true,
        message: `${label} must be at most ${max} characters`,
      });
    }
  });
}

// ── Identity (name + location) ────────────────────────────────────────────────
export const identitySchema = z.object({
  fullName: unicodeTextField(2, 100, 'Full name'),
  city:     z.string().trim().min(1).max(100),
  country:  z.string().trim().min(1).max(100).default('Malaysia'),
  cityId: databaseUuidSchema.nullable().optional(),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).transform((value) => value.toUpperCase()).nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.countryCode && !isCountryCode(value.countryCode)) {
    context.addIssue({ code: 'custom', path: ['countryCode'], message: 'Country code is not supported' });
  }
  if (value.cityId && !value.countryCode) {
    context.addIssue({ code: 'custom', path: ['countryCode'], message: 'Country code is required for a catalogue city' });
  }
});

// ── Avatar confirm ────────────────────────────────────────────────────────────
export const avatarConfirmSchema = z.object({
  path: z.string().min(1).max(500),
}).strict();

// ── Bio ───────────────────────────────────────────────────────────────────────
export const bioSchema = z.object({
  bio: unicodeTextField(PROFILE_BIO_MIN_LENGTH, PROFILE_BIO_MAX_LENGTH, 'Bio'),
}).strict();

// ── Preference survey ─────────────────────────────────────────────────────────
// interests are category slugs (backend/domains/preferences.ts), so they join
// straight to listings.
export const preferenceSurveySchema = z.object({
  interests:         z.array(z.enum(INTEREST_SLUGS as [string, ...string[]])).min(1).max(4),
  travelStyle:       z.enum(TRAVEL_STYLES.map(({ value }) => value) as [string, ...string[]]),
  budgetRange:       z.enum(['budget', 'mid_range', 'luxury']),
  mobilityNeeds:     z.enum(['none', 'limited', 'wheelchair']).default('none'),
  petFriendly:       z.boolean().default(false),
  preferredRadiusKm: z.number().int().min(0).max(500).default(20),
  notes:             z.string().trim().max(500).optional(),
}).strict();

export type IdentityInput         = z.infer<typeof identitySchema>;
export type AvatarConfirmInput    = z.infer<typeof avatarConfirmSchema>;
export type BioInput              = z.infer<typeof bioSchema>;
export type PreferenceSurveyInput = z.infer<typeof preferenceSurveySchema>;
