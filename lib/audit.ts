// ── Audit & Notification Helper ─────────────────────────────
// Wraps the service-role-only RPCs record_server_audit_and_notify and
// send_server_notification after verifying the caller's server session.
//
// Why service_role RPCs: audit_logs and notifications block client writes and
// revoke authenticated execution of generic audit/notification RPCs so callers
// cannot forge privileged events or arbitrary notifications via PostgREST.

import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

export interface AuditParams {
  /** @deprecated actor_id is derived from auth.getUser() on the server; this field is ignored */
  actorId?: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeData?: Record<string, unknown>;
  afterData?:  Record<string, unknown>;
  note?: string;
}

export interface NotifyParams {
  userId: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditResult {
  audit_id: string;
  notification_ids: string[];
  notification_count: number;
}

export class AuditPersistenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditPersistenceError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate the JSON envelope returned by the audit RPC before exposing it. */
export function parseAuditResult(value: unknown): AuditResult | null {
  if (!isRecord(value)
      || typeof value.audit_id !== 'string'
      || !Array.isArray(value.notification_ids)
      || !value.notification_ids.every((id) => typeof id === 'string')
      || !Number.isSafeInteger(value.notification_count)
      || (value.notification_count as number) < 0
      || value.notification_count !== value.notification_ids.length) {
    return null;
  }

  return {
    audit_id: value.audit_id,
    notification_ids: value.notification_ids as string[],
    notification_count: value.notification_count as number,
  };
}

async function persistAuditAndNotify(
  audit: AuditParams,
  notifications: NotifyParams[],
): Promise<{ result: AuditResult | null; errorMessage: string | null }> {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) {
    return { result: null, errorMessage: authError?.message ?? 'Not authenticated' };
  }

  const service = createServiceClient();
  const { data, error } = await service.rpc('record_server_audit_and_notify', {
    p_actor_id:    user.id,
    p_action:      audit.action,
    p_entity_type: audit.entityType,
    p_entity_id:   audit.entityId,
    p_before_data: audit.beforeData ?? null,
    p_after_data:  audit.afterData  ?? null,
    p_note:        audit.note       ?? null,
    p_notifications: notifications.map((n) => ({
      user_id: n.userId,
      type:    n.type,
      title:   n.title,
      body:    n.body ?? null,
      link:    n.link ?? null,
      ...(n.metadata ? { metadata: n.metadata } : {}),
    })),
  });

  if (error) {
    return { result: null, errorMessage: error.message };
  }
  const result = parseAuditResult(data);
  if (!result) {
    return { result: null, errorMessage: 'Malformed audit RPC envelope' };
  }
  return { result, errorMessage: null };
}

/**
 * Combined audit + N notifications in ONE transaction.
 * Best-effort helper; critical mutations should call requireAuditAndNotify()
 * or commit audit rows in an atomic database RPC.
 */
export async function auditAndNotify(
  audit: AuditParams,
  notifications: NotifyParams[] = [],
): Promise<AuditResult | null> {
  const { result, errorMessage } = await persistAuditAndNotify(audit, notifications);
  if (errorMessage) {
    console.error('[audit] RPC failed', {
      action: audit.action,
      entity: `${audit.entityType}:${audit.entityId}`,
      error: errorMessage,
    });
    return null;
  }
  return result;
}

/** Fail-closed audit + notification helper that throws AuditPersistenceError on failure. */
export async function requireAuditAndNotify(
  audit: AuditParams,
  notifications: NotifyParams[] = [],
): Promise<AuditResult> {
  const { result, errorMessage } = await persistAuditAndNotify(audit, notifications);
  if (!result || errorMessage) {
    console.error('[audit] required RPC failed', {
      action: audit.action,
      entity: `${audit.entityType}:${audit.entityId}`,
      error: errorMessage,
    });
    throw new AuditPersistenceError(errorMessage ?? 'Audit persistence failed');
  }
  return result;
}

/** Audit without notifications. */
export async function recordAudit(audit: AuditParams): Promise<AuditResult | null> {
  return auditAndNotify(audit, []);
}

/** Fail-closed audit without notifications. */
export async function requireRecordAudit(audit: AuditParams): Promise<AuditResult> {
  return requireAuditAndNotify(audit, []);
}

/** Send a single notification via service-role RPC (no audit row). */
export async function sendNotification(params: NotifyParams): Promise<string | null> {
  const db = await createClient();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) {
    console.error('[notify] unauthenticated caller', { recipient: params.userId });
    return null;
  }

  const service = createServiceClient();
  const { data, error } = await service.rpc('send_server_notification', {
    p_actor_id: user.id,
    p_user_id:  params.userId,
    p_type:     params.type,
    p_title:    params.title,
    p_body:     params.body ?? null,
    p_link:     params.link ?? null,
    p_metadata: params.metadata ?? null,
  });

  if (error) {
    console.error('[notify] RPC failed', { recipient: params.userId, error: error.message });
    return null;
  }
  return data as string;
}
