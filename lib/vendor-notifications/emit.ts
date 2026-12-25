import type { SupabaseClient } from '@supabase/supabase-js';
import { vendorStatusLines } from '@/lib/email/copy';
import type { VendorAccountEmailStatus } from '@/lib/email/templates';
import { extractAllowedVendorEmailActionPath } from '@/lib/email/vendor-action-paths';
import { createServiceClient } from '@/lib/supabase/service';
import { enqueueVendorEmail } from '@/lib/vendor-notifications/email';
import {
  resolveVendorRecipients,
  type VendorAudience,
  type VendorRecipient,
} from '@/lib/vendor-notifications/scope';

export type VendorNotificationCategory =
  | 'vendor_orders'
  | 'vendor_bookings'
  | 'vendor_products'
  | 'vendor_wallet'
  | 'vendor_account';

export type VendorNotificationInput = {
  eventKey: string;
  vendorId: string;
  outletId?: string | null;
  audience: VendorAudience;
  category: VendorNotificationCategory;
  type: string;
  title: string;
  body: string;
  link: string;
  email: boolean;
  reference?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  /** Used after a manager revoke, when the assignment no longer exists in DB. */
  recipientOverrides?: VendorRecipient[];
  /** Optional injection seam for tests and callers that already hold a service client. */
  serviceDb?: SupabaseClient;
};

const emailTypeByCategory: Record<VendorNotificationCategory, string> = {
  vendor_orders: 'vendor_order_update',
  vendor_bookings: 'vendor_booking_update',
  vendor_products: 'vendor_listing_review',
  vendor_wallet: 'vendor_wallet_update',
  vendor_account: 'vendor_account_update',
};

/** Notices whose type alone says what happened, so the mail can say it in its subject. */
const emailStatusByType: Record<string, VendorAccountEmailStatus | undefined> = {
  vendor_listing_approve: 'review_approved',
  vendor_listing_reject: 'review_rejected',
  vendor_listing_change_requested: 'review_change_requested',
  vendor_manager_permission_granted: 'manager_assigned',
  vendor_manager_permission_revoked: 'manager_removed',
  vendor_outlet_closed: 'outlet_closed',
  vendor_outlet_reopened: 'outlet_reopened',
  vendor_payout_paid: 'payout_paid',
  vendor_payout_failed: 'payout_failed',
  payout_account_connected: 'payout_account_connected',
  payout_account_disconnected: 'payout_account_disconnected',
};

function sanitizeMetadata(metadata: VendorNotificationInput['metadata']): Record<string, string | number | boolean | null> {
  const result: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(metadata ?? {})) {
    if (
      typeof value === 'string'
      || typeof value === 'boolean'
      || value === null
      || (typeof value === 'number' && Number.isFinite(value))
    ) {
      result[key] = value;
    }
  }
  return result;
}

function insertedId(data: unknown): string | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object' || !('id' in row)) return null;
  const id = (row as { id?: unknown }).id;
  return typeof id === 'string' ? id : null;
}

/** Producers rarely know the shop name; mail that shows the database id instead is unreadable. */
async function loadVendorName(db: SupabaseClient, vendorId: string): Promise<string> {
  const { data, error } = await db.from('vendors').select('name').eq('id', vendorId).maybeSingle();
  if (error) throw error;
  return (data as { name?: string | null } | null)?.name?.trim() || 'MYLawatan vendor';
}

export async function emitVendorNotification(input: VendorNotificationInput): Promise<{
  notificationIds: string[];
  recipientIds: string[];
}> {
  const serviceDb = input.serviceDb ?? (createServiceClient() as SupabaseClient);
  const recipientsResolved = await resolveVendorRecipients({
    vendorId: input.vendorId,
    outletId: input.outletId,
    audience: input.audience,
    allowUnapprovedOwner: input.category === 'vendor_account' && input.audience === 'owner',
    serviceDb,
  });
  const seenRecipients = new Set<string>();
  const recipients = [...recipientsResolved, ...(input.recipientOverrides ?? [])].filter((recipient) => {
    const key = `${recipient.userId}:${recipient.role}:${recipient.outletId ?? ''}`;
    if (seenRecipients.has(key)) return false;
    seenRecipients.add(key);
    return true;
  });
  const notificationIds: string[] = [];
  const vendorName = !input.email || !recipients.length ? ''
    : typeof input.metadata?.vendorName === 'string' ? input.metadata.vendorName
      : await loadVendorName(serviceDb, input.vendorId);

  for (const recipient of recipients) {
    const recipientEventKey = `${input.eventKey}:${recipient.userId}`;
    const { data, error } = await serviceDb
      .from('notifications')
      .upsert({
        user_id: recipient.userId,
        vendor_id: input.vendorId,
        outlet_id: recipient.outletId,
        audience_role: recipient.role,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link,
        category: input.category,
        metadata: sanitizeMetadata(input.metadata),
        event_key: recipientEventKey,
      }, { onConflict: 'event_key', ignoreDuplicates: true })
      .select('id')
      .maybeSingle();

    if (error) throw error;
    const id = insertedId(data);
    if (id) notificationIds.push(id);

    if (input.email) {
      const rawStatus = emailStatusByType[input.type]
        ?? (input.category === 'vendor_account' ? input.metadata?.status
          : input.type === 'vendor_order_updated' ? `order_${input.metadata?.status}`
            : input.type.startsWith('vendor_order_') ? input.type.slice('vendor_'.length) : null);
      const accountStatus: VendorAccountEmailStatus | null =
        typeof rawStatus === 'string' && Object.hasOwn(vendorStatusLines, rawStatus)
          ? rawStatus as VendorAccountEmailStatus
          : null;
      await enqueueVendorEmail({
        userId: recipient.userId,
        eventKey: recipientEventKey,
        eventType: emailTypeByCategory[input.category],
        vendorName,
        reason: input.body,
        reference: input.reference ?? null,
        occurredAt: new Date().toISOString(),
        actionPath: extractAllowedVendorEmailActionPath(input.link),
        accountStatus,
        amountRm: typeof input.metadata?.amount === 'number' ? input.metadata.amount : undefined,
      });
    }
  }

  return {
    notificationIds,
    recipientIds: recipients.map((recipient: VendorRecipient) => recipient.userId),
  };
}
