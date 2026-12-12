import { VENDOR_BUSINESS_TYPES, type VendorBusinessType } from '@/lib/validation/vendor-schemas';

export const BUSINESS_TYPE_OPTIONS: ReadonlyArray<{ value: VendorBusinessType; label: string }> = [
  { value: 'restaurant', label: 'Restaurant / Food & Beverage' },
  { value: 'tour_operator', label: 'Tour Operator' },
  { value: 'accommodation', label: 'Accommodation' },
  { value: 'retail', label: 'Retail / Shopping' },
  { value: 'wellness', label: 'Wellness & Spa' },
  { value: 'adventure', label: 'Adventure & Sports' },
  { value: 'other', label: 'Other' },
] as const;

const LEGACY_BUSINESS_TYPE_LABELS: Record<string, string> = {
  food_and_tourism: 'Food & tourism',
  tours_and_activities: 'Tours & activities',
  arts_and_crafts: 'Arts & crafts',
};

const BUSINESS_TYPE_LABELS = new Map<string, string>([
  ...BUSINESS_TYPE_OPTIONS.map((option) => [option.value, option.label] as const),
  ...Object.entries(LEGACY_BUSINESS_TYPE_LABELS),
]);

function capitalizeWords(value: string) {
  return value
    .replace(/[-_]+/g, ' ')
    .toLowerCase()
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

export function businessTypeLabel(value: string | null | undefined) {
  if (!value) return 'Not selected';
  return BUSINESS_TYPE_LABELS.get(value) || capitalizeWords(value);
}

export function isCanonicalBusinessType(value: string): value is VendorBusinessType {
  return (VENDOR_BUSINESS_TYPES as readonly string[]).includes(value);
}

const STATUS_LABELS: Record<string, string> = {
  approved: 'Approved',
  pending: 'Under review',
  rejected: 'Changes requested',
  suspended: 'Suspended',
};

export function statusLabel(value: string | null | undefined) {
  return STATUS_LABELS[value || ''] || 'Under review';
}

export function statusDescription(value: string | null | undefined) {
  switch (value) {
    case 'approved':
      return 'Your profile is approved and visible to customers.';
    case 'rejected':
      return 'Please update the requested details before resubmitting your profile.';
    case 'suspended':
      return 'Your profile is temporarily hidden while the account is being reviewed.';
    default:
      return 'Your profile is not public yet while the team completes its review.';
  }
}
